import { extname } from "node:path";
import { extractDocx, extractOpenDocument, extractPptx, extractXlsx } from "./office.js";
import { extractPdf } from "./pdf.js";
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

export async function extractText(
  path: string,
  maxChars: number = DEFAULT_MAX_CHARS,
): Promise<string | null> {
  const extractor = EXTRACTORS[extname(path).toLowerCase()];
  if (!extractor) return null;
  const text = await extractor(path);
  if (text === null) return null;
  return text.length > maxChars ? text.slice(0, maxChars) : text;
}
