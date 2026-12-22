import { extname } from "node:path";
import { extractZip } from "./archive.js";
import { extractEpub } from "./epub.js";
import { IMAGE_EXTENSIONS, extractImage } from "./image.js";
import { extractDoc, extractPpt, extractXls } from "./legacy.js";
import { extractEml, extractMsg } from "./mail.js";
import { extractDocx, extractOpenDocument, extractPptx, extractXlsx } from "./office.js";
import { extractRtf } from "./rtf.js";
import { extractPdf, extractPdfDetailed } from "./pdf.js";
import { extractHtml, extractPlainText } from "./text.js";

type Extractor = (path: string) => Promise<string | null>;

const EXTRACTORS: Record<string, Extractor> = {
  ".docx": extractDocx,
  ".doc": extractDoc,
  ".xlsx": extractXlsx,
  ".xls": extractXls,
  ".pptx": extractPptx,
  ".ppt": extractPpt,
  ".odt": extractOpenDocument,
  ".ods": extractOpenDocument,
  ".odp": extractOpenDocument,
  ".eml": extractEml,
  ".msg": extractMsg,
  ".zip": (path) => extractZip(path, (name) => isSupported(name) && extname(name).toLowerCase() !== ".zip", extractZipEntry),
  ".pdf": extractPdf,
  ".epub": extractEpub,
  ".rtf": extractRtf,
  ".txt": extractPlainText,
  ".md": extractPlainText,
  ".csv": extractPlainText,
  ".log": extractPlainText,
  ".json": extractPlainText,
  ".html": extractHtml,
  ".htm": extractHtml,
  // Las imágenes solo se leen con OCR (lo gestiona extractDocument); sin él se indexan solo por el nombre.
  ...Object.fromEntries(IMAGE_EXTENSIONS.map((ext) => [ext, async () => ""])),
};

// Dentro de un zip no se usa OCR: sería muy lento y la lectura es solo del texto que ya hay.
async function extractZipEntry(path: string): Promise<string | null> {
  return (await extractDocument(path, { ocr: false }))?.text ?? null;
}

export const SUPPORTED_EXTENSIONS = Object.keys(EXTRACTORS);

export function isSupported(path: string): boolean {
  return extname(path).toLowerCase() in EXTRACTORS;
}

export const DEFAULT_MAX_CHARS = 5_000_000;

export interface ExtractOptions {
  maxChars?: number;
  /** Lee con OCR los PDF escaneados y las imágenes (más lento). */
  ocr?: boolean;
}

export interface Extracted {
  text: string;
  /** Es un PDF con páginas de solo imagen, o una imagen, que el OCR podría leer. */
  needsOcr: boolean;
}

export async function extractDocument(path: string, options: ExtractOptions = {}): Promise<Extracted | null> {
  const ext = extname(path).toLowerCase();
  const extractor = EXTRACTORS[ext];
  if (!extractor) return null;
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
  let text: string | null;
  let needsOcr = false;
  if (ext === ".pdf") {
    const result = await extractPdfDetailed(path, { ocr: options.ocr });
    text = result.text;
    needsOcr = result.needsOcr;
  } else if (IMAGE_EXTENSIONS.includes(ext)) {
    const result = await extractImage(path, { ocr: options.ocr });
    text = result.text;
    needsOcr = result.needsOcr;
  } else {
    text = await extractor(path);
  }
  if (text === null) return null;
  return { text: text.length > maxChars ? text.slice(0, maxChars) : text, needsOcr };
}

export async function extractText(
  path: string,
  maxChars: number = DEFAULT_MAX_CHARS,
): Promise<string | null> {
  return (await extractDocument(path, { maxChars }))?.text ?? null;
}
