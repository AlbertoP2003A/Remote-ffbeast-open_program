import fs from "node:fs";
import path from "node:path";
import { HttpError } from "../errors.js";
import type { Logger } from "../log.js";

const FILE_VERSION = 1;
/** Imagen ya decodificada que se guarda en disco. */
export const MAX_COCKPIT_IMAGE_BYTES = 2 * 1024 * 1024;
/** Cuerpo JSON con la imagen en base64 (33 % mas + margen). */
export const MAX_COCKPIT_BODY_BYTES = 4 * 1024 * 1024;

const MIN_ZOOM = 1;
const MAX_ZOOM = 2.5;
const MIN_ANGLE = -180;
const MAX_ANGLE = 180;

const ALLOWED_MIME = new Set(["image/webp", "image/png", "image/jpeg"]);

export interface CockpitConfig {
  zoom: number;
  angle: number;
  /** Data URL lista para usar en <img>, o null si no hay foto. */
  image: string | null;
  updatedAt: string | null;
}

export interface CockpitPatch {
  zoom?: number;
  angle?: number;
  /** Data URL de la imagen nueva. */
  image?: string;
}

interface CockpitMeta {
  version: number;
  zoom: number;
  angle: number;
  updatedAt: string | null;
}

/**
 * Preferencias visuales del Cockpit compartidas por todos los dispositivos
 * emparejados. La imagen se guarda aparte del JSON para no mezclar binario con
 * configuracion y poder servirla como data URL sin tocar el resto de la API.
 */
export class CockpitStore {
  private readonly metaFile: string;
  private readonly imageFile: string;
  private readonly log: Logger;
  private meta: CockpitMeta;

  constructor(dir: string, log: Logger) {
    this.metaFile = path.join(dir, "cockpit.json");
    this.imageFile = path.join(dir, "cockpit-wheel.bin");
    this.log = log.child("cockpit");
    this.meta = this.loadMeta();
  }

  get(): CockpitConfig {
    return {
      zoom: this.meta.zoom,
      angle: this.meta.angle,
      image: this.readImage(),
      updatedAt: this.meta.updatedAt,
    };
  }

  hasImage(): boolean {
    return fs.existsSync(this.imageFile);
  }

  update(patch: CockpitPatch): CockpitConfig {
    const next: CockpitMeta = { ...this.meta };
    let changed = false;

    if (patch.zoom !== undefined) {
      next.zoom = validateNumber(patch.zoom, MIN_ZOOM, MAX_ZOOM, "zoom");
      changed = true;
    }
    if (patch.angle !== undefined) {
      next.angle = validateNumber(patch.angle, MIN_ANGLE, MAX_ANGLE, "angle");
      changed = true;
    }
    if (patch.image !== undefined) {
      this.writeImage(patch.image);
      changed = true;
    }

    if (changed) {
      next.updatedAt = new Date().toISOString();
      this.meta = next;
      this.saveMeta();
    }
    return this.get();
  }

  clearImage(): CockpitConfig {
    if (fs.existsSync(this.imageFile)) {
      try {
        fs.unlinkSync(this.imageFile);
      } catch (error) {
        this.log.error("No se pudo borrar la foto del volante", error);
        throw new HttpError(
          500,
          "No se pudo borrar la foto del volante",
          "cockpit_save_failed",
        );
      }
    }
    this.meta = { ...this.meta, updatedAt: new Date().toISOString() };
    this.saveMeta();
    return this.get();
  }

  private readImage(): string | null {
    if (!fs.existsSync(this.imageFile)) return null;
    try {
      const bytes = fs.readFileSync(this.imageFile);
      const mime = sniffImage(bytes);
      if (!mime) {
        this.log.warn("La foto del cockpit no tiene un formato reconocible; se ignora");
        return null;
      }
      return `data:${mime};base64,${bytes.toString("base64")}`;
    } catch (error) {
      this.log.warn("No se pudo leer la foto del cockpit", error);
      return null;
    }
  }

  private writeImage(dataUrl: string): void {
    const bytes = decodeDataUrl(dataUrl);
    if (bytes.length > MAX_COCKPIT_IMAGE_BYTES) {
      throw new HttpError(
        413,
        `La imagen es demasiado grande (máx. ${Math.round(
          MAX_COCKPIT_IMAGE_BYTES / (1024 * 1024),
        )} MB)`,
        "cockpit_image_too_large",
      );
    }
    const mime = sniffImage(bytes);
    if (!mime) {
      throw new HttpError(
        422,
        "Formato de imagen no admitido. Usa JPG, PNG o WebP.",
        "invalid_cockpit_image",
      );
    }

    const tmp = `${this.imageFile}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.imageFile), { recursive: true });
      fs.writeFileSync(tmp, bytes, { mode: 0o600 });
      fs.renameSync(tmp, this.imageFile);
    } catch (error) {
      this.log.error("No se pudo guardar la foto del cockpit", error);
      throw new HttpError(
        500,
        "No se pudo guardar la foto del volante",
        "cockpit_save_failed",
      );
    }
  }

  private loadMeta(): CockpitMeta {
    const defaults: CockpitMeta = {
      version: FILE_VERSION,
      zoom: 1,
      angle: 0,
      updatedAt: null,
    };
    if (!fs.existsSync(this.metaFile)) return defaults;

    try {
      const parsed = JSON.parse(fs.readFileSync(this.metaFile, "utf8")) as unknown;
      if (!isRecord(parsed)) return defaults;
      return {
        version: FILE_VERSION,
        zoom: storedNumber(parsed.zoom, MIN_ZOOM, MAX_ZOOM) ?? defaults.zoom,
        angle: storedNumber(parsed.angle, MIN_ANGLE, MAX_ANGLE) ?? defaults.angle,
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
      };
    } catch (error) {
      this.log.warn("No se pudo leer cockpit.json; se usan valores por defecto", error);
      return defaults;
    }
  }

  private saveMeta(): void {
    const tmp = `${this.metaFile}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.metaFile), { recursive: true });
      fs.writeFileSync(tmp, `${JSON.stringify(this.meta, null, 2)}\n`, {
        encoding: "utf8",
        mode: 0o600,
      });
      fs.renameSync(tmp, this.metaFile);
    } catch (error) {
      this.log.error("No se pudieron guardar las preferencias del cockpit", error);
      throw new HttpError(
        500,
        "No se pudieron guardar las preferencias del cockpit",
        "cockpit_save_failed",
      );
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function storedNumber(
  value: unknown,
  min: number,
  max: number,
): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < min || value > max) return null;
  return value;
}

function validateNumber(
  value: number,
  min: number,
  max: number,
  name: string,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new HttpError(422, `El campo ${name} no es un número válido`, "invalid_cockpit");
  }
  if (value < min || value > max) {
    throw new HttpError(
      422,
      `El campo ${name} debe estar entre ${min} y ${max}`,
      "invalid_cockpit",
    );
  }
  return value;
}

/** Separa un data URL, valida el prefijo y devuelve los bytes. */
function decodeDataUrl(dataUrl: string): Buffer {
  if (typeof dataUrl !== "string") {
    throw new HttpError(422, "La imagen debe ser una cadena data URL", "invalid_cockpit");
  }
  const comma = dataUrl.indexOf(",");
  if (comma < 0) {
    throw new HttpError(422, "Formato de imagen inválido", "invalid_cockpit_image");
  }
  const header = dataUrl.slice(0, comma);
  const payload = dataUrl.slice(comma + 1).replace(/\s+/g, "");
  const match = /^data:([^;]+);base64$/i.exec(header);
  if (!match) {
    throw new HttpError(422, "Formato de imagen inválido", "invalid_cockpit_image");
  }
  const declared = (match[1] ?? "").toLowerCase();
  const normalized = declared === "image/jpg" ? "image/jpeg" : declared;
  if (!ALLOWED_MIME.has(normalized)) {
    throw new HttpError(
      422,
      "Formato de imagen no admitido. Usa JPG, PNG o WebP.",
      "invalid_cockpit_image",
    );
  }
  // Evita decodificar un base64 gigantesco antes de comprobar el limite.
  if (payload.length > Math.ceil((MAX_COCKPIT_IMAGE_BYTES * 4) / 3) + 32) {
    throw new HttpError(413, "La imagen es demasiado grande", "cockpit_image_too_large");
  }
  if (!payload) {
    throw new HttpError(422, "La imagen está vacía", "invalid_cockpit_image");
  }
  try {
    return Buffer.from(payload, "base64");
  } catch {
    throw new HttpError(422, "Formato de imagen inválido", "invalid_cockpit_image");
  }
}

/** Detecta el formato real por los magic bytes, sin fiarse del MIME declarado. */
function sniffImage(bytes: Buffer): string | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}
