import { getSetting, setSetting, type Db } from "./db.js";

/** Una búsqueda tal y como se ve en pantalla: la consulta y los filtros activos. */
export interface SearchSpec {
  query: string;
  /** Tipo de archivo del filtro («all» si no hay). */
  type: string;
  /** Filtro de fecha («» si no hay). */
  date: string;
  /** Filtro de tamaño («» si no hay). */
  size: string;
  /** Carpeta a la que se limitó la búsqueda, o null para todo el índice. */
  folder: string | null;
}

export interface SavedSearch extends SearchSpec {
  id: number;
  name: string;
  createdAt: number;
}

export interface HistoryEntry extends SearchSpec {
  id: number;
  usedAt: number;
}

export const HISTORY_LIMIT = 20;
export const SAVED_LIMIT = 100;
export const HISTORY_KEY = "history.enabled";
const MAX_QUERY = 500;
const MAX_NAME = 80;
const MAX_FOLDER = 1024;
const WORD = /^[a-z0-9_-]{0,24}$/i;

/** Valida lo que llega del navegador; devuelve null si no es una búsqueda razonable. */
export function normalizeSpec(raw: unknown): SearchSpec | null {
  if (typeof raw !== "object" || raw === null) return null;
  const value = raw as Record<string, unknown>;
  const query = typeof value.query === "string" ? value.query.trim() : "";
  if (!query || query.length > MAX_QUERY) return null;
  const type = value.type === undefined ? "all" : value.type;
  const date = value.date === undefined ? "" : value.date;
  const size = value.size === undefined ? "" : value.size;
  if (typeof type !== "string" || typeof date !== "string" || typeof size !== "string") return null;
  if (!WORD.test(type) || !WORD.test(date) || !WORD.test(size)) return null;
  const folder = value.folder ?? null;
  if (folder !== null && (typeof folder !== "string" || !folder || folder.length > MAX_FOLDER)) return null;
  return { query, type: type || "all", date, size, folder };
}

function parseSpec(json: string): SearchSpec {
  return normalizeSpec(JSON.parse(json)) ?? { query: "", type: "all", date: "", size: "", folder: null };
}

const sameSpec = (a: SearchSpec, b: SearchSpec): boolean =>
  a.query === b.query && a.type === b.type && a.date === b.date && a.size === b.size && a.folder === b.folder;

export function cleanName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const clean = name.replace(/\s+/g, " ").trim();
  return clean && clean.length <= MAX_NAME ? clean : null;
}

/* ---------- búsquedas guardadas ---------- */

export function listSaved(db: Db): SavedSearch[] {
  const rows = db.prepare("SELECT id, name, spec, created_at AS createdAt FROM saved_searches ORDER BY id").all() as {
    id: number;
    name: string;
    spec: string;
    createdAt: number;
  }[];
  return rows.map(({ spec, ...row }) => ({ ...row, ...parseSpec(spec) }));
}

/** Guarda una búsqueda con su nombre. Devuelve null si el nombre o la búsqueda no son válidos o se llegó al límite. */
export function addSaved(db: Db, name: unknown, rawSpec: unknown): SavedSearch | null {
  const clean = cleanName(name);
  const spec = normalizeSpec(rawSpec);
  if (!clean || !spec) return null;
  const count = (db.prepare("SELECT COUNT(*) AS n FROM saved_searches").get() as { n: number }).n;
  if (count >= SAVED_LIMIT) return null;
  const createdAt = Date.now();
  const id = Number(
    db.prepare("INSERT INTO saved_searches (name, spec, created_at) VALUES (?, ?, ?)").run(clean, JSON.stringify(spec), createdAt).lastInsertRowid,
  );
  return { id, name: clean, createdAt, ...spec };
}

export function renameSaved(db: Db, id: unknown, name: unknown): boolean {
  const clean = cleanName(name);
  if (!clean || typeof id !== "number" || !Number.isInteger(id)) return false;
  return db.prepare("UPDATE saved_searches SET name = ? WHERE id = ?").run(clean, id).changes > 0;
}

export function deleteSaved(db: Db, id: unknown): boolean {
  if (typeof id !== "number" || !Number.isInteger(id)) return false;
  return db.prepare("DELETE FROM saved_searches WHERE id = ?").run(id).changes > 0;
}

/* ---------- historial ---------- */

export function historyEnabled(db: Db): boolean {
  return getSetting(db, HISTORY_KEY) !== "0";
}

export function setHistoryEnabled(db: Db, enabled: boolean): void {
  setSetting(db, HISTORY_KEY, enabled ? "1" : "0");
}

export function listHistory(db: Db): HistoryEntry[] {
  const rows = db.prepare("SELECT id, spec, used_at AS usedAt FROM search_history ORDER BY id DESC LIMIT ?").all(HISTORY_LIMIT) as {
    id: number;
    spec: string;
    usedAt: number;
  }[];
  return rows.map(({ spec, ...row }) => ({ ...row, ...parseSpec(spec) }));
}

/**
 * Apunta una búsqueda en el historial. No guarda duplicados seguidos (solo actualiza la hora),
 * conserva como mucho HISTORY_LIMIT y no hace nada si el historial está desactivado.
 */
export function recordHistory(db: Db, rawSpec: unknown): boolean {
  const spec = normalizeSpec(rawSpec);
  if (!spec || !historyEnabled(db)) return false;
  const last = db.prepare("SELECT id, spec FROM search_history ORDER BY id DESC LIMIT 1").get() as { id: number; spec: string } | undefined;
  db.transaction(() => {
    if (last && sameSpec(parseSpec(last.spec), spec)) {
      db.prepare("UPDATE search_history SET used_at = ? WHERE id = ?").run(Date.now(), last.id);
      return;
    }
    db.prepare("INSERT INTO search_history (spec, used_at) VALUES (?, ?)").run(JSON.stringify(spec), Date.now());
    db.prepare("DELETE FROM search_history WHERE id NOT IN (SELECT id FROM search_history ORDER BY id DESC LIMIT ?)").run(HISTORY_LIMIT);
  })();
  return true;
}

export function clearHistory(db: Db): number {
  return db.prepare("DELETE FROM search_history").run().changes;
}
