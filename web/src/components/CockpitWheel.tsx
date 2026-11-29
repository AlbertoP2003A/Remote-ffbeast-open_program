import React from "react";
import { useHub } from "../hub";
import { useLiveState } from "../live";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function signed(value: number, digits = 1): string {
  return `${value >= 0 ? "+" : ""}${value.toFixed(digits)}`;
}

function DefaultWheel(): React.ReactElement {
  return (
    <svg
      className="cockpit-wheel-default"
      viewBox="0 0 200 200"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="cockpit-rim" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3a4454" />
          <stop offset="0.5" stopColor="#20262f" />
          <stop offset="1" stopColor="#141920" />
        </linearGradient>
        <radialGradient id="cockpit-hub" cx="0.5" cy="0.32" r="0.85">
          <stop offset="0" stopColor="#2c3440" />
          <stop offset="1" stopColor="#0d1015" />
        </radialGradient>
      </defs>

      <circle cx="100" cy="100" r="87" fill="none" stroke="#0a0d12" strokeWidth="24" />
      <circle cx="100" cy="100" r="87" fill="none" stroke="url(#cockpit-rim)" strokeWidth="17" />
      <circle cx="100" cy="100" r="76" fill="none" stroke="rgba(255,255,255,0.07)" strokeWidth="1.5" />

      <path d="M100 100 L24 100" stroke="#20262f" strokeWidth="30" strokeLinecap="round" />
      <path d="M100 100 L176 100" stroke="#20262f" strokeWidth="30" strokeLinecap="round" />
      <path d="M100 100 L100 176" stroke="#20262f" strokeWidth="30" strokeLinecap="round" />
      <path d="M100 100 L32 100" stroke="rgba(255,255,255,0.07)" strokeWidth="2" strokeLinecap="round" />
      <path d="M100 100 L168 100" stroke="rgba(255,255,255,0.07)" strokeWidth="2" strokeLinecap="round" />
      <path d="M100 100 L100 168" stroke="rgba(255,255,255,0.07)" strokeWidth="2" strokeLinecap="round" />

      <circle cx="100" cy="100" r="32" fill="url(#cockpit-hub)" stroke="#3a4454" strokeWidth="2" />
      <circle
        cx="100"
        cy="100"
        r="18"
        fill="#141920"
        stroke="rgba(255,176,32,0.4)"
        strokeWidth="1.5"
      />
      <circle cx="100" cy="100" r="6" fill="var(--accent)" />
      <circle cx="100" cy="14" r="7" fill="var(--accent)" />
      <circle cx="100" cy="14" r="3" fill="#0d1015" opacity="0.6" />
      <path
        d="M56 88 Q100 78 144 88"
        fill="none"
        stroke="rgba(255,176,32,0.4)"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function CockpitWheel({
  image,
  zoom,
  angle,
}: {
  image: string | null;
  zoom: number;
  angle: number;
}): React.ReactElement {
  const { settings, status } = useHub();
  const live = useLiveState();

  const range = settings?.effects.motionRange ?? 900;
  const degrees = live?.positionDegrees ?? 0;
  const torque = live?.torquePercent ?? 0;
  const connected = Boolean(status?.connected);
  const rotation = angle + degrees;
  const torqueRatio = clamp(torque / 100, -1, 1);
  const torqueWidth = Math.abs(torqueRatio) * 50;
  const torqueLeft = torqueRatio >= 0 ? 50 : 50 - torqueWidth;

  return (
    <div className="cockpit-wheel-block">
      <div
        className={`cockpit-wheel${image ? " has-photo" : ""}`}
        role="img"
        aria-label={live ? "Volante en vivo" : "Volante sin datos en vivo"}
      >
        <div
          className="cockpit-wheel-rotor"
          style={{ transform: `rotate(${rotation}deg)` }}
        >
          {image ? (
            <img
              className="cockpit-wheel-photo"
              src={image}
              alt=""
              draggable={false}
              style={{ transform: `scale(${zoom})` }}
            />
          ) : (
            <DefaultWheel />
          )}
        </div>
        <span className="cockpit-wheel-pointer" aria-hidden="true" />
        <span className="cockpit-wheel-hub" aria-hidden="true" />
        {!live && (
          <span className="cockpit-wheel-offline">
            {connected ? "Esperando datos" : "Volante desconectado"}
          </span>
        )}
      </div>

      <div className="cockpit-readouts">
        <div className="cockpit-readout">
          <span>Posición</span>
          <strong>{live ? `${signed(degrees)}°` : "—"}</strong>
        </div>
        <div className="cockpit-readout">
          <span>Torque</span>
          <strong className={live && torque < 0 ? "is-negative" : undefined}>
            {live ? `${signed(torque, 0)}%` : "—"}
          </strong>
        </div>
        <div className="cockpit-readout">
          <span>Recorrido</span>
          <strong>±{(range / 2).toFixed(0)}°</strong>
        </div>
      </div>

      <div className="cockpit-torque">
        <div className="cockpit-torque-head">
          <span>Torque en vivo</span>
          <em>{live ? `${signed(torque, 0)}%` : "sin datos"}</em>
        </div>
        <div className="cockpit-torque-track" aria-hidden="true">
          <span className="cockpit-torque-zero" />
          <span
            className={`cockpit-torque-fill${torqueRatio < 0 ? " is-negative" : ""}`}
            style={{ left: `${torqueLeft}%`, width: `${torqueWidth}%` }}
          />
        </div>
        <div className="cockpit-torque-scale" aria-hidden="true">
          <span>-100%</span>
          <span>0</span>
          <span>+100%</span>
        </div>
      </div>
    </div>
  );
}
