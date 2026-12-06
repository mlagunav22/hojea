import type { Db } from "./db.js";

export const MARK_START = "\u0001";
export const MARK_END = "\u0002";

export interface SearchOptions {
  limit?: number;
  ext?: string[];
  root?: string;
}

export interface SearchHit {
  path: string;
  name: string;
  ext: string;
  size: number;
  mtimeMs: number;
  snippet: string;
  score: number;
}

export function buildMatchQuery(input: string): string | null {
  const terms: string[] = [];
  const pattern = /"([^"]+)"|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(input)) !== null) {
    if (match[1] !== undefined) {
      const phrase = match[1].replace(/"/g, " ").trim();
      if (phrase) terms.push(`"${phrase}"`);
    } else {
      const word = match[2].replace(/["'*^:()\-+{}[\]]/g, " ").trim();
      for (const part of word.split(/\s+/).filter(Boolean)) {
        terms.push(part.length >= 2 ? `"${part}"*` : `"${part}"`);
      }
    }
  }
  return terms.length ? terms.join(" AND ") : null;
}

export function search(db: Db, input: string, options: SearchOptions = {}): SearchHit[] {
  const match = buildMatchQuery(input);
  if (!match) return [];
  const limit = options.limit ?? 20;
  const filters: string[] = [];
  const params: Record<string, unknown> = { match, limit };
  if (options.ext?.length) {
    const placeholders = options.ext.map((value, index) => {
      params[`ext${index}`] = value.startsWith(".") ? value.toLowerCase() : `.${value.toLowerCase()}`;
      return `@ext${index}`;
    });
    filters.push(`f.ext IN (${placeholders.join(", ")})`);
  }
  if (options.root) {
    params.root = options.root;
    filters.push("f.root = @root");
  }
  const where = filters.length ? `AND ${filters.join(" AND ")}` : "";
  const rows = db
    .prepare(
      `SELECT f.path, f.name, f.ext, f.size, f.mtime_ms AS mtimeMs,
              snippet(fts, 1, '${MARK_START}', '${MARK_END}', '…', 18) AS snippet,
              bm25(fts, 5.0, 1.0) AS rank
         FROM fts
         JOIN files f ON f.id = fts.rowid
        WHERE fts MATCH @match ${where}
        ORDER BY rank
        LIMIT @limit`,
    )
    .all(params) as (Omit<SearchHit, "score"> & { rank: number })[];
  return rows.map(({ rank, ...hit }) => ({ ...hit, score: -rank }));
}

export interface IndexStats {
  files: number;
  failed: number;
  roots: { root: string; files: number }[];
}

export function stats(db: Db): IndexStats {
  const files = (db.prepare("SELECT COUNT(*) AS n FROM files").get() as { n: number }).n;
  const failed = (
    db.prepare("SELECT COUNT(*) AS n FROM files WHERE error IS NOT NULL").get() as { n: number }
  ).n;
  const roots = db
    .prepare("SELECT root, COUNT(*) AS files FROM files GROUP BY root ORDER BY root")
    .all() as { root: string; files: number }[];
  return { files, failed, roots };
}
