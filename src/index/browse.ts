import { basename, sep } from "node:path";
import type { Db } from "./db.js";

export interface RootInfo {
  path: string;
  name: string;
  /** Archivos indexados dentro de esta carpeta, subcarpetas incluidas. */
  files: number;
}

export interface FolderEntry {
  name: string;
  path: string;
  files: number;
}

export interface FileEntry {
  path: string;
  name: string;
  ext: string;
  size: number;
  mtimeMs: number;
  error: string | null;
}

export interface Browse {
  folder: string;
  folders: FolderEntry[];
  files: FileEntry[];
  /** Archivos directamente dentro de la carpeta (puede ser más que los devueltos). */
  total: number;
  truncated: boolean;
}

export const BROWSE_SORTS = ["name", "type", "size", "modified"] as const;
export type BrowseSort = (typeof BROWSE_SORTS)[number];

export const BROWSE_LIMIT = 2000;

const escapeLike = (text: string): string => text.replace(/[\\%_]/g, "\\$&");
const withSep = (folder: string): string => (/[\\/]$/.test(folder) ? folder.slice(0, -1) + sep : folder + sep);

const ORDER: Record<BrowseSort, string> = {
  name: "name COLLATE NOCASE",
  type: "ext COLLATE NOCASE, name COLLATE NOCASE",
  size: "size, name COLLATE NOCASE",
  modified: "mtime_ms, name COLLATE NOCASE",
};

/** Carpetas indexadas de primer nivel (las que están dentro de otra indexada no se repiten). */
export function listRoots(db: Db): { roots: RootInfo[]; total: number } {
  const rows = (db.prepare("SELECT DISTINCT root FROM files ORDER BY root COLLATE NOCASE").all() as { root: string }[]).map(
    (row) => row.root,
  );
  const top = rows.filter((root) => !rows.some((other) => other !== root && root.startsWith(withSep(other))));
  const count = db.prepare("SELECT COUNT(*) AS n FROM files WHERE path = @root OR path LIKE @prefix ESCAPE '\\'");
  const roots = top.map((root) => ({
    path: root,
    name: basename(root) || root,
    files: (count.get({ root, prefix: `${escapeLike(withSep(root))}%` }) as { n: number }).n,
  }));
  const total = (db.prepare("SELECT COUNT(*) AS n FROM files").get() as { n: number }).n;
  return { roots, total };
}

/** Subcarpetas y archivos que hay justo dentro de `folder`, según lo indexado. Null si no hay nada indexado ahí. */
export function browseFolder(
  db: Db,
  folder: string,
  options: { sort?: BrowseSort; descending?: boolean; limit?: number } = {},
): Browse | null {
  const prefix = withSep(folder);
  const params = { prefix: `${escapeLike(prefix)}%`, start: prefix.length + 1, sep };
  const sort: BrowseSort = options.sort ?? "name";
  const direction = options.descending ? "DESC" : "ASC";
  // El nombre desempata siempre de la A a la Z; si se ordena por nombre, el sentido es el elegido.
  const order = ORDER[sort]
    .split(", ")
    .map((part, index) => (sort === "name" || index === 0 ? `${part} ${direction}` : `${part} ASC`))
    .join(", ");

  const inside = `path LIKE @prefix ESCAPE '\\'`;
  const direct = `${inside} AND instr(substr(path, CAST(@start AS INTEGER)), @sep) = 0`;
  const any = db.prepare(`SELECT 1 FROM files WHERE ${inside} LIMIT 1`).get(params);
  if (!any) return null;

  const folders = (
    db
      .prepare(
        `SELECT substr(rest, 1, instr(rest, @sep) - 1) AS name, COUNT(*) AS files
           FROM (SELECT substr(path, CAST(@start AS INTEGER)) AS rest FROM files WHERE ${inside})
          WHERE instr(rest, @sep) > 0
          GROUP BY name
          ORDER BY name COLLATE NOCASE`,
      )
      .all(params) as { name: string; files: number }[]
  ).map((row) => ({ ...row, path: prefix + row.name }));

  const total = (db.prepare(`SELECT COUNT(*) AS n FROM files WHERE ${direct}`).get(params) as { n: number }).n;
  const limit = options.limit ?? BROWSE_LIMIT;
  const files = db
    .prepare(
      `SELECT path, name, ext, size, mtime_ms AS mtimeMs, error FROM files WHERE ${direct} ORDER BY ${order} LIMIT @limit`,
    )
    .all({ ...params, limit }) as FileEntry[];
  return { folder, folders, files, total, truncated: total > files.length };
}
