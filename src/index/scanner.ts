import { opendir, stat } from "node:fs/promises";
import { join } from "node:path";
import { isSupported } from "../extractors/index.js";
import { getSetting, type Db } from "./db.js";

export interface FoundFile {
  path: string;
  size: number;
  mtimeMs: number;
  /** Hojea sabe leer su contenido. Si no, solo se indexa su nombre y su carpeta. */
  readable: boolean;
}

export interface ScanOptions {
  maxFileSize: number;
  ignoredDirs: Set<string>;
}

// En minúsculas: en Windows los nombres de carpeta no distinguen mayúsculas.
export const DEFAULT_IGNORED_DIRS = new Set([
  "node_modules",
  "$recycle.bin",
  "system volume information",
  "__pycache__",
  "appdata",
  "program files",
  "program files (x86)",
  "programdata",
  "site-packages",
]);

/** Carpetas de dependencias y caché de programación: se ignoran salvo que se pida lo contrario en los ajustes. */
export const DEV_DIRS: readonly string[] = ["node_modules", "__pycache__", "site-packages"];

export const INCLUDE_DEV_DIRS_KEY = "includeDevDirs";

export function includeDevDirs(db: Db): boolean {
  return getSetting(db, INCLUDE_DEV_DIRS_KEY) === "1";
}

/** Carpetas que se saltan ahora mismo. Las del sistema (AppData, Program Files…) se saltan siempre. */
export function ignoredDirsFor(db: Db): Set<string> {
  const ignored = new Set(DEFAULT_IGNORED_DIRS);
  if (includeDevDirs(db)) for (const name of DEV_DIRS) ignored.delete(name);
  return ignored;
}

export function isIgnoredDir(name: string, ignored: ReadonlySet<string> = DEFAULT_IGNORED_DIRS): boolean {
  return ignored.has(name.toLowerCase());
}

export const DEFAULT_MAX_FILE_SIZE = 100 * 1024 * 1024;

const JUNK_FILES = new Set(["thumbs.db", "desktop.ini", "ehthumbs.db"]);

export function skipName(name: string): boolean {
  return name.startsWith(".") || name.startsWith("~$") || JUNK_FILES.has(name.toLowerCase());
}

export function isReadable(name: string, size: number, maxFileSize: number = DEFAULT_MAX_FILE_SIZE): boolean {
  return isSupported(name) && size <= maxFileSize;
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
        if (!isIgnoredDir(entry.name, ignored)) yield* walk(full);
      } else if (entry.isFile()) {
        try {
          const info = await stat(full);
          yield {
            path: full,
            size: info.size,
            mtimeMs: Math.floor(info.mtimeMs),
            readable: isReadable(entry.name, info.size, maxFileSize),
          };
        } catch {
          continue;
        }
      }
    }
  }

  yield* walk(root);
}
