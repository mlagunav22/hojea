import { extname } from "node:path";
import { extractDocx, extractOpenDocument, extractPptx, extractXlsx } from "./office.js";
import { extractPdf, extractPdfDetailed } from "./pdf.js";
import { extractHtml, extractPlainText } from "./text.js";

type Extractor = (path: string) => Promise<string | null>;

const EXTRACTORS: Record<string, Extractor> = {
  ".docx": extractDocx,
  ".xlsx": extractXlsx,
  ".pptx": extractPptx,
  ".odt": extractOpenDocument,
  ".ods": extractOpenDocument,
  ".odp": extractOpenDocument,
  ".pdf": extractPdf,
  ".txt": extractPlainText,
  ".md": extractPlainText,
  ".csv": extractPlainText,
  ".log": extractPlainText,
  ".json": extractPlainText,
  ".html": extractHtml,
  ".htm": extractHtml,
};

export const SUPPORTED_EXTENSIONS = Object.keys(EXTRACTORS);

export function isSupported(path: string): boolean {
  return extname(path).toLowerCase() in EXTRACTORS;
}

export const DEFAULT_MAX_CHARS = 5_000_000;

export interface ExtractOptions {
  maxChars?: number;
  /** Lee con OCR los PDF escaneados (más lento). */
  ocr?: boolean;
}

export interface Extracted {
  text: string;
  /** Es un PDF con páginas de solo imagen que el OCR podría leer. */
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
