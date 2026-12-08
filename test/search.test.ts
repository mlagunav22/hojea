import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildMatchQuery,
  forgetFolder,
  indexFolder,
  openDb,
  search,
  stats,
  MARK_END,
  MARK_START,
  type Db,
} from "../src/index.js";

const fixtures = join(import.meta.dirname, "fixtures");

let folder: string;
let db: Db;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "hojea-"));
  for (const name of ["informe.docx", "datos.xlsx", "presentacion.pptx", "contrato.pdf", "notas.txt"]) {
    copyFileSync(join(fixtures, name), join(folder, name));
  }
  db = openDb(":memory:");
});

afterEach(() => {
  db.close();
  rmSync(folder, { recursive: true, force: true });
});

describe("buildMatchQuery", () => {
  it("convierte cada palabra en un prefijo y las une con AND", () => {
    expect(buildMatchQuery("pepito perez")).toBe('"pepito"* AND "perez"*');
  });

  it("respeta las frases entre comillas", () => {
    expect(buildMatchQuery('"Ciudad Real" pepito')).toBe('"Ciudad Real" AND "pepito"*');
  });

  it("no se rompe con operadores o símbolos de FTS", () => {
    expect(buildMatchQuery("NEAR(a b) OR c*")).not.toBeNull();
    expect(() => search(db, 'a" OR (:')).not.toThrow();
  });

  it("devuelve null si no queda nada que buscar", () => {
    expect(buildMatchQuery("   ")).toBeNull();
    expect(buildMatchQuery('""')).toBeNull();
  });
});

describe("indexar y buscar", () => {
  it("encuentra un nombre dentro de documentos de varios formatos", async () => {
    const report = await indexFolder(db, folder);
    expect(report).toMatchObject({ scanned: 5, added: 5, failed: 0 });

    const hits = search(db, "pepito");
    const names = hits.map((hit) => hit.name).sort();
    expect(names).toEqual(["contrato.pdf", "datos.xlsx", "informe.docx", "notas.txt", "presentacion.pptx"]);
  });

  it("ignora tildes y mayúsculas en la consulta y en el texto", async () => {
    await indexFolder(db, folder);
    expect(search(db, "PEREZ").map((hit) => hit.name)).toEqual(["informe.docx"]);
    expect(search(db, "pérez").map((hit) => hit.name)).toEqual(["informe.docx"]);
    expect(search(db, "ramírez").map((hit) => hit.name)).toEqual(["contrato.pdf"]);
  });

  it("encuentra por el principio de una palabra", async () => {
    await indexFolder(db, folder);
    expect(search(db, "migrac").map((hit) => hit.name)).toEqual(["presentacion.pptx"]);
  });

  it("exige todas las palabras y acepta frases exactas", async () => {
    await indexFolder(db, folder);
    expect(search(db, "pepito gomez").map((hit) => hit.name)).toEqual(["datos.xlsx"]);
    expect(search(db, '"ciudad real"').map((hit) => hit.name)).toEqual(["datos.xlsx"]);
    expect(search(db, '"real ciudad"')).toEqual([]);
  });

  it("devuelve un fragmento con la coincidencia marcada", async () => {
    await indexFolder(db, folder);
    const [hit] = search(db, "lucia");
    expect(hit.snippet).toContain(`${MARK_START}Lucía${MARK_END}`);
  });

  it("también busca en el nombre del archivo", async () => {
    await indexFolder(db, folder);
    expect(search(db, "informe")[0].name).toBe("informe.docx");
  });

  it("filtra por extensión y limita los resultados", async () => {
    await indexFolder(db, folder);
    expect(search(db, "pepito", { ext: ["pdf", ".txt"] }).map((hit) => hit.ext).sort()).toEqual([".pdf", ".txt"]);
    expect(search(db, "pepito", { limit: 2 })).toHaveLength(2);
  });

  it("encuentra números sueltos de una hoja de cálculo", async () => {
    await indexFolder(db, folder);
    expect(search(db, "987654").map((hit) => hit.name)).toEqual(["datos.xlsx"]);
  });
});

describe("indexado incremental", () => {
  it("no vuelve a leer lo que no ha cambiado", async () => {
    await indexFolder(db, folder);
    const second = await indexFolder(db, folder);
    expect(second).toMatchObject({ added: 0, updated: 0, unchanged: 5, removed: 0 });
  });

  it("actualiza un archivo modificado y refleja el nuevo contenido", async () => {
    await indexFolder(db, folder);
    const target = join(folder, "notas.txt");
    writeFileSync(target, "Ahora habla de Rosalía\n");
    const later = new Date(Date.now() + 5000);
    utimesSync(target, later, later);

    const report = await indexFolder(db, folder);
    expect(report).toMatchObject({ updated: 1, unchanged: 4 });
    expect(search(db, "rosalia").map((hit) => hit.name)).toEqual(["notas.txt"]);
    expect(search(db, "pan").map((hit) => hit.name)).not.toContain("notas.txt");
  });

  it("añade los archivos nuevos y quita los borrados", async () => {
    await indexFolder(db, folder);
    rmSync(join(folder, "contrato.pdf"));
    mkdirSync(join(folder, "sub"));
    writeFileSync(join(folder, "sub", "nuevo.md"), "# Nota\nPepito Nuevo\n");

    const report = await indexFolder(db, folder);
    expect(report).toMatchObject({ added: 1, removed: 1 });
    expect(search(db, "ramirez")).toEqual([]);
    expect(search(db, "nuevo").map((hit) => hit.name)).toContain("nuevo.md");
  });

  it("guarda el error de un archivo corrupto y sigue con los demás", async () => {
    writeFileSync(join(folder, "roto.docx"), "esto no es un zip");
    const report = await indexFolder(db, folder);
    expect(report).toMatchObject({ scanned: 6, added: 5, failed: 1 });
    expect(stats(db).failed).toBe(1);
    expect(search(db, "pepito").length).toBe(5);

    const again = await indexFolder(db, folder);
    expect(again.unchanged).toBe(6);
  });

  it("ignora carpetas ocultas, node_modules y archivos temporales de Office", async () => {
    mkdirSync(join(folder, ".git"));
    mkdirSync(join(folder, "node_modules"));
    writeFileSync(join(folder, ".git", "a.txt"), "secreto");
    writeFileSync(join(folder, "node_modules", "b.txt"), "secreto");
    writeFileSync(join(folder, "~$informe.docx"), "secreto");
    await indexFolder(db, folder);
    expect(search(db, "secreto")).toEqual([]);
  });

  it("no lee el contenido de un archivo demasiado grande, pero sí lo encuentra por el nombre", async () => {
    const report = await indexFolder(db, folder, { maxFileSize: 1000 });
    expect(report.scanned).toBe(5);
    expect(search(db, "ramirez")).toEqual([]);
    expect(search(db, "contrato").map((hit) => hit.name)).toEqual(["contrato.pdf"]);
  });

  it("olvida una carpeta entera", async () => {
    await indexFolder(db, folder);
    expect(forgetFolder(db, folder)).toBe(5);
    expect(search(db, "pepito")).toEqual([]);
    expect(stats(db).files).toBe(0);
  });
});
