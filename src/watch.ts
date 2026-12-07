import { watch, type FSWatcher } from "node:fs";
import { stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { isSupported } from "./extractors/index.js";
import type { Db } from "./index/db.js";
import { indexFile, removePath, type FileStatus } from "./index/indexer.js";
import { DEFAULT_IGNORED_DIRS, scan } from "./index/scanner.js";

export interface WatchEvent {
  root: string;
  path: string;
  status: FileStatus;
}

export interface WatcherOptions {
  /** Espera tras el último cambio antes de reindexar (por defecto 800 ms). */
  debounceMs?: number;
  /** Lee con OCR los PDF escaneados que aparezcan o cambien. */
  ocr?: boolean;
  onChange?: (event: WatchEvent) => void;
  onError?: (error: Error, root: string) => void;
}

export interface Watcher {
  /** Empieza a vigilar una carpeta. Devuelve false si ya se vigilaba o no se pudo. */
  add: (root: string) => boolean;
  remove: (root: string) => void;
  roots: () => string[];
  /** Espera a que se procesen los cambios pendientes (útil en las pruebas). */
  idle: () => Promise<void>;
  close: () => Promise<void>;
}

/** Un cambio dentro de una carpeta oculta o ignorada no merece reindexado. */
function ignorable(root: string, path: string): boolean {
  const parts = relative(root, path).split(sep).filter(Boolean);
  return parts.some((part) => part.startsWith(".") || part.startsWith("~$") || DEFAULT_IGNORED_DIRS.has(part));
}

export function createWatcher(db: Db, options: WatcherOptions = {}): Watcher {
  const debounceMs = options.debounceMs ?? 800;
  const watchers = new Map<string, FSWatcher>();
  const pending = new Map<string, Set<string>>();
  const timers = new Map<string, NodeJS.Timeout>();
  let queue: Promise<void> = Promise.resolve();
  let closed = false;

  const emit = (root: string, path: string, status: FileStatus) => {
    if (status !== "unchanged" && status !== "skipped") options.onChange?.({ root, path, status });
  };

  async function processPath(root: string, path: string): Promise<void> {
    const info = await stat(path).catch(() => null);
    if (!info) {
      if (removePath(db, path) > 0) emit(root, path, "removed");
      return;
    }
    if (info.isDirectory()) {
      for await (const found of scan(path)) emit(root, found.path, await indexFile(db, root, found.path, { ocr: options.ocr }));
      return;
    }
    emit(root, path, await indexFile(db, root, path, { ocr: options.ocr }));
  }

  async function rescan(root: string): Promise<void> {
    for await (const found of scan(root)) emit(root, found.path, await indexFile(db, root, found.path, { ocr: options.ocr }));
    const stored = db.prepare("SELECT path FROM files WHERE root = ?").all(root) as { path: string }[];
    for (const row of stored) {
      if (!(await stat(row.path).catch(() => null))) {
        removePath(db, row.path);
        emit(root, row.path, "removed");
      }
    }
  }

  function flush(root: string): void {
    timers.delete(root);
    const paths = pending.get(root);
    pending.delete(root);
    if (!paths?.size) return;
    queue = queue.then(async () => {
      if (closed) return;
      try {
        if (paths.has("")) await rescan(root);
        else for (const path of paths) await processPath(root, path);
      } catch (error) {
        options.onError?.(error instanceof Error ? error : new Error(String(error)), root);
      }
    });
  }

  function schedule(root: string, path: string): void {
    if (closed) return;
    const set = pending.get(root) ?? new Set<string>();
    set.add(path);
    pending.set(root, set);
    clearTimeout(timers.get(root));
    timers.set(root, setTimeout(() => flush(root), debounceMs));
  }

  return {
    add(folder) {
      const root = resolve(folder);
      if (closed || watchers.has(root)) return false;
      try {
        const handle = watch(root, { recursive: true }, (_event, filename) => {
          if (!filename) return schedule(root, "");
          const full = isAbsolute(filename.toString()) ? filename.toString() : join(root, filename.toString());
          if (ignorable(root, full)) return;
          // Archivos sueltos: solo los formatos que Peek sabe leer. Sin extensión puede ser una carpeta.
          if (/\.[^\\/.]+$/.test(full) && !isSupported(full)) return;
          schedule(root, full);
        });
        handle.on("error", (error) => {
          options.onError?.(error, root);
          watchers.delete(root);
        });
        watchers.set(root, handle);
        return true;
      } catch (error) {
        options.onError?.(error instanceof Error ? error : new Error(String(error)), root);
        return false;
      }
    },
    remove(folder) {
      const root = resolve(folder);
      watchers.get(root)?.close();
      watchers.delete(root);
      clearTimeout(timers.get(root));
      timers.delete(root);
      pending.delete(root);
    },
    roots: () => [...watchers.keys()],
    async idle() {
      // Fuerza el reindexado de lo que esté esperando y espera a que termine.
      for (const root of [...timers.keys()]) {
        clearTimeout(timers.get(root));
        flush(root);
      }
      await queue;
    },
    async close() {
      closed = true;
      for (const handle of watchers.values()) handle.close();
      watchers.clear();
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      pending.clear();
      await queue;
    },
  };
}
