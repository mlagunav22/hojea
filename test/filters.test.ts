import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { indexFolder, openDb, parseDate, parseSize, search, smartSearch, type Db } from "../src/index.js";
import { startUiServer, type UiServer } from "../src/ui/server.js";

describe("parseSize", () => {
  it("entiende unidades, decimales con coma y bytes sueltos", () => {
    expect(parseSize("500")).toBe(500);
    expect(parseSize("2KB")).toBe(2048);
    expect(parseSize("1,5 MB")).toBe(1.5 * 1024 ** 2);
    expect(parseSize("2gb")).toBe(2 * 1024 ** 3);
    expect(parseSize("10m")).toBe(10 * 1024 ** 2);
  });
  it("rechaza lo que no es un tamaño", () => {
    for (const bad of ["", "mucho", "5 TB", "-3MB", "MB"]) expect(() => parseSize(bad)).toThrow(/Tamaño no válido/);
  });
});

describe("parseDate", () => {
  const now = new Date(2026, 11, 7, 15, 30); // 7 dic 2026
  it("entiende fechas completas y meses, con límite superior exclusivo", () => {
    expect(parseDate("2026-03-31")).toBe(new Date(2026, 2, 31).getTime());
    expect(parseDate("2026-03-31", { end: true })).toBe(new Date(2026, 3, 1).getTime());
    expect(parseDate("2026-03")).toBe(new Date(2026, 2, 1).getTime());
    expect(parseDate("2026-12", { end: true })).toBe(new Date(2027, 0, 1).getTime());
  });
  it("entiende «hoy» y las fechas relativas", () => {
    expect(parseDate("hoy", { now })).toBe(new Date(2026, 11, 7).getTime());
    expect(parseDate("hoy", { now, end: true })).toBe(new Date(2026, 11, 8).getTime());
    expect(parseDate("7d", { now })).toBe(new Date(2026, 11, 0, 15, 30).getTime());
    expect(parseDate("2w", { now })).toBe(new Date(2026, 10, 23, 15, 30).getTime());
    expect(parseDate("3m", { now })).toBe(new Date(2026, 8, 7, 15, 30).getTime());
    expect(parseDate("1y", { now })).toBe(new Date(2025, 11, 7, 15, 30).getTime());
  });
  it("rechaza fechas inventadas", () => {
    for (const bad of ["ayer", "2026-02-31", "2026-13", "31/03/2026", "d7", ""]) {
      expect(() => parseDate(bad)).toThrow(/Fecha no válida/);
    }
  });
});

describe("búsqueda con filtros", () => {
  let root: string;
  let db: Db;
  const names = (options: Parameters<typeof search>[2]) => search(db, "pepito", options).map((hit) => hit.name).sort();

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "hojea-filtros-"));
    mkdirSync(join(root, "clientes"));
    mkdirSync(join(root, "clientes_viejos"));
    mkdirSync(join(root, "100%_listo"));
    const write = (path: string, body: string, date: Date) => {
      writeFileSync(path, body);
      utimesSync(path, date, date);
    };
    write(join(root, "reciente.txt"), "pepito 1", new Date(2026, 11, 1));
    write(join(root, "antiguo.txt"), "pepito 2".padEnd(5000, " "), new Date(2024, 0, 15));
    write(join(root, "clientes", "cliente.txt"), "pepito 3", new Date(2026, 5, 10));
    write(join(root, "clientes_viejos", "viejo.txt"), "pepito 4", new Date(2026, 5, 10));
    write(join(root, "100%_listo", "especial.txt"), "pepito 5", new Date(2026, 5, 10));
    db = openDb(":memory:");
    await indexFolder(db, root);
  });
  afterAll(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("sin filtros devuelve todo", () => {
    expect(names({})).toHaveLength(5);
  });

  it("filtra por fecha de modificación (desde incluido, hasta excluido)", () => {
    expect(names({ modifiedAfter: new Date(2026, 0, 1).getTime() })).toEqual(["cliente.txt", "especial.txt", "reciente.txt", "viejo.txt"]);
    expect(names({ modifiedBefore: new Date(2025, 0, 1).getTime() })).toEqual(["antiguo.txt"]);
    expect(names({ modifiedAfter: new Date(2026, 5, 10).getTime(), modifiedBefore: new Date(2026, 5, 11).getTime() })).toEqual([
      "cliente.txt",
      "especial.txt",
      "viejo.txt",
    ]);
  });

  it("filtra por tamaño", () => {
    expect(names({ minSize: 1000 })).toEqual(["antiguo.txt"]);
    expect(names({ maxSize: 1000 })).toHaveLength(4);
    expect(names({ minSize: 100, maxSize: 1000 })).toEqual([]);
  });

  it("filtra por carpeta y subcarpetas sin confundir nombres parecidos", () => {
    expect(names({ folder: join(root, "clientes") })).toEqual(["cliente.txt"]);
    expect(names({ folder: join(root, "clientes") + "/" })).toEqual(["cliente.txt"]);
    expect(names({ folder: root })).toHaveLength(5);
  });

  it("trata % y _ de la carpeta como texto, no como comodines", () => {
    expect(names({ folder: join(root, "100%_listo") })).toEqual(["especial.txt"]);
    expect(names({ folder: join(root, "1%") })).toEqual([]);
    expect(names({ folder: join(root, "client_s") })).toEqual([]);
  });

  it("combina filtros y también se aplican al corregir erratas", () => {
    expect(names({ folder: root, minSize: 1000, modifiedBefore: new Date(2025, 0, 1).getTime() })).toEqual(["antiguo.txt"]);
    expect(smartSearch(db, "pepit0", { maxSize: 1000 }).hits).toHaveLength(4);
  });
});

describe("interfaz: filtros en /api/search", () => {
  let root: string;
  let db: Db;
  let server: UiServer;
  const fixtures = join(import.meta.dirname, "fixtures");
  const hits = async (query: string) => {
    const response = await fetch(new URL(`/api/search?q=pepito&${query}`, server.url), { headers: { "x-hojea-token": server.token } });
    return ((await response.json()) as { hits: { name: string }[] }).hits.map((hit) => hit.name).sort();
  };

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "hojea-api-filtros-"));
    copyFileSync(join(fixtures, "datos.xlsx"), join(root, "datos.xlsx"));
    copyFileSync(join(fixtures, "notas.txt"), join(root, "notas.txt"));
    // En Windows, copiar un archivo conserva su fecha de modificación (la del checkout): se fija a «ahora»
    // para que el filtro «modificados en el último minuto» no dependa de lo que tarde el ejecutor en llegar al test.
    const now = new Date();
    for (const name of ["datos.xlsx", "notas.txt"]) utimesSync(join(root, name), now, now);
    db = openDb(":memory:");
    await indexFolder(db, root);
    server = await startUiServer({ db });
  });
  afterAll(async () => {
    await server.close();
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("acepta carpeta, fecha y tamaño", async () => {
    const small = statSync(join(root, "notas.txt")).size;
    expect(await hits(`folder=${encodeURIComponent(root)}`)).toEqual(["datos.xlsx", "notas.txt"]);
    expect(await hits(`folder=${encodeURIComponent(join(root, "otra"))}`)).toEqual([]);
    expect(await hits("after=0&before=1")).toEqual([]);
    expect(await hits(`after=${Date.now() - 60_000}`)).toEqual(["datos.xlsx", "notas.txt"]);
    expect(await hits(`minSize=${small + 1}`)).toEqual(["datos.xlsx"]);
    expect(await hits(`maxSize=${small}`)).toEqual(["notas.txt"]);
  });

  it("ignora valores que no son números en vez de fallar", async () => {
    expect(await hits("after=ayer&minSize=-5&maxSize=")).toEqual(["datos.xlsx", "notas.txt"]);
  });
});
