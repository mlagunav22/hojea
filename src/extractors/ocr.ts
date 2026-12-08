import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Worker } from "tesseract.js";

/** Idiomas del OCR: español e inglés, cuyos datos viajan en paquetes npm (sin descargas). */
export const OCR_LANGUAGES = ["spa", "eng"] as const;

const require = createRequire(import.meta.url);
let shared: Promise<Worker> | null = null;

/** Reúne los datos de idioma en una sola carpeta, que es lo que tesseract.js espera. */
function languageDir(): string {
  const target = join(tmpdir(), "hojea-tessdata");
  mkdirSync(target, { recursive: true });
  for (const lang of OCR_LANGUAGES) {
    const file = `${lang}.traineddata.gz`;
    const destination = join(target, file);
    if (existsSync(destination)) continue;
    const packageDir = dirname(require.resolve(`@tesseract.js-data/${lang}/package.json`));
    copyFileSync(join(packageDir, "4.0.0_best_int", file), destination);
  }
  return target;
}

async function getWorker(): Promise<Worker> {
  shared ??= (async () => {
    const { createWorker } = await import("tesseract.js");
    return createWorker([...OCR_LANGUAGES], 1, {
      langPath: languageDir(),
      cacheMethod: "none",
      gzip: true,
    });
  })();
  try {
    return await shared;
  } catch (error) {
    shared = null;
    throw error;
  }
}

/** Lee el texto de una imagen (PNG, JPG…). */
export async function ocrImage(image: Uint8Array): Promise<string> {
  const worker = await getWorker();
  const { data } = await worker.recognize(Buffer.from(image));
  return data.text;
}

/** Libera el motor de OCR. Hay que llamarlo al terminar para que el proceso pueda salir. */
export async function terminateOcr(): Promise<void> {
  const pending = shared;
  shared = null;
  if (pending) await (await pending.catch(() => null))?.terminate();
}
