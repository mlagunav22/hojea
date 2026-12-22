import Database from "better-sqlite3";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { searchableName } from "./names.js";

export type Db = Database.Database;

/** Carpeta de datos de la aplicación: `Hojea` en Windows (APPDATA) y `hojea` en Linux (XDG_DATA_HOME). */
function dataDir(name: { windows: string; linux: string }): string {
  if (process.platform === "win32") {
    return join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), name.windows);
  }
  return join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), name.linux);
}

/** Ruta estándar del índice, sin tener en cuenta `HOJEA_DB`. */
function standardDbPath(): string {
  return join(dataDir({ windows: "Hojea", linux: "hojea" }), "index.db");
}

export function defaultDbPath(): string {
  return process.env.HOJEA_DB || standardDbPath();
}

/**
 * Antes la aplicación se llamaba Peek y guardaba el índice en su propia carpeta.
 * Si todavía no hay índice de Hojea, copia el de Peek a la ruta nueva (sin tocar el antiguo).
 * Devuelve true si ha copiado algo.
 */
export function importLegacyIndex(target: string = standardDbPath()): boolean {
  const legacy = join(dataDir({ windows: "Peek", linux: "peek" }), "index.db");
  if (existsSync(target) || !existsSync(legacy)) return false;
  mkdirSync(dirname(target), { recursive: true });
  // La base de datos va con sus archivos de registro (-wal y -shm) si los hay, para no perder cambios recientes.
  for (const suffix of ["", "-wal", "-shm"]) {
    if (existsSync(legacy + suffix)) copyFileSync(legacy + suffix, target + suffix);
  }
  return true;
}

/** Ajustes que comparten la interfaz, la línea de comandos y el vigilante: viven en el propio índice. */
export function getSetting(db: Db, key: string): string | null {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setSetting(db: Db, key: string, value: string): void {
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

export function openDb(path: string = defaultDbPath()): Db {
  if (path !== ":memory:") {
    if (path === standardDbPath()) importLegacyIndex(path);
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  migrate(db);
  return db;
}

function migrate(db: Db): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS files (
      id         INTEGER PRIMARY KEY,
      path       TEXT NOT NULL UNIQUE,
      root       TEXT NOT NULL,
      name       TEXT NOT NULL,
      ext        TEXT NOT NULL,
      size       INTEGER NOT NULL,
      mtime_ms   INTEGER NOT NULL,
      indexed_at INTEGER NOT NULL,
      error      TEXT
    );
    CREATE INDEX IF NOT EXISTS files_root ON files(root);
    CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(
      name,
      body,
      tokenize = 'unicode61 remove_diacritics 2'
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS fts_vocab USING fts5vocab(fts, 'row');
    CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS saved_searches (
      id         INTEGER PRIMARY KEY,
      name       TEXT NOT NULL,
      spec       TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS search_history (
      id      INTEGER PRIMARY KEY,
      spec    TEXT NOT NULL,
      used_at INTEGER NOT NULL
    );
  `);
  const columns = db.prepare("PRAGMA table_info(files)").all() as { name: string }[];
  if (!columns.some((column) => column.name === "needs_ocr")) {
    // 1 = PDF con páginas de solo imagen que se indexó sin OCR: se releerá cuando se active.
    db.exec("ALTER TABLE files ADD COLUMN needs_ocr INTEGER NOT NULL DEFAULT 0");
  }
  if ((db.pragma("user_version", { simple: true }) as number) < 1) {
    // Versión 1: el nombre indexado incluye también las carpetas. Se actualiza sin tocar el texto de los documentos.
    const rows = db.prepare("SELECT id, root, path FROM files").all() as { id: number; root: string; path: string }[];
    const rename = db.prepare("UPDATE fts SET name = ? WHERE rowid = ?");
    db.transaction(() => {
      for (const row of rows) rename.run(searchableName(row.root, row.path), row.id);
    })();
    db.pragma("user_version = 1");
  }
}
