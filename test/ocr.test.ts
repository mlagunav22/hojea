import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractDocument, indexFolder, openDb, search, type Db } from "../src/index.js";
import { terminateOcr } from "../src/extractors/ocr.js";

const fixtures = join(import.meta.dirname, "fixtures");

let folder: string;
let db: Db;

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "hojea-ocr-"));
  copyFileSync(join(fixtures, "escaneado.pdf"), join(folder, "escaneado.pdf"));
  copyFileSync(join(fixtures, "contrato.pdf"), join(folder, "contrato.pdf"));
  db = openDb(":memory:");
});

afterAll(async () => {
  await terminateOcr();
  db.close();
  rmSync(folder, { recursive: true, force: true });
});

const needsOcr = () =>
  (db.prepare("SELECT needs_ocr AS n FROM files WHERE name = 'escaneado.pdf'").get() as { n: number }).n;

describe("OCR de PDF escaneados", () => {
  it("sin OCR no hay texto, pero se anota que se podría leer", async () => {
    const scanned = await extractDocument(join(folder, "escaneado.pdf"));
    expect(scanned).toEqual({ text: "", needsOcr: true });
    const normal = await extractDocument(join(folder, "contrato.pdf"));
    expect(normal?.needsOcr).toBe(false);
    expect(normal?.text).toContain("Ramirez");

    await indexFolder(db, folder);
    expect(search(db, "consultoria")).toEqual([]);
    expect(needsOcr()).toBe(1);
  });

  it("con OCR lee el texto de la imagen y lo hace buscable", async () => {
    const report = await indexFolder(db, folder, { ocr: true });
    expect(report.updated).toBe(1);
    expect(report.unchanged).toBe(1);
    expect(search(db, "consultoria ciudad real").map((hit) => hit.name)).toEqual(["escaneado.pdf"]);
    expect(search(db, "pepito ramirez").map((hit) => hit.name)).toContain("escaneado.pdf");
    expect(needsOcr()).toBe(0);
  }, 90_000);

  it("no vuelve a leer con OCR lo que ya se leyó", async () => {
    const report = await indexFolder(db, folder, { ocr: true });
    expect(report.updated).toBe(0);
    expect(report.unchanged).toBe(2);
  }, 30_000);
});
