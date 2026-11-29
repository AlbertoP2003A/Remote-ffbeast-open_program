import React from "react";
import { useLiveState } from "../live";
import { pedalPercent } from "../pedals";

const PEDALS = [
  { key: "rx", label: "Pedal 1", hid: "Rx" },
  { key: "ry", label: "Pedal 2", hid: "Ry" },
  { key: "rz", label: "Pedal 3", hid: "Rz" },
] as const;

export function CockpitPedals(): React.ReactElement {
  const live = useLiveState();
  const axes = live?.axes ?? null;

  return (
    <section className="cockpit-pedals-card" aria-label="Pedales en vivo">
      <div className="cockpit-pedals-head">
        <span>Pedales</span>
        <em>{axes ? "Rx · Ry · Rz" : "sin datos"}</em>
      </div>

      <div className="cockpit-pedals">
        {PEDALS.map((pedal) => {
          const value = axes?.[pedal.key];
          const pct = typeof value === "number" ? pedalPercent(value) : 0;
          return (
            <div className="cockpit-pedal" key={pedal.key}>
              <div
                className="cockpit-pedal-track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(pct)}
                aria-label={`${pedal.label}: ${pct.toFixed(0)} por ciento`}
              >
                <span
                  className="cockpit-pedal-fill"
                  style={{ height: `${pct}%` }}
                />
                <span className="cockpit-pedal-ticks" aria-hidden="true" />
              </div>
              <strong>{axes ? `${pct.toFixed(0)}%` : "—"}</strong>
              <span className="cockpit-pedal-label">
                {pedal.label}
                <em>{pedal.hid}</em>
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
