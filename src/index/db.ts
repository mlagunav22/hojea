import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";

export type Db = Database.Database;

export function defaultDbPath(): string {
  if (process.env.PEEK_DB) return process.env.PEEK_DB;
  if (process.platform === "win32") {
    const base = process.env.APPDATA ?? join(homedir(), "AppData", "Roaming");
    return join(base, "Peek", "index.db");
  }
  const base = process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share");
  return join(base, "peek", "index.db");
}

export function openDb(path: string = defaultDbPath()): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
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
  `);
  const columns = db.prepare("PRAGMA table_info(files)").all() as { name: string }[];
  if (!columns.some((column) => column.name === "needs_ocr")) {
    // 1 = PDF con páginas de solo imagen que se indexó sin OCR: se releerá cuando se active.
    db.exec("ALTER TABLE files ADD COLUMN needs_ocr INTEGER NOT NULL DEFAULT 0");
  }
}
