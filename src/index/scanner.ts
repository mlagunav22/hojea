import { opendir, stat } from "node:fs/promises";
import { join } from "node:path";
import { isSupported } from "../extractors/index.js";

export interface FoundFile {
  path: string;
  size: number;
  mtimeMs: number;
}

export interface ScanOptions {
  maxFileSize: number;
  ignoredDirs: Set<string>;
}

export const DEFAULT_IGNORED_DIRS = new Set([
  "node_modules",
  "$RECYCLE.BIN",
  "System Volume Information",
  "__pycache__",
]);

export const DEFAULT_MAX_FILE_SIZE = 100 * 1024 * 1024;

function skipName(name: string): boolean {
  return name.startsWith(".") || name.startsWith("~$");
}

export async function* scan(
  root: string,
  options: Partial<ScanOptions> = {},
): AsyncGenerator<FoundFile> {
  const maxFileSize = options.maxFileSize ?? DEFAULT_MAX_FILE_SIZE;
  const ignored = options.ignoredDirs ?? DEFAULT_IGNORED_DIRS;

  async function* walk(dir: string): AsyncGenerator<FoundFile> {
    let handle;
    try {
      handle = await opendir(dir);
    } catch {
      return;
    }
    for await (const entry of handle) {
      if (skipName(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!ignored.has(entry.name)) yield* walk(full);
      } else if (entry.isFile() && isSupported(entry.name)) {
        try {
          const info = await stat(full);
          if (info.size <= maxFileSize) {
            yield { path: full, size: info.size, mtimeMs: Math.floor(info.mtimeMs) };
          }
        } catch {
          continue;
        }
      }
    }
  }

  yield* walk(root);
}
