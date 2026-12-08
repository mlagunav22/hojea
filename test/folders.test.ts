import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectFolders, indexFolder, openDb, search, type Db } from "../src/index.js";
import { isIgnoredDir } from "../src/index/scanner.js";
import { startUiServer, type UiServer } from "../src/ui/server.js";

const fixtures = join(import.meta.dirname, "fixtures");

describe("detectFolders", () => {
  let home: string;
  beforeAll(() => {
    home = mkdtempSync(join(tmpdir(), "hojea-home-"));
  });
  afterAll(() => rmSync(home, { recursive: true, force: true }));

  it("propone solo las carpetas habituales que existen", () => {
    mkdirSync(join(home, "Documents"));
    mkdirSync(join(home, "Downloads"));
    const found = detectFolders({ home, platform: "win32", env: {} });
    expect(found.map((folder) => folder.label)).toEqual(["Documentos", "Descargas"]);
  });

  it("si OneDrive contiene a Documentos, solo propone OneDrive", () => {
    const oneDrive = join(home, "OneDrive");
    mkdirSync(join(oneDrive, "Documents"), { recursive: true });
    const found = detectFolders({ home, platform: "win32", env: { OneDrive: oneDrive } });
    expect(found.map((folder) => folder.label).sort()).toEqual(["Descargas", "Documentos", "OneDrive"]);
    // Documents de OneDrive no es la de Documentos del usuario: aquí Documents sigue siendo la del home.
    expect(found.every((folder) => !folder.path.startsWith(join(oneDrive, "Documents")))).toBe(true);
  });

  it("no propone una carpeta anidada dentro de otra", () => {
    const nested = mkdtempSync(join(tmpdir(), "hojea-home2-"));
    try {
      mkdirSync(join(nested, "Documents", "Escritorio"), { recursive: true });
      const found = detectFolders({ home: nested, platform: "win32", env: { OneDrive: join(nested, "Documents") } });
      expect(found).toHaveLength(1);
    } finally {
      rmSync(nested, { recursive: true, force: true });
    }
  });

  it("en Linux respeta las carpetas XDG", () => {
    const linux = mkdtempSync(join(tmpdir(), "hojea-linux-"));
    try {
      mkdirSync(join(linux, ".config"));
      mkdirSync(join(linux, "Documentos"));
      writeFileSync(join(linux, ".config", "user-dirs.dirs"), 'XDG_DOCUMENTS_DIR="$HOME/Documentos"\n');
      const found = detectFolders({ home: linux, platform: "linux", env: {} });
      expect(found.map((folder) => folder.path.endsWith("Documentos"))).toEqual([true]);
    } finally {
      rmSync(linux, { recursive: true, force: true });
    }
  });

  it("nunca propone la carpeta personal entera", () => {
    expect(detectFolders({ home, platform: "win32", env: { OneDrive: home } }).some((folder) => folder.path === home)).toBe(false);
  });
});

describe("carpetas que no se indexan", () => {
  it("ignora AppData y Program Files sin distinguir mayúsculas", () => {
    for (const name of ["AppData", "appdata", "Program Files", "PROGRAMDATA", "node_modules", "site-packages"]) {
      expect(isIgnoredDir(name)).toBe(true);
    }
    expect(isIgnoredDir("Contratos")).toBe(false);
  });
});

describe("interfaz: indexar varias carpetas", () => {
  let one: string;
  let two: string;
  let db: Db;
  let server: UiServer;
  const headers = () => ({ "x-hojea-token": server.token, "content-type": "application/json" });
  const post = (body: unknown) =>
    fetch(new URL("/api/index", server.url), { method: "POST", headers: headers(), body: JSON.stringify(body) });

  beforeAll(async () => {
    one = mkdtempSync(join(tmpdir(), "hojea-uno-"));
    two = mkdtempSync(join(tmpdir(), "hojea-dos-"));
    copyFileSync(join(fixtures, "informe.docx"), join(one, "informe.docx"));
    copyFileSync(join(fixtures, "notas.txt"), join(two, "notas.txt"));
    db = openDb(":memory:");
    server = await startUiServer({
      db,
      detect: () => [
        { path: one, label: "Documentos" },
        { path: two, label: "Descargas" },
      ],
    });
  });
  afterAll(async () => {
    await server.close();
    db.close();
    rmSync(one, { recursive: true, force: true });
    rmSync(two, { recursive: true, force: true });
  });

  it("lista las carpetas detectadas y marca las ya indexadas", async () => {
    const before = await (await fetch(new URL("/api/folders", server.url), { headers: headers() })).json();
    expect(before.folders.map((folder: { indexed: boolean }) => folder.indexed)).toEqual([false, false]);
    await indexFolder(db, one);
    const after = await (await fetch(new URL("/api/folders", server.url), { headers: headers() })).json();
    expect(after.folders.map((folder: { indexed: boolean }) => folder.indexed)).toEqual([true, false]);
  });

  it("exige token para ver las carpetas", async () => {
    expect((await fetch(new URL("/api/folders", server.url))).status).toBe(401);
  });

  it("indexa varias carpetas de una vez y suma los resultados", async () => {
    const response = await post({ folders: [one, two] });
    const report = await response.json();
    expect(response.status).toBe(200);
    expect(report.reports).toHaveLength(2);
    expect(report.scanned).toBe(report.reports[0].scanned + report.reports[1].scanned);
    expect(search(db, "perez").map((hit) => hit.name)).toEqual(["informe.docx"]);
  });

  it("rechaza una lista vacía, con elementos no válidos o con una carpeta que no existe", async () => {
    expect((await post({ folders: [] })).status).toBe(400);
    expect((await post({ folders: [3] })).status).toBe(400);
    expect((await post({ folders: [one, join(one, "no-existe")] })).status).toBe(400);
  });

  it("sigue admitiendo una sola carpeta con la forma antigua", async () => {
    expect((await post({ folder: one })).status).toBe(200);
  });

  it("no muestra progreso cuando no se está indexando", async () => {
    const info = await (await fetch(new URL("/api/stats", server.url), { headers: headers() })).json();
    expect(info.progress).toBeNull();
  });
});
