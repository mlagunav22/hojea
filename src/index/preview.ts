import type { Db } from "./db.js";
import { MARK_END, MARK_START, buildMatchQuery, correctedMatchQuery } from "./search.js";

export interface Preview {
  name: string;
  path: string;
  ext: string;
  size: number;
  mtimeMs: number;
  /** Error que hubo al leer el archivo al indexarlo, si lo hubo. */
  error: string | null;
  /** Es una imagen o un PDF escaneado que el OCR podría leer y aún no se ha leído. */
  needsOcr: boolean;
  /** Texto indexado, con las coincidencias entre MARK_START y MARK_END. */
  text: string;
  matches: number;
  /** El texto empieza o acaba más allá de lo que se devuelve. */
  cutStart: boolean;
  cutEnd: boolean;
}

export const DEFAULT_PREVIEW_CHARS = 300_000;
const CONTEXT_BEFORE = 4_000;

// better-sqlite3 pasa los números de JavaScript como decimales y, junto a un MATCH, FTS5 ignora entonces el filtro
// por rowid y devuelve la primera fila que coincide: hay que convertirlo a entero.
function highlighted(db: Db, id: number, match: string): string | null {
  const row = db
    .prepare(`SELECT highlight(fts, 1, @start, @end) AS text FROM fts WHERE fts MATCH @match AND rowid = CAST(@id AS INTEGER)`)
    .get({ start: MARK_START, end: MARK_END, match, id }) as { text: string } | undefined;
  return row && row.text.includes(MARK_START) ? row.text : null;
}

/**
 * Devuelve el texto que Hojea ha indexado de un archivo, con las palabras buscadas marcadas
 * (también las de una consulta corregida por errata). Null si el archivo no está en el índice.
 */
export function previewDocument(db: Db, path: string, query = "", maxChars = DEFAULT_PREVIEW_CHARS): Preview | null {
  const file = db
    .prepare("SELECT id, name, ext, size, mtime_ms AS mtimeMs, error, needs_ocr AS needsOcr FROM files WHERE path = ?")
    .get(path) as
    | { id: number; name: string; ext: string; size: number; mtimeMs: number; error: string | null; needsOcr: number }
    | undefined;
  if (!file) return null;
  const body = (db.prepare("SELECT body FROM fts WHERE rowid = ?").get(file.id) as { body: string } | undefined)?.body ?? "";

  let text = body;
  const exact = buildMatchQuery(query);
  if (exact) {
    const corrected = () => {
      const match = correctedMatchQuery(db, query);
      return match ? highlighted(db, file.id, match) : null;
    };
    text = highlighted(db, file.id, exact) ?? corrected() ?? body;
  }

  let cutStart = false;
  let cutEnd = false;
  if (text.length > maxChars) {
    const first = text.indexOf(MARK_START);
    const start = first > CONTEXT_BEFORE ? first - CONTEXT_BEFORE : 0;
    cutStart = start > 0;
    cutEnd = start + maxChars < text.length;
    text = text.slice(start, start + maxChars);
  }
  return {
    name: file.name,
    path,
    ext: file.ext,
    size: file.size,
    mtimeMs: file.mtimeMs,
    error: file.error,
    needsOcr: file.needsOcr === 1,
    text,
    matches: text.split(MARK_START).length - 1,
    cutStart,
    cutEnd,
  };
}
