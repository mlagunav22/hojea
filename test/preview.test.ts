import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { indexFolder, MARK_END, MARK_START, openDb, previewDocument, type Db } from "../src/index.js";
import { startUiServer, type UiServer } from "../src/ui/server.js";

const fixtures = join(import.meta.dirname, "fixtures");

let folder: string;
let db: Db;
let server: UiServer;

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "hojea-preview-"));
  copyFileSync(join(fixtures, "informe.docx"), join(folder, "informe.docx"));
  copyFileSync(join(fixtures, "escaneado.pdf"), join(folder, "escaneado.pdf"));
  writeFileSync(join(folder, "largo.txt"), "relleno ".repeat(2000) + "TESORO escondido " + "relleno ".repeat(2000));
  writeFileSync(join(folder, "repetido.txt"), "uno dos uno tres uno");
  writeFileSync(join(folder, "gemelo-a.txt"), "acta de la reunion: primer documento");
  writeFileSync(join(folder, "gemelo-b.txt"), "acta de la reunion: segundo documento");
  db = openDb(":memory:");
  await indexFolder(db, folder);
  server = await startUiServer({ db });
});

afterAll(async () => {
  await server.close();
  db.close();
  rmSync(folder, { recursive: true, force: true });
});

const marked = (text: string) => [...text.matchAll(new RegExp(`${MARK_START}(.*?)${MARK_END}`, "g"))].map((match) => match[1]);

describe("vista previa", () => {
  it("devuelve el texto indexado sin marcas cuando no hay consulta", () => {
    const preview = previewDocument(db, join(folder, "informe.docx"))!;
    expect(preview.text).toContain("Pepito Pérez");
    expect(preview.text).not.toContain(MARK_START);
    expect(preview.matches).toBe(0);
    expect(preview).toMatchObject({ name: "informe.docx", ext: ".docx", error: null, cutStart: false, cutEnd: false });
  });

  it("marca las coincidencias ignorando tildes y mayúsculas, y cuenta todas", () => {
    const preview = previewDocument(db, join(folder, "informe.docx"), "PEREZ")!;
    expect(marked(preview.text)).toEqual(["Pérez"]);
    const repeated = previewDocument(db, join(folder, "repetido.txt"), "uno")!;
    expect(repeated.matches).toBe(3);
    expect(repeated.text).toBe(`${MARK_START}uno${MARK_END} dos ${MARK_START}uno${MARK_END} tres ${MARK_START}uno${MARK_END}`);
  });

  it("marca frases entre comillas y prefijos como la búsqueda", () => {
    expect(marked(previewDocument(db, join(folder, "informe.docx"), '"pepito pérez"')!.text)).toEqual(["Pepito Pérez"]);
    expect(marked(previewDocument(db, join(folder, "informe.docx"), "revis")!.text)).toEqual(["revisión"]);
  });

  it("marca la palabra corregida cuando la consulta tiene una errata", () => {
    expect(marked(previewDocument(db, join(folder, "informe.docx"), "pepit0")!.text)).toEqual(["Pepito"]);
  });

  it("con documentos largos recorta alrededor de la primera coincidencia", () => {
    const whole = previewDocument(db, join(folder, "largo.txt"))!;
    expect(whole).toMatchObject({ cutStart: false, cutEnd: false });
    const head = previewDocument(db, join(folder, "largo.txt"), "", 6000)!;
    expect(head).toMatchObject({ cutStart: false, cutEnd: true });
    expect(head.text.length).toBe(6000);
    const small = previewDocument(db, join(folder, "largo.txt"), "tesoro", 6000)!;
    expect(small.cutStart).toBe(true);
    expect(small.cutEnd).toBe(true);
    expect(small.text.length).toBe(6000);
    expect(marked(small.text)).toEqual(["TESORO"]);
  });

  it("cuando varios archivos coinciden, enseña el texto del que se pidió y no el de otro", () => {
    const a = previewDocument(db, join(folder, "gemelo-a.txt"), "reunion")!;
    const b = previewDocument(db, join(folder, "gemelo-b.txt"), "reunion")!;
    expect(a.text).toContain("primer documento");
    expect(b.text).toContain("segundo documento");
    expect(marked(b.text)).toEqual(["reunion"]);
  });

  it("de un archivo sin texto devuelve el aviso de OCR", () => {
    const scanned = previewDocument(db, join(folder, "escaneado.pdf"), "factura")!;
    expect(scanned.text).toBe("");
    expect(scanned.needsOcr).toBe(true);
  });

  it("devuelve null para un archivo que no está en el índice", () => {
    expect(previewDocument(db, join(folder, "otro.docx"))).toBeNull();
  });
});

describe("interfaz: /api/preview", () => {
  const get = (query: string, token = server.token) =>
    fetch(new URL(`/api/preview?${query}`, server.url), { headers: { "x-hojea-token": token } });

  it("devuelve la vista previa de un archivo indexado", async () => {
    const response = await get(`path=${encodeURIComponent(join(folder, "informe.docx"))}&q=pepito`);
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.matches).toBeGreaterThan(0);
    expect(body.text).toContain(MARK_START);
  });

  it("no enseña archivos que no estén en el índice ni sin token", async () => {
    expect((await get(`path=${encodeURIComponent(join(folder, "otro.docx"))}`)).status).toBe(404);
    expect((await get("path=/etc/passwd")).status).toBe(404);
    expect((await get("")).status).toBe(404);
    expect((await get(`path=${encodeURIComponent(join(folder, "informe.docx"))}`, "mal")).status).toBe(401);
  });
});
