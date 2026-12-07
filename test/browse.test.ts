import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browseFolder, indexFolder, listRoots, openDb, type Db } from "../src/index.js";
import { startUiServer, type UiServer } from "../src/ui/server.js";

let root: string;
let other: string;
let db: Db;
let server: UiServer;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "hojea-browse-"));
  other = mkdtempSync(join(tmpdir(), "hojea-browse2-"));
  const write = (path: string, body: string, date: Date) => {
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, body);
    utimesSync(path, date, date);
  };
  write(join(root, "b-segundo.txt"), "dos", new Date(2026, 0, 2));
  write(join(root, "A-primero.md"), "uno uno uno", new Date(2026, 0, 3));
  write(join(root, "notas", "c.txt"), "tres", new Date(2026, 0, 1));
  write(join(root, "notas", "hondo", "d.txt"), "cuatro", new Date(2026, 0, 1));
  write(join(root, "100%_listo", "e.txt"), "cinco", new Date(2026, 0, 1));
  write(join(root, "100x", "f.txt"), "seis", new Date(2026, 0, 1));
  write(join(other, "g.txt"), "siete", new Date(2026, 0, 1));
  db = openDb(":memory:");
  await indexFolder(db, root);
  await indexFolder(db, other);
  server = await startUiServer({ db });
});

afterAll(async () => {
  await server.close();
  db.close();
  rmSync(root, { recursive: true, force: true });
  rmSync(other, { recursive: true, force: true });
});

describe("explorador: carpetas indexadas", () => {
  it("lista las carpetas de primer nivel con el total de archivos de cada una", () => {
    const { roots, total } = listRoots(db);
    expect(roots.map((entry) => entry.path).sort()).toEqual([root, other].sort());
    expect(roots.find((entry) => entry.path === root)).toMatchObject({ files: 6 });
    expect(total).toBe(7);
  });

  it("no repite una carpeta indexada que está dentro de otra", async () => {
    await indexFolder(db, join(root, "notas"));
    expect(listRoots(db).roots.map((entry) => entry.path)).not.toContain(join(root, "notas"));
    expect(listRoots(db).roots.find((entry) => entry.path === root)?.files).toBe(6);
  });
});

describe("explorador: contenido de una carpeta", () => {
  it("separa las subcarpetas de los archivos de ese nivel", () => {
    const result = browseFolder(db, root)!;
    expect(result.files.map((file) => file.name)).toEqual(["A-primero.md", "b-segundo.txt"]);
    expect(result.folders.map((folder) => [folder.name, folder.files])).toEqual([
      ["100%_listo", 1],
      ["100x", 1],
      ["notas", 2],
    ]);
    expect(result.folders[2].path).toBe(join(root, "notas"));
    expect(result.total).toBe(2);
    expect(result.truncated).toBe(false);
  });

  it("entra en las subcarpetas sin mezclar los niveles", () => {
    const notas = browseFolder(db, join(root, "notas"))!;
    expect(notas.files.map((file) => file.name)).toEqual(["c.txt"]);
    expect(notas.folders.map((folder) => folder.name)).toEqual(["hondo"]);
  });

  it("trata % y _ del nombre de la carpeta como texto", () => {
    expect(browseFolder(db, join(root, "100%_listo"))!.files.map((file) => file.name)).toEqual(["e.txt"]);
    expect(browseFolder(db, join(root, "100%"))).toBeNull();
    expect(browseFolder(db, join(root, "10_x"))).toBeNull();
  });

  it("ordena por nombre, tipo, tamaño y fecha, en los dos sentidos", () => {
    const names = (sort: "name" | "type" | "size" | "modified", descending = false) =>
      browseFolder(db, root, { sort, descending })!.files.map((file) => file.name);
    expect(names("name")).toEqual(["A-primero.md", "b-segundo.txt"]);
    expect(names("name", true)).toEqual(["b-segundo.txt", "A-primero.md"]);
    expect(names("type")).toEqual(["A-primero.md", "b-segundo.txt"]);
    expect(names("size")).toEqual(["b-segundo.txt", "A-primero.md"]);
    expect(names("size", true)).toEqual(["A-primero.md", "b-segundo.txt"]);
    expect(names("modified")).toEqual(["b-segundo.txt", "A-primero.md"]);
  });

  it("recorta la lista y avisa cuando hay más archivos de los que se devuelven", () => {
    const result = browseFolder(db, root, { limit: 1 })!;
    expect(result.files).toHaveLength(1);
    expect(result).toMatchObject({ total: 2, truncated: true });
  });

  it("devuelve null para una carpeta sin nada indexado", () => {
    expect(browseFolder(db, join(root, "no-existe"))).toBeNull();
    expect(browseFolder(db, join(tmpdir(), "hojea-sin-indexar"))).toBeNull();
  });
});

describe("interfaz: /api/roots y /api/browse", () => {
  const get = (path: string, token = server.token) => fetch(new URL(path, server.url), { headers: { "x-hojea-token": token } });

  it("devuelven las carpetas y el contenido", async () => {
    expect((await (await get("/api/roots")).json()).roots).toHaveLength(2);
    const browse = await (await get(`/api/browse?folder=${encodeURIComponent(root)}&sort=size&dir=desc`)).json();
    expect(browse.files.map((file: { name: string }) => file.name)).toEqual(["A-primero.md", "b-segundo.txt"]);
  });

  it("validan los parámetros y exigen token", async () => {
    expect((await get("/api/browse")).status).toBe(400);
    expect((await get(`/api/browse?folder=${encodeURIComponent(root)}&sort=drop`)).status).toBe(400);
    expect((await get(`/api/browse?folder=${encodeURIComponent(join(root, "nada"))}`)).status).toBe(404);
    expect((await get("/api/roots", "mal")).status).toBe(401);
  });
});
