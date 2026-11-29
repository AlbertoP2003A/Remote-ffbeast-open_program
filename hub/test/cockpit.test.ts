import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CockpitStore,
  MAX_COCKPIT_IMAGE_BYTES,
} from "../src/domain/cockpit.js";
import { HttpError } from "../src/errors.js";
import { createLogger } from "../src/log.js";

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

let dir: string | null = null;

function makeStore(): CockpitStore {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ffbeast-cockpit-test-"));
  const log = createLogger({ dir, level: "error" });
  return new CockpitStore(dir, log);
}

function expectHttpError(action: () => unknown, status: number): void {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).status).toBe(status);
    return;
  }
  throw new Error("Se esperaba un HttpError");
}

afterEach(() => {
  if (dir) {
    fs.rmSync(dir, { recursive: true, force: true });
    dir = null;
  }
});

describe("CockpitStore", () => {
  it("empieza con valores por defecto y sin foto", () => {
    const store = makeStore();
    expect(store.get()).toMatchObject({
      zoom: 1,
      angle: 0,
      image: null,
    });
    expect(store.hasImage()).toBe(false);
  });

  it("guarda y recupera zoom y ángulo entre instancias", () => {
    const store = makeStore();
    store.update({ zoom: 1.75, angle: -24 });
    const reloaded = new CockpitStore(dir as string, createLogger({ dir: dir as string, level: "error" }));
    expect(reloaded.get()).toMatchObject({ zoom: 1.75, angle: -24, image: null });
  });

  it("guarda una imagen válida y la sirve como data URL", () => {
    const store = makeStore();
    const saved = store.update({ image: PNG });
    expect(saved.image?.startsWith("data:image/png;base64,")).toBe(true);
    expect(store.hasImage()).toBe(true);

    const reloaded = new CockpitStore(dir as string, createLogger({ dir: dir as string, level: "error" }));
    expect(reloaded.get().image).toBe(saved.image);
  });

  it("borra solo la foto y conserva el encuadre", () => {
    const store = makeStore();
    store.update({ zoom: 2, angle: 30, image: PNG });
    const cleared = store.clearImage();
    expect(cleared).toMatchObject({ zoom: 2, angle: 30, image: null });
    expect(store.hasImage()).toBe(false);
  });

  it("rechaza zoom y ángulo fuera de rango", () => {
    const store = makeStore();
    expectHttpError(() => store.update({ zoom: 0.5 }), 422);
    expectHttpError(() => store.update({ zoom: 4 }), 422);
    expectHttpError(() => store.update({ angle: 181 }), 422);
    expectHttpError(() => store.update({ angle: Number.NaN }), 422);
  });

  it("rechaza formatos no permitidos y contenido que no es una imagen", () => {
    const store = makeStore();
    const svg = `data:image/svg+xml;base64,${Buffer.from("<svg/>").toString("base64")}`;
    expectHttpError(() => store.update({ image: svg }), 422);

    const fakePng = `data:image/png;base64,${Buffer.from("no soy un png").toString("base64")}`;
    expectHttpError(() => store.update({ image: fakePng }), 422);

    expectHttpError(() => store.update({ image: "https://ejemplo.com/volante.png" }), 422);
  });

  it("rechaza imágenes por encima del límite sin decodificarlas", () => {
    const store = makeStore();
    const oversized = Buffer.alloc(MAX_COCKPIT_IMAGE_BYTES + 1);
    oversized.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const dataUrl = `data:image/png;base64,${oversized.toString("base64")}`;
    expectHttpError(() => store.update({ image: dataUrl }), 413);
  });

  it("tolera un JSON o una imagen corruptos sin romper la vista", () => {
    const store = makeStore();
    fs.writeFileSync(path.join(dir as string, "cockpit.json"), "{no es json");
    fs.writeFileSync(path.join(dir as string, "cockpit-wheel.bin"), "tampoco es una imagen");

    const reloaded = new CockpitStore(dir as string, createLogger({ dir: dir as string, level: "error" }));
    expect(reloaded.get()).toMatchObject({ zoom: 1, angle: 0, image: null });
  });
});
