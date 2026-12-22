import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { indexFolder, openDb, search, type Db } from "../src/index.js";

const fixtures = join(import.meta.dirname, "fixtures");
const FILES = [
  "informe-antiguo.doc",
  "datos-antiguo.xls",
  "presentacion-antiguo.ppt",
  "datos.ods",
  "presentacion.odp",
  "correo.eml",
  "correo.msg",
  "archivos.zip",
  "libro.epub",
  "nota.rtf",
];

let folder: string;
let db: Db;

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "hojea-formatos-"));
  for (const name of FILES) copyFileSync(join(fixtures, name), join(folder, name));
  db = openDb(":memory:");
  await indexFolder(db, folder);
});

afterAll(() => {
  db.close();
  rmSync(folder, { recursive: true, force: true });
});

const names = (query: string) => search(db, query).map((hit) => hit.name).sort();

describe("formatos nuevos en el índice", () => {
  it("indexa todos sin errores", () => {
    const failed = db.prepare("SELECT name, error FROM files WHERE error IS NOT NULL").all();
    expect(failed).toEqual([]);
    expect((db.prepare("SELECT COUNT(*) AS n FROM files").get() as { n: number }).n).toBe(FILES.length);
  });

  it("encuentra por el contenido de los formatos antiguos", () => {
    expect(names("migración")).toEqual(
      expect.arrayContaining(["presentacion-antiguo.ppt", "presentacion.odp", "correo.msg"]),
    );
    expect(names("Lucía")).toEqual(expect.arrayContaining(["informe-antiguo.doc", "correo.eml", "correo.msg"]));
    expect(names("licencias jira")).toEqual(expect.arrayContaining(["datos-antiguo.xls", "datos.ods"]));
  });

  it("encuentra por el contenido de un correo y de un zip", () => {
    expect(names("argamasilla")).toContain("correo.eml");
    expect(names("zanahoria")).toEqual(["archivos.zip"]);
    expect(names("manzana")).toEqual([]);
  });

  it("encuentra por el contenido de un libro .epub y de un .rtf", () => {
    expect(names("saturnino")).toEqual(["libro.epub"]);
    expect(names("adelaida")).toEqual(["nota.rtf"]);
  });
});
