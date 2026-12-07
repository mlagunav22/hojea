import { readFile, stat } from "node:fs/promises";

export const IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".tif", ".tiff"];

/** Las imágenes más pequeñas (iconos, miniaturas) no tienen texto que valga la pena leer. */
const MIN_BYTES = 8 * 1024;
/** Las más grandes tardarían minutos en leerse y suelen ser fotos. */
const MAX_BYTES = 30 * 1024 * 1024;

export interface ImageResult {
  text: string;
  /** Es una imagen que el OCR podría leer y no se ha leído. */
  needsOcr: boolean;
}

/** Deja solo las líneas con letras o números de verdad: el OCR de una foto sin texto devuelve basura. */
export function cleanOcrText(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => (line.match(/[\p{L}\p{N}]/gu) ?? []).length >= 3)
    .join("\n");
}

export async function extractImage(path: string, options: { ocr?: boolean } = {}): Promise<ImageResult> {
  if (!options.ocr) return { text: "", needsOcr: true };
  const { size } = await stat(path);
  if (size < MIN_BYTES || size > MAX_BYTES) return { text: "", needsOcr: false };
  const { ocrImage } = await import("./ocr.js");
  return { text: cleanOcrText(await ocrImage(await readFile(path))), needsOcr: false };
}
