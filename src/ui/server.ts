import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { SUPPORTED_EXTENSIONS } from "../extractors/index.js";
import { setSetting, type Db } from "../index/db.js";
import { detectFolders, type DetectedFolder } from "../index/folders.js";
import { INCLUDE_DEV_DIRS_KEY, includeDevDirs } from "../index/scanner.js";
import { forgetFolder, indexFolder, type IndexReport } from "../index/indexer.js";
import { BROWSE_SORTS, browseFolder, listRoots, type BrowseSort } from "../index/browse.js";
import { previewDocument } from "../index/preview.js";
import {
  addSaved,
  clearHistory,
  deleteSaved,
  historyEnabled,
  listHistory,
  listSaved,
  recordHistory,
  renameSaved,
  setHistoryEnabled,
} from "../index/saved.js";
import { queryNotice, search, smartSearch, stats } from "../index/search.js";
import { OPEN_MODES, systemOpen, type OpenMode } from "./open.js";

export interface UiServerOptions {
  db: Db;
  /** 0 = el sistema elige un puerto libre. */
  port?: number;
  /** Carpeta con index.html, app.css y app.js. */
  assetsDir?: string;
  /** Abre un archivo o lo muestra en su carpeta. Se puede sustituir en las pruebas. */
  opener?: (path: string, mode: OpenMode) => Promise<void>;
  /** Si está activado, indexar carpetas desde la página lee también los PDF escaneados con OCR. */
  ocr?: boolean;
  /** Carpetas que se están vigilando, para mostrarlas en las estadísticas. */
  watching?: () => string[];
  /** Se llama tras indexar una carpeta desde la página (para empezar a vigilarla). */
  onIndexed?: (root: string) => void;
  /** Carpetas habituales que se proponen indexar. Se puede sustituir en las pruebas. */
  detect?: () => DetectedFolder[];
  /** Se llama tras quitar una carpeta del índice desde la página (para dejar de vigilarla). */
  onForgotten?: (root: string) => void;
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
const MAX_FOLDERS = 20;

interface Progress {
  folder: string;
  index: number;
  count: number;
  scanned: number;
  added: number;
  updated: number;
  failed: number;
  /** Archivo que se está procesando ahora mismo. */
  current: string;
  cancelling: boolean;
}

const STATIC_FILES: Record<string, { file: string; type: string }> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/theme.js": { file: "theme.js", type: "text/javascript; charset=utf-8" },
  "/app.css": { file: "app.css", type: "text/css; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
};

export function defaultAssetsDir(): string {
  return fileURLToPath(new URL("../../ui/", import.meta.url));
}

/** Versión de Hojea, leída de su package.json (sube dos niveles desde src/ui o dist/ui). */
function appVersion(): string {
  try {
    const manifest = JSON.parse(readFileSync(fileURLToPath(new URL("../../package.json", import.meta.url)), "utf8")) as { version?: unknown };
    return typeof manifest.version === "string" ? manifest.version : "desconocida";
  } catch {
    return "desconocida";
  }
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

async function readJson(req: IncomingMessage, res: ServerResponse): Promise<Record<string, unknown> | null> {
  if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) {
    sendJson(res, 415, { error: "Se esperaba JSON" });
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(await readBody(req));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof Error && error.message === "body-too-large") throw error;
  }
  sendJson(res, 400, { error: "JSON no válido" });
  return null;
}

function sameToken(given: string | undefined, expected: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function startUiServer(options: UiServerOptions): Promise<UiServer> {
  const { db } = options;
  const opener = options.opener ?? systemOpen;
  const assetsDir = resolve(options.assetsDir ?? defaultAssetsDir());
  const token = randomBytes(24).toString("hex");
  let indexing = false;
  let progress: Progress | null = null;
  let abort: AbortController | null = null;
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
      if (asset.file === "index.html") content = content.replace("__HOJEA_TOKEN__", token);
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
    if (!sameToken(req.headers["x-hojea-token"] as string | undefined, token)) {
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
      const number = (name: string): number | undefined => {
        const raw = url.searchParams.get(name);
        const value = raw === null || raw === "" ? NaN : Number(raw);
        return Number.isFinite(value) && value >= 0 ? value : undefined;
      };
      const searchOptions = {
        limit,
        ext: ext.length ? ext : undefined,
        folder: url.searchParams.get("folder") || undefined,
        modifiedAfter: number("after"),
        modifiedBefore: number("before"),
        minSize: number("minSize"),
        maxSize: number("maxSize"),
      };
      const { hits, corrections, notice } =
        url.searchParams.get("exact") === "1"
          ? { hits: search(db, q, searchOptions), corrections: [], notice: queryNotice(q) ?? undefined }
          : smartSearch(db, q, searchOptions);
      sendJson(res, 200, { hits, corrections, notice, tookMs: Math.round(performance.now() - started) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/roots") {
      sendJson(res, 200, listRoots(db));
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/browse") {
      const folder = url.searchParams.get("folder");
      const sort = url.searchParams.get("sort") ?? "name";
      if (!folder || !BROWSE_SORTS.includes(sort as BrowseSort)) {
        sendJson(res, 400, { error: "Petición no válida" });
        return;
      }
      const result = browseFolder(db, folder, { sort: sort as BrowseSort, descending: url.searchParams.get("dir") === "desc" });
      if (!result) {
        sendJson(res, 404, { error: "Esa carpeta no tiene nada indexado" });
        return;
      }
      sendJson(res, 200, result);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/preview") {
      const path = url.searchParams.get("path");
      // Solo se muestra lo que ya está en el índice: nunca una ruta cualquiera.
      const preview = path ? previewDocument(db, path, url.searchParams.get("q") ?? "") : null;
      if (!preview) {
        sendJson(res, 404, { error: "Ese archivo no está en el índice" });
        return;
      }
      sendJson(res, 200, preview);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/stats") {
      sendJson(res, 200, { ...stats(db), indexing, progress, watching: options.watching?.() ?? [], ocr: options.ocr ?? false, extensions: SUPPORTED_EXTENSIONS });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/folders") {
      const roots = (db.prepare("SELECT DISTINCT root FROM files").all() as { root: string }[]).map((row) => row.root);
      const folders = (options.detect ?? detectFolders)().map((folder) => ({
        ...folder,
        indexed: roots.some((root) => folder.path === root || folder.path.startsWith(root + sep)),
      }));
      sendJson(res, 200, { folders });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/index") {
      const body = await readJson(req, res);
      if (!body) return;
      const requested = Array.isArray(body.folders) ? body.folders : [body.folder];
      if (
        !requested.length ||
        requested.length > MAX_FOLDERS ||
        requested.some((folder) => typeof folder !== "string" || !folder.trim())
      ) {
        sendJson(res, 400, { error: "Indica la carpeta" });
        return;
      }
      const targets = [...new Set((requested as string[]).map((folder) => resolve(folder.trim())))];
      for (const target of targets) {
        if (!(await stat(target).catch(() => null))?.isDirectory()) {
          sendJson(res, 400, { error: targets.length > 1 ? `La carpeta ${target} no existe` : "Esa carpeta no existe" });
          return;
        }
      }
      if (indexing) {
        sendJson(res, 409, { error: "Ya se está indexando otra carpeta" });
        return;
      }
      indexing = true;
      const controller = new AbortController();
      abort = controller;
      const ocr = typeof body.ocr === "boolean" ? body.ocr : (options.ocr ?? false);
      try {
        const reports: IndexReport[] = [];
        for (const [index, target] of targets.entries()) {
          if (controller.signal.aborted) break;
          const current: Progress = {
            folder: target, index: index + 1, count: targets.length,
            scanned: 0, added: 0, updated: 0, failed: 0, current: "", cancelling: false,
          };
          progress = current;
          reports.push(
            await indexFolder(db, target, {
              ocr,
              signal: controller.signal,
              onStart: (path) => {
                current.current = path;
                current.cancelling = controller.signal.aborted;
              },
              onFile: (_path, status) => {
                current.scanned++;
                if (status === "added") current.added++;
                else if (status === "updated") current.updated++;
                else if (status === "failed") current.failed++;
              },
            }),
          );
          options.onIndexed?.(target);
        }
        const total = (key: Exclude<keyof IndexReport, "root" | "cancelled">) => reports.reduce((sum, report) => sum + report[key], 0);
        sendJson(res, 200, {
          ...reports[0],
          root: targets.length === 1 ? reports[0].root : targets.join(", "),
          scanned: total("scanned"),
          added: total("added"),
          updated: total("updated"),
          unchanged: total("unchanged"),
          removed: total("removed"),
          failed: total("failed"),
          cancelled: controller.signal.aborted,
          reports,
        });
      } finally {
        indexing = false;
        progress = null;
        abort = null;
      }
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/index/cancel") {
      if (!indexing || !abort) {
        sendJson(res, 409, { error: "No se está indexando nada" });
        return;
      }
      abort.abort();
      if (progress) progress.cancelling = true;
      sendJson(res, 200, { cancelling: true });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/about") {
      const dbPath = db.name;
      const onDisk = dbPath !== ":memory:" && dbPath !== "";
      const size = onDisk ? ((await stat(dbPath).catch(() => null))?.size ?? 0) : 0;
      sendJson(res, 200, {
        version: appVersion(),
        platform: process.platform,
        dbPath: onDisk ? dbPath : null,
        dbBytes: size,
        node: process.versions.node,
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/settings") {
      sendJson(res, 200, { includeDevDirs: includeDevDirs(db) });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/settings") {
      const body = await readJson(req, res);
      if (!body) return;
      if (typeof body.includeDevDirs !== "boolean") {
        sendJson(res, 400, { error: "Petición no válida" });
        return;
      }
      setSetting(db, INCLUDE_DEV_DIRS_KEY, body.includeDevDirs ? "1" : "0");
      sendJson(res, 200, { includeDevDirs: body.includeDevDirs });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/searches") {
      sendJson(res, 200, { saved: listSaved(db), history: listHistory(db), historyEnabled: historyEnabled(db) });
      return;
    }

    if (req.method === "POST" && url.pathname.startsWith("/api/searches/")) {
      const body = await readJson(req, res);
      if (!body) return;
      const action = url.pathname.slice("/api/searches/".length);
      const bad = (): void => sendJson(res, 400, { error: "Petición no válida" });
      if (action === "save") {
        const saved = addSaved(db, body.name, body.spec);
        if (saved) sendJson(res, 200, saved);
        else bad();
      } else if (action === "rename") {
        if (renameSaved(db, body.id, body.name)) sendJson(res, 200, { ok: true });
        else sendJson(res, 404, { error: "No existe esa búsqueda o el nombre no es válido" });
      } else if (action === "delete") {
        if (deleteSaved(db, body.id)) sendJson(res, 200, { ok: true });
        else sendJson(res, 404, { error: "No existe esa búsqueda" });
      } else if (action === "history") {
        sendJson(res, 200, { recorded: recordHistory(db, body.spec) });
      } else if (action === "history/clear") {
        sendJson(res, 200, { removed: clearHistory(db) });
      } else if (action === "history/enabled") {
        if (typeof body.enabled !== "boolean") {
          bad();
          return;
        }
        setHistoryEnabled(db, body.enabled);
        sendJson(res, 200, { historyEnabled: body.enabled });
      } else {
        sendJson(res, 404, { error: "No encontrado" });
      }
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/forget") {
      const body = await readJson(req, res);
      if (!body) return;
      if (indexing) {
        sendJson(res, 409, { error: "Espera a que termine de indexar" });
        return;
      }
      const roots = (db.prepare("SELECT DISTINCT root FROM files").all() as { root: string }[]).map((row) => row.root);
      // Solo se quitan carpetas que ya son raíces del índice (o todas, con all: true).
      const targets = body.all === true ? roots : typeof body.folder === "string" && roots.includes(body.folder) ? [body.folder] : [];
      if (!targets.length) {
        sendJson(res, body.all === true ? 200 : 404, body.all === true ? { removed: 0, folders: 0 } : { error: "Esa carpeta no está indexada" });
        return;
      }
      let removed = 0;
      for (const target of targets) {
        removed += forgetFolder(db, target);
        options.onForgotten?.(target);
      }
      if (body.all === true) {
        // Al vaciar todo se recupera también el espacio del archivo del índice.
        try {
          db.exec("VACUUM");
        } catch {
          // Si no se puede compactar, el índice ya está vacío igualmente.
        }
      }
      sendJson(res, 200, { removed, folders: targets.length });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/open") {
      const body = await readJson(req, res);
      if (!body) return;
      const { path, mode } = body;
      if (typeof path !== "string" || typeof mode !== "string" || !OPEN_MODES.includes(mode as OpenMode)) {
        sendJson(res, 400, { error: "Petición no válida" });
        return;
      }
      // Solo se abre lo que está en el índice: nunca una ruta cualquiera.
      const known = db.prepare("SELECT 1 FROM files WHERE path = ?").get(path);
      if (!known) {
        sendJson(res, 404, { error: "Ese archivo no está en el índice" });
        return;
      }
      if (!(await stat(path).catch(() => null))?.isFile()) {
        sendJson(res, 410, { error: "El archivo ya no existe en esa ruta" });
        return;
      }
      try {
        await opener(path, mode as OpenMode);
      } catch {
        sendJson(res, 500, { error: "No se pudo abrir el archivo con el sistema" });
        return;
      }
      sendJson(res, 200, { ok: true });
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
