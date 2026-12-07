import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SUPPORTED_EXTENSIONS } from "../extractors/index.js";
import type { Db } from "../index/db.js";
import { indexFolder } from "../index/indexer.js";
import { search, stats } from "../index/search.js";

export interface UiServerOptions {
  db: Db;
  /** 0 = el sistema elige un puerto libre. */
  port?: number;
  /** Carpeta con index.html, app.css y app.js. */
  assetsDir?: string;
}

export interface UiServer {
  url: string;
  token: string;
  port: number;
  close: () => Promise<void>;
}

const HOST = "127.0.0.1";
const MAX_BODY_BYTES = 16 * 1024;
const MAX_LIMIT = 100;

const STATIC_FILES: Record<string, { file: string; type: string }> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/app.css": { file: "app.css", type: "text/css; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
};

export function defaultAssetsDir(): string {
  return fileURLToPath(new URL("../../ui/", import.meta.url));
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(payload);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("body-too-large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sameToken(given: string | undefined, expected: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function startUiServer(options: UiServerOptions): Promise<UiServer> {
  const { db } = options;
  const assetsDir = resolve(options.assetsDir ?? defaultAssetsDir());
  const token = randomBytes(24).toString("hex");
  let indexing = false;
  let allowedHosts = new Set<string>();

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    // Protege contra DNS rebinding: solo se atiende si el Host es el nuestro.
    if (!req.headers.host || !allowedHosts.has(req.headers.host.toLowerCase())) {
      sendJson(res, 403, { error: "Host no permitido" });
      return;
    }
    const url = new URL(req.url ?? "/", `http://${req.headers.host}`);

    if (req.method === "GET" && url.pathname in STATIC_FILES) {
      const asset = STATIC_FILES[url.pathname];
      let content = await readFile(resolve(assetsDir, asset.file), "utf8");
      if (asset.file === "index.html") content = content.replace("__PEEK_TOKEN__", token);
      res.writeHead(200, {
        "content-type": asset.type,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy":
          "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      });
      res.end(content);
      return;
    }

    if (!url.pathname.startsWith("/api/")) {
      sendJson(res, 404, { error: "No encontrado" });
      return;
    }
    if (!sameToken(req.headers["x-peek-token"] as string | undefined, token)) {
      sendJson(res, 401, { error: "Falta el token de sesión" });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/search") {
      const q = url.searchParams.get("q") ?? "";
      const requested = Number(url.searchParams.get("limit") ?? 30);
      const limit = Number.isFinite(requested) ? Math.min(Math.max(Math.trunc(requested), 1), MAX_LIMIT) : 30;
      const ext = (url.searchParams.get("ext") ?? "")
        .split(",")
        .map((value) => value.trim().toLowerCase())
        .filter((value) => SUPPORTED_EXTENSIONS.includes(value.startsWith(".") ? value : `.${value}`));
      const started = performance.now();
      const hits = search(db, q, { limit, ext: ext.length ? ext : undefined });
      sendJson(res, 200, { hits, tookMs: Math.round(performance.now() - started) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/stats") {
      sendJson(res, 200, { ...stats(db), indexing, extensions: SUPPORTED_EXTENSIONS });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/index") {
      if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) {
        sendJson(res, 415, { error: "Se esperaba JSON" });
        return;
      }
      let folder: unknown;
      try {
        folder = (JSON.parse(await readBody(req)) as { folder?: unknown }).folder;
      } catch {
        sendJson(res, 400, { error: "JSON no válido" });
        return;
      }
      if (typeof folder !== "string" || !folder.trim()) {
        sendJson(res, 400, { error: "Indica la carpeta" });
        return;
      }
      const target = resolve(folder.trim());
      const info = await stat(target).catch(() => null);
      if (!info?.isDirectory()) {
        sendJson(res, 400, { error: "Esa carpeta no existe" });
        return;
      }
      if (indexing) {
        sendJson(res, 409, { error: "Ya se está indexando otra carpeta" });
        return;
      }
      indexing = true;
      try {
        sendJson(res, 200, await indexFolder(db, target));
      } finally {
        indexing = false;
      }
      return;
    }

    sendJson(res, 404, { error: "No encontrado" });
  };

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const tooLarge = error instanceof Error && error.message === "body-too-large";
      sendJson(res, tooLarge ? 413 : 500, { error: tooLarge ? "Petición demasiado grande" : "Error interno" });
    });
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(options.port ?? 0, HOST, resolveListen);
  });
  const { port } = server.address() as AddressInfo;
  allowedHosts = new Set([`${HOST}:${port}`, `localhost:${port}`]);

  return {
    url: `http://${HOST}:${port}/`,
    token,
    port,
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        server.closeAllConnections();
        server.close((error) => (error ? rejectClose(error) : resolveClose()));
      }),
  };
}
