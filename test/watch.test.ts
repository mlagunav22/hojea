import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { copyFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWatcher, indexFile, indexFolder, openDb, removePath, search, stats, type Db, type Watcher } from "../src/index.js";

const fixtures = join(import.meta.dirname, "fixtures");

let folder: string;
let db: Db;
let watcher: Watcher;

const names = (query: string) => search(db, query).map((hit) => hit.name);

/** Espera (con reintentos) a que se cumpla algo que depende del sistema de archivos. */
async function eventually(check: () => boolean, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("No se cumplió a tiempo");
}

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "hojea-watch-"));
  copyFileSync(join(fixtures, "notas.txt"), join(folder, "notas.txt"));
  db = openDb(":memory:");
  await indexFolder(db, folder);
  watcher = createWatcher(db, { debounceMs: 40 });
  expect(watcher.add(folder)).toBe(true);
});

afterEach(async () => {
  await watcher.close();
  db.close();
  rmSync(folder, { recursive: true, force: true });
});

describe("actualización de un solo archivo", () => {
  it("añade, actualiza y quita archivos sin recorrer la carpeta", async () => {
    const file = join(folder, "nuevo.txt");
    writeFileSync(file, "el zorro marron");
    expect(await indexFile(db, folder, file)).toBe("added");
    expect(await indexFile(db, folder, file)).toBe("unchanged");
    writeFileSync(file, "el lobo gris, mucho más largo que antes");
    expect(await indexFile(db, folder, file)).toBe("updated");
    expect(names("zorro")).toEqual([]);
    expect(names("lobo")).toEqual(["nuevo.txt"]);
    rmSync(file);
    expect(await indexFile(db, folder, file)).toBe("removed");
    expect(names("lobo")).toEqual([]);
  });

  it("ignora archivos ocultos, temporales y basura del sistema", async () => {
    for (const name of [".oculto.txt", "~$borrador.txt", "Thumbs.db"]) {
      const file = join(folder, name);
      writeFileSync(file, "secreto");
      expect(await indexFile(db, folder, file)).toBe("skipped");
    }
    expect(stats(db).files).toBe(1);
  });

  it("de un formato que no sabe leer solo guarda el nombre", async () => {
    const file = join(folder, "programa.exe");
    writeFileSync(file, "secreto");
    expect(await indexFile(db, folder, file)).toBe("added");
    expect(names("programa")).toEqual(["programa.exe"]);
    expect(names("secreto")).toEqual([]);
  });

  it("quita del índice todo lo que cuelga de una carpeta, y solo eso", async () => {
    mkdirSync(join(folder, "sub"));
    mkdirSync(join(folder, "sub2"));
    writeFileSync(join(folder, "sub", "a.txt"), "alfa");
    writeFileSync(join(folder, "sub2", "b.txt"), "beta");
    await indexFolder(db, folder);
    expect(removePath(db, join(folder, "sub"))).toBe(1);
    expect(names("alfa")).toEqual([]);
    expect(names("beta")).toEqual(["b.txt"]);
  });
});

describe("vigilante de carpetas", () => {
  it("indexa un archivo nuevo, sus cambios y su borrado", async () => {
    const file = join(folder, "informe-nuevo.txt");
    writeFileSync(file, "presupuesto del cliente zafiro");
    await eventually(() => names("zafiro").length === 1);

    writeFileSync(file, "presupuesto del cliente esmeralda con mas texto");
    await eventually(() => names("esmeralda").length === 1 && names("zafiro").length === 0);

    rmSync(file);
    await eventually(() => names("esmeralda").length === 0);
  });

  it("detecta archivos dentro de carpetas nuevas y su borrado completo", async () => {
    const sub = join(folder, "proyecto", "docs");
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(sub, "nota.txt"), "contenido de rubi");
    await eventually(() => names("rubi").length === 1);
    rmSync(join(folder, "proyecto"), { recursive: true, force: true });
    await eventually(() => names("rubi").length === 0);
  });

  it("sigue a un archivo que se renombra", async () => {
    const from = join(folder, "borrador.txt");
    writeFileSync(from, "palabra topacio");
    await eventually(() => names("topacio").length === 1);
    renameSync(from, join(folder, "final.txt"));
    await eventually(() => names("topacio").join() === "final.txt");
  });

  it("no vigila dos veces la misma carpeta y puede dejar de vigilarla", async () => {
    expect(watcher.add(folder)).toBe(false);
    expect(watcher.roots()).toEqual([folder]);
    watcher.remove(folder);
    expect(watcher.roots()).toEqual([]);
    writeFileSync(join(folder, "tarde.txt"), "palabra ignorada");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(names("ignorada")).toEqual([]);
  });

  it("avisa de cada cambio", async () => {
    watcher.remove(folder);
    const events: string[] = [];
    const other = createWatcher(db, { debounceMs: 40, onChange: (event) => events.push(`${event.status}:${event.path}`) });
    other.add(folder);
    const file = join(folder, "aviso.txt");
    writeFileSync(file, "contenido para avisar");
    await eventually(() => events.includes(`added:${file}`));
    await other.close();
  });
});
