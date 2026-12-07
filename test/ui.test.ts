import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { indexFolder, openDb, MARK_END, MARK_START, type Db } from "../src/index.js";
import { startUiServer, type UiServer } from "../src/ui/server.js";

const fixtures = join(import.meta.dirname, "fixtures");

let folder: string;
let db: Db;
let server: UiServer;

const authed = () => ({ "x-peek-token": server.token });
const get = (path: string, headers: Record<string, string> = authed()) =>
  fetch(new URL(path, server.url), { headers });

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "peek-ui-"));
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
    expect(html).not.toContain("__PEEK_TOKEN__");
    expect(response.headers.get("content-security-policy")).toContain("default-src 'none'");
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
    expect((await get("/api/stats", { "x-peek-token": "otro" })).status).toBe(401);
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
