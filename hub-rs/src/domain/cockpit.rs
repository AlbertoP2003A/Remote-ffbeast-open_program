use std::fmt;
use std::fs;
use std::path::{Path, PathBuf};

use base64::Engine;
use chrono::{SecondsFormat, Utc};
use serde::Deserialize;

use crate::config::ensure_parent;
use crate::logger::Logger;

const FILE_VERSION: u32 = 1;
/// Imagen ya decodificada que se guarda en disco.
pub const MAX_COCKPIT_IMAGE_BYTES: usize = 2 * 1024 * 1024;
/// Cuerpo JSON con la imagen en base64 (33 % mas + margen).
pub const MAX_COCKPIT_BODY_BYTES: usize = 4 * 1024 * 1024;

const MIN_ZOOM: f64 = 1.0;
const MAX_ZOOM: f64 = 2.5;
const MIN_ANGLE: f64 = -180.0;
const MAX_ANGLE: f64 = 180.0;
const ALLOWED_MIME: [&str; 3] = ["image/webp", "image/png", "image/jpeg"];

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CockpitConfig {
    pub zoom: f64,
    pub angle: f64,
    /// Data URL lista para usar en <img>, o None si no hay foto.
    pub image: Option<String>,
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct CockpitMeta {
    version: u32,
    zoom: f64,
    angle: f64,
    updated_at: Option<String>,
}

impl Default for CockpitMeta {
    fn default() -> Self {
        Self {
            version: FILE_VERSION,
            zoom: 1.0,
            angle: 0.0,
            updated_at: None,
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CockpitPatch {
    pub zoom: Option<f64>,
    pub angle: Option<f64>,
    /// Data URL de la imagen nueva. Para borrarla se usa `clear_image`.
    pub image: Option<String>,
}

#[derive(Debug, Clone)]
pub enum CockpitError {
    Invalid(String),
    TooLarge(String),
    SaveFailed(String),
}

impl fmt::Display for CockpitError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Invalid(message) | Self::TooLarge(message) | Self::SaveFailed(message) => {
                write!(f, "{message}")
            }
        }
    }
}

impl std::error::Error for CockpitError {}

/**
 * Preferencias visuales del Cockpit compartidas por todos los dispositivos
 * emparejados. La imagen se guarda aparte del JSON para no mezclar binario con
 * configuracion y poder servirla como data URL sin tocar el resto de la API.
 */
pub struct CockpitStore {
    meta_file: PathBuf,
    image_file: PathBuf,
    meta: CockpitMeta,
    log: Logger,
}

impl CockpitStore {
    pub fn new(dir: &Path, log: Logger) -> Self {
        let meta_file = dir.join("cockpit.json");
        let image_file = dir.join("cockpit-wheel.bin");
        let log = log.child("cockpit");
        let meta = load_meta(&meta_file, &log);
        Self {
            meta_file,
            image_file,
            meta,
            log,
        }
    }

    pub fn get(&self) -> CockpitConfig {
        CockpitConfig {
            zoom: self.meta.zoom,
            angle: self.meta.angle,
            image: self.read_image(),
            updated_at: self.meta.updated_at.clone(),
        }
    }

    pub fn has_image(&self) -> bool {
        self.image_file.exists()
    }

    pub fn update(&mut self, patch: &CockpitPatch) -> Result<CockpitConfig, CockpitError> {
        let mut next = self.meta.clone();
        let mut changed = false;

        if let Some(zoom) = patch.zoom {
            next.zoom = validate_number(zoom, MIN_ZOOM, MAX_ZOOM, "zoom")?;
            changed = true;
        }
        if let Some(angle) = patch.angle {
            next.angle = validate_number(angle, MIN_ANGLE, MAX_ANGLE, "angle")?;
            changed = true;
        }
        if let Some(image) = &patch.image {
            self.write_image(image)?;
            changed = true;
        }

        if changed {
            next.updated_at = Some(now_iso());
            self.meta = next;
            self.save_meta()?;
        }
        Ok(self.get())
    }

    pub fn clear_image(&mut self) -> Result<CockpitConfig, CockpitError> {
        if self.image_file.exists() {
            fs::remove_file(&self.image_file).map_err(|error| {
                self.log
                    .error(format!("No se pudo borrar la foto del volante: {error}"));
                CockpitError::SaveFailed("No se pudo borrar la foto del volante".to_string())
            })?;
        }
        self.meta.updated_at = Some(now_iso());
        self.save_meta()?;
        Ok(self.get())
    }

    fn read_image(&self) -> Option<String> {
        let bytes = match fs::read(&self.image_file) {
            Ok(bytes) => bytes,
            Err(_) => return None,
        };
        let Some(mime) = sniff_image(&bytes) else {
            self.log
                .warn("La foto del cockpit no tiene un formato reconocible; se ignora");
            return None;
        };
        let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
        Some(format!("data:{mime};base64,{encoded}"))
    }

    fn write_image(&self, data_url: &str) -> Result<(), CockpitError> {
        let bytes = decode_data_url(data_url)?;
        if bytes.len() > MAX_COCKPIT_IMAGE_BYTES {
            return Err(CockpitError::TooLarge(format!(
                "La imagen es demasiado grande (máx. {} MB)",
                MAX_COCKPIT_IMAGE_BYTES / (1024 * 1024)
            )));
        }
        if sniff_image(&bytes).is_none() {
            return Err(CockpitError::Invalid(
                "Formato de imagen no admitido. Usa JPG, PNG o WebP.".to_string(),
            ));
        }

        let tmp = self.image_file.with_extension("bin.tmp");
        if let Err(error) = ensure_parent(&self.image_file) {
            self.log
                .error(format!("No se pudo crear la carpeta de datos: {error}"));
            return Err(CockpitError::SaveFailed(
                "No se pudo guardar la foto del volante".to_string(),
            ));
        }
        if let Err(error) = fs::write(&tmp, &bytes).and_then(|_| fs::rename(&tmp, &self.image_file)) {
            let _ = fs::remove_file(&tmp);
            self.log
                .error(format!("No se pudo guardar la foto del cockpit: {error}"));
            return Err(CockpitError::SaveFailed(
                "No se pudo guardar la foto del volante".to_string(),
            ));
        }
        Ok(())
    }

    fn save_meta(&self) -> Result<(), CockpitError> {
        let tmp = self.meta_file.with_extension("json.tmp");
        let write = || -> std::io::Result<()> {
            ensure_parent(&self.meta_file).map_err(std::io::Error::other)?;
            let text = format!(
                "{}\n",
                serde_json::to_string_pretty(&self.meta).map_err(std::io::Error::other)?
            );
            fs::write(&tmp, text).and_then(|_| fs::rename(&tmp, &self.meta_file))
        };
        if let Err(error) = write() {
            let _ = fs::remove_file(&tmp);
            self.log
                .error(format!("No se pudieron guardar las preferencias del cockpit: {error}"));
            return Err(CockpitError::SaveFailed(
                "No se pudieron guardar las preferencias del cockpit".to_string(),
            ));
        }
        Ok(())
    }
}

fn load_meta(file: &Path, log: &Logger) -> CockpitMeta {
    let defaults = CockpitMeta::default();
    let text = match fs::read_to_string(file) {
        Ok(text) => text,
        Err(_) => return defaults,
    };
    let value: serde_json::Value = match serde_json::from_str(&text) {
        Ok(value) => value,
        Err(error) => {
            log.warn(format!(
                "No se pudo leer cockpit.json; se usan valores por defecto: {error}"
            ));
            return defaults;
        }
    };

    let zoom = value
        .get("zoom")
        .and_then(serde_json::Value::as_f64)
        .filter(|value| (MIN_ZOOM..=MAX_ZOOM).contains(value))
        .unwrap_or(defaults.zoom);
    let angle = value
        .get("angle")
        .and_then(serde_json::Value::as_f64)
        .filter(|value| (MIN_ANGLE..=MAX_ANGLE).contains(value))
        .unwrap_or(defaults.angle);
    let updated_at = value
        .get("updatedAt")
        .and_then(serde_json::Value::as_str)
        .map(ToString::to_string);

    CockpitMeta {
        version: FILE_VERSION,
        zoom,
        angle,
        updated_at,
    }
}

fn validate_number(
    value: f64,
    min: f64,
    max: f64,
    name: &str,
) -> Result<f64, CockpitError> {
    if !value.is_finite() {
        return Err(CockpitError::Invalid(format!(
            "El campo {name} no es un número válido"
        )));
    }
    if !(min..=max).contains(&value) {
        return Err(CockpitError::Invalid(format!(
            "El campo {name} debe estar entre {min} y {max}"
        )));
    }
    Ok(value)
}

fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// Separa un data URL, valida el prefijo y devuelve los bytes.
fn decode_data_url(data_url: &str) -> Result<Vec<u8>, CockpitError> {
    let (header, payload) = data_url.split_once(',').ok_or_else(|| {
        CockpitError::Invalid("Formato de imagen inválido".to_string())
    })?;
    let payload: String = payload.chars().filter(|c| !c.is_whitespace()).collect();
    let lower = header.to_ascii_lowercase();
    let meta = lower.strip_prefix("data:").ok_or_else(|| {
        CockpitError::Invalid("Formato de imagen inválido".to_string())
    })?;
    let declared = meta.strip_suffix(";base64").ok_or_else(|| {
        CockpitError::Invalid("Formato de imagen inválido".to_string())
    })?;
    let declared = if declared == "image/jpg" {
        "image/jpeg"
    } else {
        declared
    };
    if !ALLOWED_MIME.contains(&declared) {
        return Err(CockpitError::Invalid(
            "Formato de imagen no admitido. Usa JPG, PNG o WebP.".to_string(),
        ));
    }
    // Evita decodificar un base64 gigantesco antes de comprobar el limite.
    if payload.len() > (MAX_COCKPIT_IMAGE_BYTES * 4 / 3) + 32 {
        return Err(CockpitError::TooLarge(
            "La imagen es demasiado grande".to_string(),
        ));
    }
    if payload.is_empty() {
        return Err(CockpitError::Invalid(
            "La imagen está vacía".to_string(),
        ));
    }
    base64::engine::general_purpose::STANDARD
        .decode(payload.as_bytes())
        .map_err(|_| CockpitError::Invalid("Formato de imagen inválido".to_string()))
}

/// Detecta el formato real por los magic bytes, sin fiarse del MIME declarado.
fn sniff_image(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) {
        return Some("image/png");
    }
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        return Some("image/jpeg");
    }
    if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::LogLevel;
    use std::time::{SystemTime, UNIX_EPOCH};

    const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> Self {
            let stamp = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos();
            let dir = std::env::temp_dir().join(format!(
                "ffbeast-cockpit-test-{}-{stamp}",
                std::process::id()
            ));
            fs::create_dir_all(&dir).expect("temp dir");
            Self(dir)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn logger(dir: &Path) -> Logger {
        Logger::new(dir, LogLevel::Error, Some(dir.join("hub.log")))
    }

    #[test]
    fn defaults_and_persistence() {
        let dir = TempDir::new();
        let mut store = CockpitStore::new(dir.path(), logger(dir.path()));
        assert_eq!(store.get().zoom, 1.0);
        assert_eq!(store.get().angle, 0.0);
        assert!(store.get().image.is_none());

        store
            .update(&CockpitPatch {
                zoom: Some(1.75),
                angle: Some(-24.0),
                image: None,
            })
            .expect("update prefs");

        let reloaded = CockpitStore::new(dir.path(), logger(dir.path()));
        assert_eq!(reloaded.get().zoom, 1.75);
        assert_eq!(reloaded.get().angle, -24.0);
    }

    #[test]
    fn saves_and_clears_image() {
        let dir = TempDir::new();
        let mut store = CockpitStore::new(dir.path(), logger(dir.path()));
        let saved = store
            .update(&CockpitPatch {
                zoom: Some(2.0),
                angle: Some(30.0),
                image: Some(PNG.to_string()),
            })
            .expect("save image");
        assert!(saved.image.unwrap_or_default().starts_with("data:image/png;base64,"));
        assert!(store.has_image());

        let cleared = store.clear_image().expect("clear image");
        assert!(cleared.image.is_none());
        assert_eq!(cleared.zoom, 2.0);
        assert_eq!(cleared.angle, 30.0);
        assert!(!store.has_image());
    }

    #[test]
    fn rejects_invalid_and_oversized_images() {
        let dir = TempDir::new();
        let mut store = CockpitStore::new(dir.path(), logger(dir.path()));

        let svg = format!(
            "data:image/svg+xml;base64,{}",
            base64::engine::general_purpose::STANDARD.encode("<svg/>")
        );
        assert!(matches!(
            store.update(&CockpitPatch {
                image: Some(svg),
                ..Default::default()
            }),
            Err(CockpitError::Invalid(_))
        ));

        let fake = format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode("no soy un png")
        );
        assert!(matches!(
            store.update(&CockpitPatch {
                image: Some(fake),
                ..Default::default()
            }),
            Err(CockpitError::Invalid(_))
        ));

        let mut oversized = vec![0u8; MAX_COCKPIT_IMAGE_BYTES + 1];
        oversized[0..8].copy_from_slice(&[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        let oversized = format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(oversized)
        );
        assert!(matches!(
            store.update(&CockpitPatch {
                image: Some(oversized),
                ..Default::default()
            }),
            Err(CockpitError::TooLarge(_))
        ));
    }

    #[test]
    fn rejects_out_of_range_prefs() {
        let dir = TempDir::new();
        let mut store = CockpitStore::new(dir.path(), logger(dir.path()));
        assert!(matches!(
            store.update(&CockpitPatch {
                zoom: Some(9.0),
                ..Default::default()
            }),
            Err(CockpitError::Invalid(_))
        ));
        assert!(matches!(
            store.update(&CockpitPatch {
                angle: Some(181.0),
                ..Default::default()
            }),
            Err(CockpitError::Invalid(_))
        ));
    }

    #[test]
    fn tolerates_corrupt_files() {
        let dir = TempDir::new();
        fs::write(dir.path().join("cockpit.json"), "{no es json").expect("write json");
        fs::write(dir.path().join("cockpit-wheel.bin"), "tampoco es una imagen")
            .expect("write image");
        let store = CockpitStore::new(dir.path(), logger(dir.path()));
        let config = store.get();
        assert_eq!(config.zoom, 1.0);
        assert_eq!(config.angle, 0.0);
        assert!(config.image.is_none());
    }
}
