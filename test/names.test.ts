import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { indexFolder, openDb, search, type Db } from "../src/index.js";
import { searchableName } from "../src/index/names.js";

const fixtures = join(import.meta.dirname, "fixtures");

let folder: string;
let db: Db;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "hojea-nombres-"));
  mkdirSync(join(folder, "Contratos 2026", "clientes_vip"), { recursive: true });
  copyFileSync(join(fixtures, "contrato.pdf"), join(folder, "Contratos 2026", "clientes_vip", "acuerdo-final.pdf"));
  writeFileSync(join(folder, "vacaciones_playa.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]));
  writeFileSync(join(folder, "presupuesto.bin"), "contenido que no se lee");
  db = openDb(":memory:");
});

afterEach(() => {
  db.close();
  rmSync(folder, { recursive: true, force: true });
});

const names = (query: string) => search(db, query).map((hit) => hit.name);

describe("búsqueda por nombre", () => {
  it("compone el nombre con las carpetas desde la carpeta indexada", () => {
    expect(searchableName("/a", "/a/Contratos 2026/clientes_vip/acuerdo-final.pdf")).toBe(
      "acuerdo final Contratos 2026 clientes vip",
    );
    expect(searchableName("/a", "/a/foto.png")).toBe("foto");
  });

  it("encuentra archivos de cualquier formato por su nombre, sin tildes ni mayúsculas", async () => {
    const report = await indexFolder(db, folder);
    expect(report).toMatchObject({ scanned: 3, added: 3, failed: 0 });
    expect(names("VACACIONES")).toEqual(["vacaciones_playa.png"]);
    expect(names("presupuesto")).toEqual(["presupuesto.bin"]);
    expect(names("contenido")).toEqual([]);
  });

  it("encuentra por el nombre de las carpetas", async () => {
    await indexFolder(db, folder);
    expect(names("clientes vip")).toEqual(["acuerdo-final.pdf"]);
    expect(names("contratos")).toEqual(["acuerdo-final.pdf"]);
  });

  it("la coincidencia solo en el nombre no devuelve un fragmento ajeno", async () => {
    await indexFolder(db, folder);
    const [hit] = search(db, "acuerdo");
    expect(hit.name).toBe("acuerdo-final.pdf");
    expect(hit.snippet).toBe("");
    const [byContent] = search(db, "ramirez");
    expect(byContent.snippet).toContain("Ramirez");
  });

  it("al abrir un índice antiguo actualiza los nombres sin perder el contenido", async () => {
    const path = join(folder, "viejo.db");
    const old = openDb(path);
    await indexFolder(old, folder);
    old.prepare("UPDATE fts SET name = 'acuerdo final' WHERE name LIKE 'acuerdo%'").run();
    old.pragma("user_version = 0");
    old.close();

    const reopened = openDb(path);
    const hits = search(reopened, "clientes vip").map((hit) => hit.name);
    expect(hits).toEqual(["acuerdo-final.pdf"]);
    expect(search(reopened, "ramirez").map((hit) => hit.name)).toEqual(["acuerdo-final.pdf"]);
    reopened.close();
  });
});
