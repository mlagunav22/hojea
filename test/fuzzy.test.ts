import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { editDistance, indexFolder, maxDistance, normalizeTerm, openDb, search, smartSearch, suggestTerms, type Db } from "../src/index.js";

const fixtures = join(import.meta.dirname, "fixtures");

let folder: string;
let db: Db;

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "hojea-fuzzy-"));
  for (const name of ["informe.docx", "datos.xlsx", "presentacion.pptx", "contrato.pdf", "notas.txt"]) {
    copyFileSync(join(fixtures, name), join(folder, name));
  }
  db = openDb(":memory:");
  await indexFolder(db, folder);
});

afterEach(() => {
  db.close();
  rmSync(folder, { recursive: true, force: true });
});

describe("distancia de edición", () => {
  it("cuenta sustituciones, borrados, inserciones y letras cambiadas de sitio", () => {
    expect(editDistance("pepito", "pepito", 2)).toBe(0);
    expect(editDistance("pepit0", "pepito", 2)).toBe(1);
    expect(editDistance("pepto", "pepito", 2)).toBe(1);
    expect(editDistance("pepiito", "pepito", 2)).toBe(1);
    expect(editDistance("perze", "perez", 2)).toBe(1);
    expect(editDistance("casa", "pepito", 2)).toBeGreaterThan(2);
  });

  it("tolera más erratas en palabras largas", () => {
    expect(maxDistance(3)).toBe(0);
    expect(maxDistance(5)).toBe(1);
    expect(maxDistance(9)).toBe(2);
  });

  it("normaliza tildes y mayúsculas", () => {
    expect(normalizeTerm("MigRación")).toBe("migracion");
  });
});

describe("sugerencias del índice", () => {
  it("propone palabras que existen en los documentos", () => {
    expect(suggestTerms(db, "pepit0")).toContain("pepito");
    expect(suggestTerms(db, "migracon")).toContain("migracion");
  });

  it("no sugiere nada si la palabra ya existe o es el comienzo de otra", () => {
    expect(suggestTerms(db, "pepito")).toEqual([]);
    expect(suggestTerms(db, "migrac")).toEqual([]);
  });

  it("no corrige palabras muy cortas ni inventa lo que no se parece", () => {
    expect(suggestTerms(db, "xq")).toEqual([]);
    expect(suggestTerms(db, "zzzzzzzz")).toEqual([]);
  });
});

describe("búsqueda tolerante a erratas", () => {
  it("encuentra el documento y dice qué ha corregido", () => {
    const result = smartSearch(db, "pepit0");
    expect(result.hits.length).toBeGreaterThan(0);
    expect(result.corrections).toEqual([{ from: "pepit0", to: ["pepito"] }]);
  });

  it("encuentra una palabra con tilde mal escrita y con letras cambiadas", () => {
    expect(smartSearch(db, "ramirze").hits.map((hit) => hit.name)).toEqual(["contrato.pdf"]);
    expect(smartSearch(db, "migracon").hits.map((hit) => hit.name)).toEqual(["presentacion.pptx"]);
  });

  it("corrige solo la palabra con errata y mantiene el resto", () => {
    const result = smartSearch(db, "pepito gomex");
    expect(result.hits.map((hit) => hit.name)).toEqual(["datos.xlsx"]);
    expect(result.corrections.map((fix) => fix.from)).toEqual(["gomex"]);
  });

  it("no toca las búsquedas que ya tienen resultados", () => {
    const result = smartSearch(db, "pepito");
    expect(result.corrections).toEqual([]);
    expect(result.hits.map((hit) => hit.name)).toEqual(search(db, "pepito").map((hit) => hit.name));
  });

  it("no corrige frases entre comillas ni devuelve resultados falsos", () => {
    expect(smartSearch(db, '"ciudad rael"').hits).toEqual([]);
    expect(smartSearch(db, "zzzzzzzz").hits).toEqual([]);
  });
});
