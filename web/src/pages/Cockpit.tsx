import React, { useEffect, useRef, useState } from "react";
import { errorMessage } from "../api";
import { DEFAULT_COCKPIT, prepareWheelImage } from "../cockpitImage";
import { CockpitPedals } from "../components/CockpitPedals";
import { CockpitWheel } from "../components/CockpitWheel";
import { Icon } from "../components/Icons";
import { Badge, Button, PageHeader } from "../components/ui";
import { useHub } from "../hub";

export function Cockpit(): React.ReactElement {
  const {
    cockpit,
    status,
    settings,
    wsState,
    refreshCockpit,
    saveCockpit,
    clearCockpitImage,
    notify,
  } = useHub();

  const config = cockpit ?? DEFAULT_COCKPIT;
  const [zoom, setZoom] = useState(config.zoom);
  const [angle, setAngle] = useState(config.angle);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [immersive, setImmersive] = useState(false);
  const [uploading, setUploading] = useState(false);

  const fileRef = useRef<HTMLInputElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const editedRef = useRef(false);

  const connected = Boolean(status?.connected);
  const forceEnabled = Boolean(settings?.hardware.forceEnabled);
  // Mientras el usuario no toque el encuadre, el volante usa directamente lo
  // que hay en el hub para no enseñar un salto de zoom al cargar la foto.
  const wheelZoom = editedRef.current ? zoom : (cockpit?.zoom ?? zoom);
  const wheelAngle = editedRef.current ? angle : (cockpit?.angle ?? angle);

  // Se carga al entrar: el arranque de la app no descarga la foto.
  useEffect(() => {
    void refreshCockpit().catch(() => undefined);
  }, [refreshCockpit]);

  // Sincroniza con el hub solo hasta que el usuario toca el encuadre. Así una
  // respuesta lenta no mueve los sliders mientras se está arrastrando.
  useEffect(() => {
    if (!cockpit || editedRef.current) return;
    setZoom(cockpit.zoom);
    setAngle(cockpit.angle);
  }, [cockpit]);

  // Guardado diferido del encuadre: no se lanza una petición por cada píxel.
  useEffect(() => {
    if (!cockpit || !editedRef.current) return;
    if (
      Math.abs(zoom - cockpit.zoom) < 0.001 &&
      Math.abs(angle - cockpit.angle) < 0.001
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      void saveCockpit({ zoom, angle }, { silent: true }).catch(() => undefined);
    }, 650);
    return () => window.clearTimeout(timer);
  }, [zoom, angle, cockpit, saveCockpit]);

  useEffect(() => {
    if (customizeOpen) {
      panelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [customizeOpen]);

  useEffect(() => {
    if (!immersive) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setImmersive(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [immersive]);

  const commitFrame = (): void => {
    if (!editedRef.current) return;
    void saveCockpit({ zoom, angle }, { silent: true }).catch(() => undefined);
  };

  const openCustomize = (): void => {
    setImmersive(false);
    setCustomizeOpen(true);
  };

  const pickPhoto = (): void => {
    fileRef.current?.click();
  };

  const handleFile = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setUploading(true);
    try {
      const dataUrl = await prepareWheelImage(file);
      try {
        await saveCockpit({ image: dataUrl }, { silent: true });
        notify("Foto del volante guardada", "success");
      } catch {
        // saveCockpit ya muestra el error.
      }
    } catch (error) {
      notify(errorMessage(error), "error");
    } finally {
      setUploading(false);
    }
  };

  const removePhoto = async (): Promise<void> => {
    if (!window.confirm("¿Quitar la foto y volver al volante por defecto?")) return;
    try {
      await clearCockpitImage();
      // La próxima foto debe empezar con el encuadre neutro, no con el zoom
      // que se usó con la foto anterior.
      editedRef.current = true;
      setZoom(1);
      setAngle(0);
      void saveCockpit({ zoom: 1, angle: 0 }, { silent: true }).catch(
        () => undefined,
      );
    } catch {
      // clearCockpitImage ya muestra el error.
    }
  };

  const resetFrame = (): void => {
    editedRef.current = true;
    setZoom(1);
    setAngle(0);
    void saveCockpit({ zoom: 1, angle: 0 }, { silent: true }).catch(
      () => undefined,
    );
  };

  const statusBadges = (
    <div className="cockpit-status">
      {wsState !== "open" ? (
        <Badge tone="danger" dot>
          Sin hub
        </Badge>
      ) : !connected ? (
        <Badge tone="warn" dot>
          Sin volante
        </Badge>
      ) : (
        <Badge tone="ok" dot>
          En línea
        </Badge>
      )}
      {settings && (
        <Badge tone={forceEnabled ? "accent" : "neutral"} dot>
          Fuerza {forceEnabled ? "ON" : "OFF"}
        </Badge>
      )}
      {status?.readOnly && <Badge tone="info">Solo lectura</Badge>}
      {status?.mock && <Badge tone="accent">Simulado</Badge>}
    </div>
  );

  return (
    <div className={`cockpit-page${immersive ? " is-immersive" : ""}`}>
      {immersive ? (
        <div className="cockpit-immersive-bar">
          {statusBadges}
          <Button
            size="sm"
            variant="ghost"
            icon="back"
            onClick={() => setImmersive(false)}
          >
            Salir
          </Button>
        </div>
      ) : (
        <PageHeader
          title="Cockpit"
          subtitle="Volante, pedales y torque en vivo. Solo visual: no cambia ajustes del volante."
          actions={
            <>
              {statusBadges}
              <Button
                variant="ghost"
                icon="image"
                onClick={openCustomize}
                aria-label="Personalizar volante"
              >
                Personalizar
              </Button>
              <Button
                variant="ghost"
                icon="expand"
                onClick={() => setImmersive(true)}
                aria-label="Pantalla completa"
              >
                Pantalla completa
              </Button>
            </>
          }
        />
      )}

      <div className="cockpit-stage">
        <div className="cockpit-wheel-column">
          <CockpitWheel
            image={config.image}
            zoom={wheelZoom}
            angle={wheelAngle}
          />
          {!config.image && !immersive && (
            <button
              type="button"
              className="cockpit-photo-hint"
              onClick={openCustomize}
            >
              <Icon name="image" size={16} />
              <span>Pon una foto de tu volante</span>
            </button>
          )}
        </div>
        <CockpitPedals />
      </div>

      {customizeOpen && !immersive && (
        <section className="cockpit-customize" ref={panelRef}>
          <div className="cockpit-customize-head">
            <div>
              <h2>Personalizar volante</h2>
              <p>La foto se guarda en el hub y se comparte con el móvil y el PC.</p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setCustomizeOpen(false)}
            >
              Cerrar
            </Button>
          </div>

          <div className="cockpit-customize-body">
            <div className="cockpit-photo-actions">
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(event) => void handleFile(event)}
              />
              <Button
                variant="primary"
                icon="upload"
                onClick={pickPhoto}
                disabled={uploading}
              >
                {uploading
                  ? "Preparando…"
                  : config.image
                    ? "Cambiar foto"
                    : "Elegir foto"}
              </Button>
              {config.image && (
                <Button
                  variant="ghost"
                  icon="trash"
                  onClick={() => void removePhoto()}
                  disabled={uploading}
                >
                  Quitar foto
                </Button>
              )}
              <p className="muted">
                JPG, PNG o WebP. La imagen se reduce a 1024 px antes de subirla.
              </p>
            </div>

            {config.image ? (
              <div className="cockpit-frame-controls">
                <label className="cockpit-slider">
                  <span>
                    Zoom <em>{zoom.toFixed(2)}×</em>
                  </span>
                  <input
                    type="range"
                    min={1}
                    max={2.5}
                    step={0.05}
                    value={zoom}
                    onChange={(event) => {
                      editedRef.current = true;
                      setZoom(Number(event.target.value));
                    }}
                    onPointerUp={commitFrame}
                    onKeyUp={commitFrame}
                    onBlur={commitFrame}
                  />
                </label>
                <label className="cockpit-slider">
                  <span>
                    Giro base <em>{angle.toFixed(0)}°</em>
                  </span>
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    step={1}
                    value={angle}
                    onChange={(event) => {
                      editedRef.current = true;
                      setAngle(Number(event.target.value));
                    }}
                    onPointerUp={commitFrame}
                    onKeyUp={commitFrame}
                    onBlur={commitFrame}
                  />
                </label>
                <div className="cockpit-frame-actions">
                  <Button size="sm" variant="ghost" onClick={resetFrame}>
                    Restablecer encuadre
                  </Button>
                </div>
              </div>
            ) : (
              <p className="muted cockpit-customize-empty">
                Sin foto se muestra un volante de serie. Elige una imagen para
                personalizarlo.
              </p>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
