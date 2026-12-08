import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { indexFolder, openDb, MARK_END, MARK_START, type Db } from "../src/index.js";
import { launchFor, type OpenMode } from "../src/ui/open.js";
import { startUiServer, type UiServer } from "../src/ui/server.js";

const fixtures = join(import.meta.dirname, "fixtures");

let folder: string;
let db: Db;
let server: UiServer;

const authed = () => ({ "x-hojea-token": server.token });
const get = (path: string, headers: Record<string, string> = authed()) =>
  fetch(new URL(path, server.url), { headers });

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "hojea-ui-"));
  for (const name of ["informe.docx", "datos.xlsx", "contrato.pdf", "notas.txt"]) {
    copyFileSync(join(fixtures, name), join(folder, name));
  }
  db = openDb(":memory:");
  await indexFolder(db, folder);
  server = await startUiServer({ db });
});

afterAll(async () => {
  await server.close();
  db.close();
  rmSync(folder, { recursive: true, force: true });
});

describe("interfaz: archivos estáticos", () => {
  it("sirve la página con el token de sesión y una política CSP estricta", async () => {
    const response = await fetch(server.url);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain(server.token);
    expect(html).not.toContain("__HOJEA_TOKEN__");
    expect(response.headers.get("content-security-policy")).toContain("default-src 'none'");
  });

  it("la página tiene los tres paneles del explorador", async () => {
    const html = await (await fetch(server.url)).text();
    for (const id of ["tree", "rows", "preview", "filters-btn", "open-settings", "q"]) {
      expect(html).toContain(`id="${id}"`);
    }
  });

  it("sirve el script del tema y la página lo carga antes de pintar", async () => {
    const script = await fetch(new URL("/theme.js", server.url));
    expect(script.status).toBe(200);
    expect(script.headers.get("content-type")).toContain("text/javascript");
    expect(await (await fetch(server.url)).text()).toContain('<script src="theme.js"></script>');
  });

  it("la página tiene el panel de ajustes", async () => {
    const html = await (await fetch(server.url)).text();
    for (const id of ["settings-dialog", "s-theme", "s-density", "s-limit", "s-typos", "s-ocr", "s-dev", "s-roots", "s-clear", "s-about"]) {
      expect(html).toContain(`id="${id}"`);
    }
  });

  it("solo sirve los archivos de la lista permitida", async () => {
    expect((await fetch(new URL("/app.js", server.url))).status).toBe(200);
    expect((await fetch(new URL("/package.json", server.url))).status).toBe(404);
    expect((await fetch(new URL("/..%2fpackage.json", server.url))).status).toBe(404);
  });
});

describe("interfaz: seguridad", () => {
  it("rechaza la API sin token o con un token distinto", async () => {
    expect((await get("/api/stats", {})).status).toBe(401);
    expect((await get("/api/stats", { "x-hojea-token": "otro" })).status).toBe(401);
  });

  it("rechaza peticiones con un Host ajeno (DNS rebinding)", async () => {
    const status = await new Promise<number>((resolve, reject) => {
      const req = request(
        { host: "127.0.0.1", port: server.port, path: "/api/stats", headers: { host: "evil.example", ...authed() } },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on("error", reject);
      req.end();
    });
    expect(status).toBe(403);
  });

  it("no añade cabeceras CORS", async () => {
    const response = await get("/api/stats");
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("interfaz: API", () => {
  it("busca por contenido y devuelve fragmentos marcados", async () => {
    const data = (await (await get("/api/search?q=pepito")).json()) as {
      hits: { name: string; snippet: string }[];
      tookMs: number;
    };
    expect(data.hits.length).toBeGreaterThanOrEqual(2);
    expect(data.hits.every((hit) => hit.snippet.includes(MARK_START) && hit.snippet.includes(MARK_END))).toBe(true);
    expect(typeof data.tookMs).toBe("number");
  });

  it("filtra por extensión e ignora extensiones no soportadas", async () => {
    const pdf = (await (await get("/api/search?q=ramirez&ext=pdf,exe")).json()) as { hits: { name: string }[] };
    expect(pdf.hits.map((hit) => hit.name)).toEqual(["contrato.pdf"]);
    const word = (await (await get("/api/search?q=ramirez&ext=docx")).json()) as { hits: unknown[] };
    expect(word.hits).toHaveLength(0);
    const onlyUnsupported = (await (await get("/api/search?q=ramirez&ext=exe")).json()) as { hits: unknown[] };
    expect(onlyUnsupported.hits).toHaveLength(1);
  });

  it("respeta el límite pedido y lo acota", async () => {
    const one = (await (await get("/api/search?q=pepito&limit=1")).json()) as { hits: unknown[] };
    expect(one.hits).toHaveLength(1);
    const zero = (await (await get("/api/search?q=pepito&limit=0")).json()) as { hits: unknown[] };
    expect(zero.hits).toHaveLength(1);
    const junk = (await (await get("/api/search?q=pepito&limit=abc")).json()) as { hits: unknown[] };
    expect(junk.hits.length).toBeGreaterThanOrEqual(2);
  });

  it("corrige erratas y lo indica; con exact=1 no corrige", async () => {
    const fixed = (await (await get("/api/search?q=pepit0")).json()) as {
      hits: { name: string }[];
      corrections: { from: string; to: string[] }[];
    };
    expect(fixed.hits.length).toBeGreaterThan(0);
    expect(fixed.corrections).toEqual([{ from: "pepit0", to: ["pepito"] }]);
    const exact = (await (await get("/api/search?q=pepit0&exact=1")).json()) as { hits: unknown[]; corrections: unknown[] };
    expect(exact.hits).toEqual([]);
    expect(exact.corrections).toEqual([]);
  });

  it("devuelve una lista vacía si la búsqueda está vacía", async () => {
    const data = (await (await get("/api/search?q=")).json()) as { hits: unknown[] };
    expect(data.hits).toEqual([]);
  });

  it("devuelve las estadísticas del índice", async () => {
    const data = (await (await get("/api/stats")).json()) as { files: number; indexing: boolean; roots: unknown[] };
    expect(data.files).toBe(4);
    expect(data.indexing).toBe(false);
    expect(data.roots).toHaveLength(1);
  });

  it("indexa una carpeta y rechaza peticiones mal formadas", async () => {
    const post = (body: string, type = "application/json") =>
      fetch(new URL("/api/index", server.url), { method: "POST", headers: { ...authed(), "content-type": type }, body });
    expect((await post(JSON.stringify({ folder }))).status).toBe(200);
    expect((await post(JSON.stringify({ folder: join(folder, "no-existe") }))).status).toBe(400);
    expect((await post("{no es json")).status).toBe(400);
    expect((await post(JSON.stringify({}))).status).toBe(400);
    expect((await post(JSON.stringify({ folder }), "text/plain")).status).toBe(415);
  });
});

describe("abrir archivos desde la interfaz", () => {
  const calls: { path: string; mode: OpenMode }[] = [];
  let opening: UiServer;
  let failing = false;

  beforeAll(async () => {
    opening = await startUiServer({
      db,
      opener: async (path, mode) => {
        if (failing) throw new Error("sin programa");
        calls.push({ path, mode });
      },
    });
  });

  afterAll(async () => {
    await opening.close();
  });

  const post = (body: unknown, type = "application/json") =>
    fetch(new URL("/api/open", opening.url), {
      method: "POST",
      headers: { "x-hojea-token": opening.token, "content-type": type },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  const indexed = () => join(folder, "notas.txt");

  it("abre un archivo del índice y lo muestra en su carpeta", async () => {
    expect((await post({ path: indexed(), mode: "file" })).status).toBe(200);
    expect((await post({ path: indexed(), mode: "folder" })).status).toBe(200);
    expect(calls).toEqual([
      { path: indexed(), mode: "file" },
      { path: indexed(), mode: "folder" },
    ]);
  });

  it("nunca abre una ruta que no esté en el índice", async () => {
    const before = calls.length;
    expect((await post({ path: "/etc/passwd", mode: "file" })).status).toBe(404);
    expect((await post({ path: join(folder, "..", "notas.txt"), mode: "file" })).status).toBe(404);
    expect(calls).toHaveLength(before);
  });

  it("rechaza peticiones mal formadas", async () => {
    expect((await post({ path: indexed(), mode: "ejecutar" })).status).toBe(400);
    expect((await post({ path: 7, mode: "file" })).status).toBe(400);
    expect((await post("[1,2]")).status).toBe(400);
    expect((await post("{roto")).status).toBe(400);
    expect((await post({ path: indexed(), mode: "file" }, "text/plain")).status).toBe(415);
    const noToken = await fetch(new URL("/api/open", opening.url), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: indexed(), mode: "file" }),
    });
    expect(noToken.status).toBe(401);
  });

  it("avisa si el archivo ya no existe o si el sistema no puede abrirlo", async () => {
    failing = true;
    expect((await post({ path: indexed(), mode: "file" })).status).toBe(500);
    failing = false;
    const gone = join(folder, "datos.xlsx");
    rmSync(gone);
    expect((await post({ path: gone, mode: "file" })).status).toBe(410);
  });
});

describe("comandos del sistema para abrir", () => {
  it("usa el Explorador en Windows", () => {
    expect(launchFor("C:\\Docs\\a b.docx", "file", "win32")).toEqual({ command: "explorer.exe", args: ["C:\\Docs\\a b.docx"] });
    expect(launchFor("C:\\Docs\\a b.docx", "folder", "win32")).toEqual({
      command: "explorer.exe",
      args: ['/select,"C:\\Docs\\a b.docx"'],
      verbatim: true,
    });
  });

  it("usa open en macOS y xdg-open en Linux, sin shell", () => {
    expect(launchFor("/x/a.pdf", "file", "darwin")).toEqual({ command: "open", args: ["/x/a.pdf"] });
    expect(launchFor("/x/a.pdf", "folder", "darwin")).toEqual({ command: "open", args: ["-R", "/x/a.pdf"] });
    expect(launchFor("/x/a.pdf", "file", "linux")).toEqual({ command: "xdg-open", args: ["/x/a.pdf"] });
    expect(launchFor("/x/a.pdf", "folder", "linux")).toEqual({ command: "xdg-open", args: ["/x"] });
  });

  it("deja intactos los caracteres especiales de la ruta", () => {
    const risky = "/x/a; rm -rf ~ & $(whoami).pdf";
    expect(launchFor(risky, "file", "linux").args).toEqual([risky]);
  });
});

describe("ajustes: información y quitar carpetas", () => {
  let dir: string;
  let otherDb: Db;
  let other: UiServer;
  const forgotten: string[] = [];
  const post = (path: string, body: unknown) =>
    fetch(new URL(path, other.url), {
      method: "POST",
      headers: { ...{ "x-hojea-token": other.token }, "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "hojea-ajustes-"));
    copyFileSync(join(fixtures, "notas.txt"), join(dir, "notas.txt"));
    otherDb = openDb(":memory:");
    await indexFolder(otherDb, dir);
    other = await startUiServer({ db: otherDb, onForgotten: (root) => forgotten.push(root) });
  });

  afterAll(async () => {
    await other.close();
    otherDb.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("informa de la versión y de la base de datos", async () => {
    const response = await fetch(new URL("/api/about", other.url), { headers: { "x-hojea-token": other.token } });
    const about = (await response.json()) as { version: string; platform: string; dbPath: string | null; dbBytes: number };
    expect(response.status).toBe(200);
    expect(about.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(about.platform).toBe(process.platform);
    expect(about.dbPath).toBeNull(); // la base de pruebas está en memoria
    expect(about.dbBytes).toBe(0);
  });

  it("exige el token para ver la información y para quitar carpetas", async () => {
    expect((await fetch(new URL("/api/about", other.url))).status).toBe(401);
    const response = await fetch(new URL("/api/forget", other.url), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ all: true }),
    });
    expect(response.status).toBe(401);
  });

  it("no quita carpetas que no son raíces del índice", async () => {
    expect((await post("/api/forget", { folder: join(dir, "otra") })).status).toBe(404);
    expect((await post("/api/forget", { folder: 3 })).status).toBe(404);
    expect((otherDb.prepare("SELECT COUNT(*) AS n FROM files").get() as { n: number }).n).toBe(1);
    expect(forgotten).toEqual([]);
  });

  it("quita una carpeta del índice y avisa para dejar de vigilarla", async () => {
    const response = await post("/api/forget", { folder: dir });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ removed: 1, folders: 1 });
    expect((otherDb.prepare("SELECT COUNT(*) AS n FROM files").get() as { n: number }).n).toBe(0);
    expect(forgotten).toEqual([dir]);
  });

  it("vaciar con el índice ya vacío no falla", async () => {
    const response = await post("/api/forget", { all: true });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ removed: 0, folders: 0 });
  });

  it("guarda el ajuste de carpetas de programación y lo devuelve", async () => {
    const read = async () => (await (await fetch(new URL("/api/settings", other.url), { headers: { "x-hojea-token": other.token } })).json()) as { includeDevDirs: boolean };
    expect(await read()).toEqual({ includeDevDirs: false });
    expect((await post("/api/settings", { includeDevDirs: true })).status).toBe(200);
    expect(await read()).toEqual({ includeDevDirs: true });
    expect((await post("/api/settings", { includeDevDirs: "sí" })).status).toBe(400);
    expect((await post("/api/settings", {})).status).toBe(400);
    expect(await read()).toEqual({ includeDevDirs: true });
    await post("/api/settings", { includeDevDirs: false });
  });

  it("vacía todo el índice de una vez", async () => {
    await indexFolder(otherDb, dir);
    const response = await post("/api/forget", { all: true });
    expect(await response.json()).toEqual({ removed: 1, folders: 1 });
    expect((otherDb.prepare("SELECT COUNT(*) AS n FROM fts").get() as { n: number }).n).toBe(0);
  });
});
