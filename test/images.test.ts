import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractDocument, indexFolder, openDb, search, SUPPORTED_EXTENSIONS, type Db } from "../src/index.js";
import { cleanOcrText } from "../src/extractors/image.js";
import { terminateOcr } from "../src/extractors/ocr.js";

const fixtures = join(import.meta.dirname, "fixtures");
const images = ["captura.png", "cartel.jpg", "paisaje.png", "rotulo.webp"];

let folder: string;
let db: Db;

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "hojea-img-"));
  for (const name of images) copyFileSync(join(fixtures, name), join(folder, name));
  // Un icono diminuto: demasiado pequeño para tener texto.
  copyFileSync(join(fixtures, "paisaje.png"), join(folder, "paisaje.png"));
  writeFileSync(join(folder, "icono.png"), Buffer.alloc(200));
  db = openDb(":memory:");
});

afterAll(async () => {
  await terminateOcr();
  db.close();
  rmSync(folder, { recursive: true, force: true });
});

const needsOcr = (name: string) =>
  (db.prepare("SELECT needs_ocr AS n FROM files WHERE name = ?").get(name) as { n: number }).n;

describe("imágenes", () => {
  it("se reconocen como formatos soportados", () => {
    for (const ext of [".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".tif", ".tiff"]) {
      expect(SUPPORTED_EXTENSIONS).toContain(ext);
    }
  });

  it("limpia el ruido del OCR y conserva el texto de verdad", () => {
    expect(cleanOcrText("  Hola   mundo \n\n~ ;\nab\nFactura 2026\n")).toBe("Hola mundo\nFactura 2026");
  });

  it("sin OCR no hay texto, se encuentran por el nombre y se anota que se podrían leer", async () => {
    expect(await extractDocument(join(folder, "captura.png"))).toEqual({ text: "", needsOcr: true });
    await indexFolder(db, folder);
    expect(search(db, "ramirez")).toEqual([]);
    expect(search(db, "captura").map((hit) => hit.name)).toEqual(["captura.png"]);
    expect(needsOcr("captura.png")).toBe(1);
  });

  it("con OCR lee capturas, fotos de carteles y WebP, y las hace buscables", async () => {
    const report = await indexFolder(db, folder, { ocr: true });
    expect(report.failed).toBe(0);
    expect(search(db, "pepito ramirez").map((hit) => hit.name)).toEqual(["captura.png"]);
    expect(search(db, "confluence").map((hit) => hit.name)).toEqual(["captura.png"]);
    expect(search(db, "calatrava").map((hit) => hit.name).sort()).toEqual(["cartel.jpg", "rotulo.webp"]);
    expect(needsOcr("captura.png")).toBe(0);
  }, 120_000);

  it("una imagen sin texto o demasiado pequeña queda vacía y no se vuelve a leer", async () => {
    expect((await extractDocument(join(folder, "paisaje.png"), { ocr: true }))?.text).toBe("");
    expect((await extractDocument(join(folder, "icono.png"), { ocr: true }))?.text).toBe("");
    expect(needsOcr("icono.png")).toBe(0);
    const report = await indexFolder(db, folder, { ocr: true });
    expect(report.updated).toBe(0);
  }, 60_000);

  it("el resultado indica el texto encontrado dentro de la imagen", async () => {
    const hit = search(db, "migracion")[0];
    expect(hit.snippet).toContain("Migracion");
  });
});
