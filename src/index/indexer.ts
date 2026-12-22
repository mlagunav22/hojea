import { stat } from "node:fs/promises";
import { basename, extname, resolve, sep } from "node:path";
import { DEFAULT_MAX_CHARS, extractDocument } from "../extractors/index.js";
import type { Db } from "./db.js";
import { searchableName } from "./names.js";
import { DEFAULT_MAX_FILE_SIZE, ignoredDirsFor, isReadable, scan, skipName, type ScanOptions } from "./scanner.js";

export interface IndexReport {
  root: string;
  scanned: number;
  added: number;
  updated: number;
  unchanged: number;
  removed: number;
  failed: number;
  /** true si se canceló antes de terminar: lo indexado hasta ese momento se conserva y no se borra nada. */
  cancelled?: boolean;
}

export interface IndexOptions extends Partial<ScanOptions> {
  maxChars?: number;
  /** Lee con OCR los PDF escaneados (más lento). */
  ocr?: boolean;
  onFile?: (path: string, status: "added" | "updated" | "unchanged" | "failed") => void;
  /** Se llama al empezar con cada archivo, antes de leerlo (útil para enseñar cuál se está procesando). */
  onStart?: (path: string) => void;
  /** Para cancelar: se mira entre archivo y archivo, así que cada archivo queda guardado entero o no se toca. */
  signal?: AbortSignal;
}

export async function indexFolder(
  db: Db,
  folder: string,
  options: IndexOptions = {},
): Promise<IndexReport> {
  const root = resolve(folder);
  const report: IndexReport = {
    root,
    scanned: 0,
    added: 0,
    updated: 0,
    unchanged: 0,
    removed: 0,
    failed: 0,
  };
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
  const seen = new Set<string>();

  const lookup = db.prepare("SELECT id, size, mtime_ms, needs_ocr FROM files WHERE path = ?");
  const insertFile = db.prepare(
    `INSERT INTO files (path, root, name, ext, size, mtime_ms, indexed_at, error, needs_ocr)
     VALUES (@path, @root, @name, @ext, @size, @mtimeMs, @indexedAt, @error, @needsOcr)`,
  );
  const updateFile = db.prepare(
    `UPDATE files SET root = @root, name = @name, ext = @ext, size = @size,
       mtime_ms = @mtimeMs, indexed_at = @indexedAt, error = @error, needs_ocr = @needsOcr WHERE id = @id`,
  );
  const deleteFts = db.prepare("DELETE FROM fts WHERE rowid = ?");
  const insertFts = db.prepare("INSERT INTO fts (rowid, name, body) VALUES (?, ?, ?)");

  const save = db.transaction(
    (file: { path: string; size: number; mtimeMs: number }, existingId: number | null, body: string, error: string | null, needsOcr: boolean) => {
      const row = {
        path: file.path,
        root,
        name: basename(file.path),
        ext: extname(file.path).toLowerCase(),
        size: file.size,
        mtimeMs: file.mtimeMs,
        indexedAt: Date.now(),
        error,
        needsOcr: needsOcr ? 1 : 0,
      };
      let id: number;
      if (existingId === null) {
        id = Number(insertFile.run(row).lastInsertRowid);
      } else {
        id = existingId;
        updateFile.run({ ...row, id });
        deleteFts.run(id);
      }
      insertFts.run(id, searchableName(root, file.path), body);
    },
  );

  for await (const file of scan(root, { ...options, ignoredDirs: options.ignoredDirs ?? ignoredDirsFor(db) })) {
    if (options.signal?.aborted) {
      report.cancelled = true;
      break;
    }
    options.onStart?.(file.path);
    report.scanned++;
    seen.add(file.path);
    const existing = lookup.get(file.path) as
      | { id: number; size: number; mtime_ms: number; needs_ocr: number }
      | undefined;
    if (
      existing &&
      existing.size === file.size &&
      existing.mtime_ms === file.mtimeMs &&
      !(options.ocr && existing.needs_ocr)
    ) {
      report.unchanged++;
      options.onFile?.(file.path, "unchanged");
      continue;
    }
    let body = "";
    let error: string | null = null;
    let needsOcr = false;
    if (file.readable) {
      try {
        const extracted = await extractDocument(file.path, { maxChars, ocr: options.ocr });
        body = extracted?.text ?? "";
        needsOcr = extracted?.needsOcr ?? false;
      } catch (cause) {
        error = cause instanceof Error ? cause.message : String(cause);
      }
    }
    save(file, existing?.id ?? null, body, error, needsOcr);
    if (error) {
      report.failed++;
      options.onFile?.(file.path, "failed");
    } else if (existing) {
      report.updated++;
      options.onFile?.(file.path, "updated");
    } else {
      report.added++;
      options.onFile?.(file.path, "added");
    }
  }

  // Cancelado: no se recorrió toda la carpeta, así que no se puede saber qué archivos ya no existen.
  if (report.cancelled) return report;

  const stored = db.prepare("SELECT id, path FROM files WHERE root = ?").all(root) as {
    id: number;
    path: string;
  }[];
  const dropFile = db.prepare("DELETE FROM files WHERE id = ?");
  const drop = db.transaction((id: number) => {
    deleteFts.run(id);
    dropFile.run(id);
  });
  for (const row of stored) {
    if (!seen.has(row.path)) {
      drop(row.id);
      report.removed++;
    }
  }

  return report;
}

export function forgetFolder(db: Db, folder: string): number {
  const root = resolve(folder);
  const ids = db.prepare("SELECT id FROM files WHERE root = ?").all(root) as { id: number }[];
  const deleteFts = db.prepare("DELETE FROM fts WHERE rowid = ?");
  const remove = db.transaction(() => {
    for (const { id } of ids) deleteFts.run(id);
    db.prepare("DELETE FROM files WHERE root = ?").run(root);
  });
  remove();
  return ids.length;
}

export type FileStatus = "added" | "updated" | "unchanged" | "failed" | "removed" | "skipped";

function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** Quita del índice un archivo o todo lo que cuelga de una carpeta. Devuelve cuántos archivos quitó. */
export function removePath(db: Db, path: string): number {
  const target = resolve(path);
  const rows = db
    .prepare("SELECT id FROM files WHERE path = @target OR path LIKE @prefix ESCAPE '\\'")
    .all({ target, prefix: `${escapeLike(target + sep)}%` }) as { id: number }[];
  const deleteFts = db.prepare("DELETE FROM fts WHERE rowid = ?");
  const deleteFile = db.prepare("DELETE FROM files WHERE id = ?");
  db.transaction(() => {
    for (const { id } of rows) {
      deleteFts.run(id);
      deleteFile.run(id);
    }
  })();
  return rows.length;
}

/**
 * Actualiza un solo archivo del índice (nuevo, cambiado o borrado) sin recorrer
 * la carpeta entera. `root` es la carpeta indexada a la que pertenece.
 */
export async function indexFile(
  db: Db,
  root: string,
  filePath: string,
  options: Pick<IndexOptions, "maxChars" | "maxFileSize" | "ocr"> = {},
): Promise<FileStatus> {
  const path = resolve(filePath);
  const info = await stat(path).catch(() => null);
  const name = basename(path);
  if (info?.isFile() !== true || skipName(name)) return removePath(db, path) > 0 ? "removed" : "skipped";
  const readable = isReadable(name, info.size, options.maxFileSize ?? DEFAULT_MAX_FILE_SIZE);

  const mtimeMs = Math.floor(info.mtimeMs);
  const existing = db.prepare("SELECT id, size, mtime_ms, needs_ocr FROM files WHERE path = ?").get(path) as
    | { id: number; size: number; mtime_ms: number; needs_ocr: number }
    | undefined;
  if (
    existing &&
    existing.size === info.size &&
    existing.mtime_ms === mtimeMs &&
    !(options.ocr && existing.needs_ocr)
  ) {
    return "unchanged";
  }

  let body = "";
  let error: string | null = null;
  let needsOcr = false;
  if (readable) {
    try {
      const extracted = await extractDocument(path, { maxChars: options.maxChars ?? DEFAULT_MAX_CHARS, ocr: options.ocr });
      body = extracted?.text ?? "";
      needsOcr = extracted?.needsOcr ?? false;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
  }
  const row = {
    path,
    root: resolve(root),
    name,
    ext: extname(path).toLowerCase(),
    size: info.size,
    mtimeMs,
    indexedAt: Date.now(),
    error,
    needsOcr: needsOcr ? 1 : 0,
  };
  db.transaction(() => {
    let id: number;
    if (existing) {
      id = existing.id;
      db.prepare(
        `UPDATE files SET root = @root, name = @name, ext = @ext, size = @size,
           mtime_ms = @mtimeMs, indexed_at = @indexedAt, error = @error, needs_ocr = @needsOcr WHERE id = @id`,
      ).run({ ...row, id });
      db.prepare("DELETE FROM fts WHERE rowid = ?").run(id);
    } else {
      id = Number(
        db
          .prepare(
            `INSERT INTO files (path, root, name, ext, size, mtime_ms, indexed_at, error, needs_ocr)
             VALUES (@path, @root, @name, @ext, @size, @mtimeMs, @indexedAt, @error, @needsOcr)`,
          )
          .run(row).lastInsertRowid,
      );
    }
    db.prepare("INSERT INTO fts (rowid, name, body) VALUES (?, ?, ?)").run(id, searchableName(resolve(root), path), body);
  })();
  if (error) return "failed";
  return existing ? "updated" : "added";
}
