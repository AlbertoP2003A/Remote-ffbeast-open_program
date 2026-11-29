import type { CockpitConfig } from "./types";

export const DEFAULT_COCKPIT: CockpitConfig = {
  zoom: 1,
  angle: 0,
  image: null,
  updatedAt: null,
};

/** Tamaño máximo del archivo original antes de comprimirlo. */
export const MAX_ORIGINAL_BYTES = 15 * 1024 * 1024;
/** Límite del hub para la imagen ya decodificada. */
export const MAX_STORED_BYTES = 2 * 1024 * 1024;

const MAX_SIDE = 1024;
const FALLBACK_SIDES = [1024, 800, 640, 512];

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("No se pudo leer la imagen."));
    };
    reader.onerror = () => reject(new Error("No se pudo leer la imagen."));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () =>
      reject(
        new Error(
          "No se pudo abrir la imagen. Prueba con un archivo JPG, PNG o WebP.",
        ),
      );
    image.src = src;
  });
}

function dataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(",");
  return comma < 0 ? 0 : Math.ceil(((dataUrl.length - comma - 1) * 3) / 4);
}

function drawScaled(
  image: HTMLImageElement,
  maxSide: number,
): HTMLCanvasElement {
  const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("El navegador no permite procesar la imagen.");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, width, height);
  return canvas;
}

/**
 * Comprime la foto en el cliente antes de subirla. Intenta WebP y, si el
 * navegador no lo soporta, cae a JPEG. Nunca sube el archivo original: el hub
 * guarda como máximo 2 MB y la vista solo necesita ~1024 px.
 */
export async function prepareWheelImage(file: File): Promise<string> {
  if (file.size > MAX_ORIGINAL_BYTES) {
    throw new Error("La foto es demasiado grande. Usa una de menos de 15 MB.");
  }
  if (file.type && !file.type.startsWith("image/")) {
    throw new Error("El archivo no parece una imagen.");
  }

  const original = await readAsDataUrl(file);
  const image = await loadImage(original);
  if (!image.width || !image.height) {
    throw new Error("La imagen no tiene un tamaño válido.");
  }

  for (const side of FALLBACK_SIDES) {
    const canvas = drawScaled(image, Math.min(side, MAX_SIDE));
    for (const type of ["image/webp", "image/jpeg"]) {
      for (const quality of [0.82, 0.72]) {
        const dataUrl = canvas.toDataURL(type, quality);
        if (!dataUrl.startsWith(`data:${type}`)) continue;
        if (dataUrlBytes(dataUrl) <= MAX_STORED_BYTES) return dataUrl;
      }
    }
  }

  throw new Error(
    "No se pudo comprimir la foto lo suficiente. Prueba con una imagen más pequeña.",
  );
}
