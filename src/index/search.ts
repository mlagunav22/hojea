import { sep } from "node:path";
import type { Db } from "./db.js";
import { suggestTerms } from "./fuzzy.js";

export const MARK_START = "\u0001";
export const MARK_END = "\u0002";

export interface SearchOptions {
  limit?: number;
  ext?: string[];
  root?: string;
  /** Solo archivos de esta carpeta o de cualquiera de sus subcarpetas. */
  folder?: string;
  /** Modificados a partir de este instante (ms, incluido). */
  modifiedAfter?: number;
  /** Modificados antes de este instante (ms, excluido). */
  modifiedBefore?: number;
  /** Tamaño mínimo y máximo en bytes (ambos incluidos). */
  minSize?: number;
  maxSize?: number;
}

const escapeLike = (text: string): string => text.replace(/[\\%_]/g, "\\$&");

export interface SearchHit {
  path: string;
  name: string;
  ext: string;
  size: number;
  mtimeMs: number;
  snippet: string;
  score: number;
}

interface QueryTerm {
  text: string;
  phrase: boolean;
}

function parseQuery(input: string): QueryTerm[] {
  const terms: QueryTerm[] = [];
  const pattern = /"([^"]+)"|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(input)) !== null) {
    if (match[1] !== undefined) {
      const phrase = match[1].replace(/"/g, " ").trim();
      if (phrase) terms.push({ text: phrase, phrase: true });
    } else {
      const word = match[2].replace(/["'*^:()\-+{}[\]]/g, " ").trim();
      for (const part of word.split(/\s+/).filter(Boolean)) terms.push({ text: part, phrase: false });
    }
  }
  return terms;
}

function termToMatch(term: QueryTerm, replacements?: Map<string, string[]>): string {
  if (term.phrase) return `"${term.text}"`;
  const alternatives = replacements?.get(term.text);
  if (alternatives?.length) return `(${alternatives.map((word) => `"${word}"`).join(" OR ")})`;
  return term.text.length >= 2 ? `"${term.text}"*` : `"${term.text}"`;
}

export function buildMatchQuery(input: string): string | null {
  const terms = parseQuery(input);
  return terms.length ? terms.map((term) => termToMatch(term)).join(" AND ") : null;
}

export function search(db: Db, input: string, options: SearchOptions = {}): SearchHit[] {
  const match = buildMatchQuery(input);
  if (!match) return [];
  return runMatch(db, match, options);
}

export interface Correction {
  from: string;
  to: string[];
}

export interface SmartSearchResult {
  hits: SearchHit[];
  /** Palabras que se han corregido porque no existían en ningún documento. */
  corrections: Correction[];
}

/**
 * Busca como `search` y, si no hay ningún resultado, prueba a corregir las
 * erratas con las palabras que de verdad existen en el índice.
 */
export function smartSearch(db: Db, input: string, options: SearchOptions = {}): SmartSearchResult {
  const hits = search(db, input, options);
  if (hits.length) return { hits, corrections: [] };
  const terms = parseQuery(input);
  const replacements = new Map<string, string[]>();
  const corrections: Correction[] = [];
  for (const term of terms) {
    if (term.phrase) continue;
    const suggestions = suggestTerms(db, term.text);
    if (suggestions.length) {
      replacements.set(term.text, suggestions);
      corrections.push({ from: term.text, to: suggestions });
    }
  }
  if (!corrections.length) return { hits: [], corrections: [] };
  const match = terms.map((term) => termToMatch(term, replacements)).join(" AND ");
  const corrected = runMatch(db, match, options);
  return corrected.length ? { hits: corrected, corrections } : { hits: [], corrections: [] };
}

/** La consulta con las erratas corregidas por palabras que existen en el índice, o null si no hay nada que corregir. */
export function correctedMatchQuery(db: Db, input: string): string | null {
  const terms = parseQuery(input);
  const replacements = new Map<string, string[]>();
  for (const term of terms) {
    if (term.phrase) continue;
    const suggestions = suggestTerms(db, term.text);
    if (suggestions.length) replacements.set(term.text, suggestions);
  }
  return replacements.size ? terms.map((term) => termToMatch(term, replacements)).join(" AND ") : null;
}

function runMatch(db: Db, match: string, options: SearchOptions): SearchHit[] {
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
  if (options.folder) {
    const prefix = /[\\/]$/.test(options.folder) ? options.folder.slice(0, -1) + sep : options.folder + sep;
    params.folder = `${escapeLike(prefix)}%`;
    filters.push("f.path LIKE @folder ESCAPE '\\'");
  }
  const bounds: [number | undefined, string][] = [
    [options.modifiedAfter, "f.mtime_ms >= @modifiedAfter"],
    [options.modifiedBefore, "f.mtime_ms < @modifiedBefore"],
    [options.minSize, "f.size >= @minSize"],
    [options.maxSize, "f.size <= @maxSize"],
  ];
  const names = ["modifiedAfter", "modifiedBefore", "minSize", "maxSize"] as const;
  bounds.forEach(([value, clause], index) => {
    if (value === undefined || !Number.isFinite(value)) return;
    params[names[index]] = value;
    filters.push(clause);
  });
  const where = filters.length ? `AND ${filters.join(" AND ")}` : "";
  const rows = db
    .prepare(
      `SELECT f.path, f.name, f.ext, f.size, f.mtime_ms AS mtimeMs,
              snippet(fts, 1, '${MARK_START}', '${MARK_END}', '…', 18) AS bodySnippet,
              snippet(fts, 0, '${MARK_START}', '${MARK_END}', '…', 18) AS nameSnippet,
              bm25(fts, 5.0, 1.0) AS rank
         FROM fts
         JOIN files f ON f.id = fts.rowid
        WHERE fts MATCH @match ${where}
        ORDER BY rank
        LIMIT @limit`,
    )
    .all(params) as (Omit<SearchHit, "score" | "snippet"> & {
    rank: number;
    bodySnippet: string;
    nameSnippet: string;
  })[];
  return rows.map(({ rank, bodySnippet, nameSnippet, ...hit }) => ({
    ...hit,
    // Si la coincidencia no está en el contenido, se enseña la del nombre o la carpeta.
    snippet: bodySnippet.includes(MARK_START) || !nameSnippet.includes(MARK_START) ? bodySnippet : "",
    score: -rank,
  }));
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
