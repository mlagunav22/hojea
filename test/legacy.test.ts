import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultDbPath, importLegacyIndex, openDb, stats } from "../src/index.js";

const windows = process.platform === "win32";
const ENV = ["HOJEA_DB", "PEEK_DB", "APPDATA", "XDG_DATA_HOME"] as const;

let base: string;
let saved: Record<string, string | undefined>;

const legacyFile = () => join(base, windows ? "Peek" : "peek", "index.db");
const currentFile = () => join(base, windows ? "Hojea" : "hojea", "index.db");

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "hojea-legacy-"));
  saved = Object.fromEntries(ENV.map((key) => [key, process.env[key]]));
  delete process.env.HOJEA_DB;
  delete process.env.PEEK_DB;
  process.env[windows ? "APPDATA" : "XDG_DATA_HOME"] = base;
});

afterEach(() => {
  for (const key of ENV) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  rmSync(base, { recursive: true, force: true });
});

function createLegacyIndex(): void {
  const old = openDb(legacyFile());
  old.prepare("INSERT INTO files (id, path, root, name, ext, size, mtime_ms, indexed_at) VALUES (1, '/docs/a.txt', '/docs', 'a.txt', '.txt', 5, 1, 1)").run();
  old.prepare("INSERT INTO fts (rowid, name, body) VALUES (1, 'a.txt', 'hola')").run();
  old.close();
}

describe("índice de cuando la aplicación se llamaba Peek", () => {
  it("la ruta por defecto es la de Hojea, aunque exista la de Peek", () => {
    createLegacyIndex();
    expect(defaultDbPath()).toBe(currentFile());
  });

  it("al abrir por primera vez copia el índice antiguo a la ruta de Hojea y no toca el original", () => {
    createLegacyIndex();
    expect(existsSync(currentFile())).toBe(false);
    const db = openDb();
    expect(stats(db).files).toBe(1);
    db.close();
    expect(existsSync(currentFile())).toBe(true);
    expect(existsSync(legacyFile())).toBe(true);
  });

  it("no pisa un índice de Hojea que ya existe", () => {
    openDb(currentFile()).close();
    createLegacyIndex();
    expect(importLegacyIndex()).toBe(false);
    const db = openDb();
    expect(stats(db).files).toBe(0);
    db.close();
  });

  it("no hace nada si no hay índice antiguo ni si se usa otra ruta", () => {
    expect(importLegacyIndex()).toBe(false);
    createLegacyIndex();
    const elsewhere = openDb(join(base, "otro.db"));
    elsewhere.close();
    expect(existsSync(currentFile())).toBe(false);
  });

  it("PEEK_DB ya no se tiene en cuenta", () => {
    writeFileSync(join(base, "viejo.db"), "");
    process.env.PEEK_DB = join(base, "viejo.db");
    expect(defaultDbPath()).toBe(currentFile());
  });
});
