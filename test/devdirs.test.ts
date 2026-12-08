import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWatcher, getSetting, indexFolder, openDb, search, setSetting, type Db } from "../src/index.js";
import { DEV_DIRS, INCLUDE_DEV_DIRS_KEY, ignoredDirsFor, includeDevDirs } from "../src/index/scanner.js";

let folder: string;
let db: Db;

const names = (query: string) => search(db, query).map((hit) => hit.name);

async function eventually(check: () => boolean, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("No se cumplió a tiempo");
}

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "hojea-devdirs-"));
  for (const dir of ["node_modules", "site-packages", "__pycache__", "AppData", ".git"]) {
    mkdirSync(join(folder, dir));
    writeFileSync(join(folder, dir, "dentro.txt"), `contenido de ${dir.replace(/\W/g, "")}`);
  }
  writeFileSync(join(folder, "fuera.txt"), "contenido normal");
  db = openDb(":memory:");
});

afterEach(() => {
  db.close();
  rmSync(folder, { recursive: true, force: true });
});

describe("ajustes guardados en el índice", () => {
  it("guarda y lee valores, y los sobrescribe", () => {
    expect(getSetting(db, "algo")).toBeNull();
    setSetting(db, "algo", "1");
    setSetting(db, "algo", "2");
    expect(getSetting(db, "algo")).toBe("2");
  });
});

describe("carpetas de programación", () => {
  it("por defecto se ignoran", async () => {
    expect(includeDevDirs(db)).toBe(false);
    await indexFolder(db, folder);
    expect(names("contenido")).toEqual(["fuera.txt"]);
  });

  it("con el ajuste activado se indexan, pero las del sistema y las ocultas siguen ignoradas", async () => {
    setSetting(db, INCLUDE_DEV_DIRS_KEY, "1");
    expect(includeDevDirs(db)).toBe(true);
    await indexFolder(db, folder);
    const found = search(db, "contenido").map((hit) => hit.path.slice(folder.length + 1).split(/[\\/]/)[0]);
    expect(found.sort()).toEqual(["__pycache__", "fuera.txt", "node_modules", "site-packages"]);
  });

  it("al desactivarlo y reindexar, desaparecen del índice", async () => {
    setSetting(db, INCLUDE_DEV_DIRS_KEY, "1");
    await indexFolder(db, folder);
    expect(search(db, "contenido")).toHaveLength(4);
    setSetting(db, INCLUDE_DEV_DIRS_KEY, "0");
    const report = await indexFolder(db, folder);
    expect(report.removed).toBe(3);
    expect(names("contenido")).toEqual(["fuera.txt"]);
  });

  it("solo quita de la lista de ignoradas las de programación", () => {
    setSetting(db, INCLUDE_DEV_DIRS_KEY, "1");
    const ignored = ignoredDirsFor(db);
    for (const name of DEV_DIRS) expect(ignored.has(name)).toBe(false);
    for (const name of ["appdata", "program files", "$recycle.bin"]) expect(ignored.has(name)).toBe(true);
  });

  it("el vigilante respeta el ajuste", async () => {
    await indexFolder(db, folder);
    const watcher = createWatcher(db, { debounceMs: 40 });
    try {
      expect(watcher.add(folder)).toBe(true);
      writeFileSync(join(folder, "node_modules", "nuevo.txt"), "paquete ignorado");
      writeFileSync(join(folder, "visible.txt"), "archivo visible");
      await eventually(() => names("visible").length === 1);
      expect(names("ignorado")).toEqual([]);

      setSetting(db, INCLUDE_DEV_DIRS_KEY, "1");
      writeFileSync(join(folder, "node_modules", "otro.txt"), "paquete incluido");
      await eventually(() => names("incluido").length === 1);
    } finally {
      await watcher.close();
    }
  });
});
