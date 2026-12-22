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

/** La consulta ya interpretada: grupos unidos con OR (cada grupo es un AND) y términos que se excluyen. */
interface ParsedQuery {
  groups: QueryTerm[][];
  excluded: QueryTerm[];
}

const cleanWord = (text: string): string => text.replace(/["'*^:()\-+{}[\]]/g, " ").trim();

/**
 * Sintaxis: palabras sueltas (AND implícito), "frases", `a OR b`, `-palabra`,
 * `NOT palabra` y `-"frase"`. El AND se aplica antes que el OR.
 */
function parseQuery(input: string): ParsedQuery {
  const groups: QueryTerm[][] = [[]];
  const excluded: QueryTerm[] = [];
  let negateNext = false;
  const add = (term: QueryTerm, negated: boolean): void => {
    if (negated) excluded.push(term);
    else groups[groups.length - 1].push(term);
  };
  const pattern = /(-)?"([^"]+)"|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(input)) !== null) {
    if (match[2] !== undefined) {
      const phrase = match[2].replace(/"/g, " ").trim();
      if (phrase) add({ text: phrase, phrase: true }, negateNext || match[1] !== undefined);
      negateNext = false;
      continue;
    }
    const token = match[3];
    if (token === "OR") {
      negateNext = false;
      if (groups[groups.length - 1].length) groups.push([]);
      continue;
    }
    if (token === "NOT") {
      negateNext = true;
      continue;
    }
    const negated = negateNext || (token.length > 1 && token.startsWith("-"));
    negateNext = false;
    for (const part of cleanWord(token).split(/\s+/).filter(Boolean)) add({ text: part, phrase: false }, negated);
  }
  return { groups: groups.filter((group) => group.length), excluded };
}

const positiveTerms = (query: ParsedQuery): QueryTerm[] => query.groups.flat();

function termToMatch(term: QueryTerm, replacements?: Map<string, string[]>): string {
  if (term.phrase) return `"${term.text}"`;
  const alternatives = replacements?.get(term.text);
  if (alternatives?.length) return `(${alternatives.map((word) => `"${word}"`).join(" OR ")})`;
  return term.text.length >= 2 ? `"${term.text}"*` : `"${term.text}"`;
}

function toMatch(query: ParsedQuery, replacements?: Map<string, string[]>): string | null {
  if (!query.groups.length) return null;
  const groups = query.groups.map((group) => {
    const joined = group.map((term) => termToMatch(term, replacements)).join(" AND ");
    return group.length > 1 && query.groups.length > 1 ? `(${joined})` : joined;
  });
  const positive = groups.join(" OR ");
  if (!query.excluded.length) return positive;
  return `(${positive}) NOT (${query.excluded.map((term) => termToMatch(term)).join(" OR ")})`;
}

export function buildMatchQuery(input: string): string | null {
  return toMatch(parseQuery(input));
}

/** Mensaje si la consulta solo tiene exclusiones (no hay nada que buscar), o null. */
export function queryNotice(input: string): string | null {
  const query = parseQuery(input);
  if (!query.groups.length && query.excluded.length) {
    return "Una búsqueda necesita al menos una palabra que sí deba aparecer; con solo exclusiones («-palabra» o NOT) no hay nada que buscar.";
  }
  return null;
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
  /** Aviso para el usuario cuando la consulta no se puede ejecutar tal cual (p. ej. solo exclusiones). */
  notice?: string;
}

/**
 * Busca como `search` y, si no hay ningún resultado, prueba a corregir las
 * erratas con las palabras que de verdad existen en el índice.
 */
export function smartSearch(db: Db, input: string, options: SearchOptions = {}): SmartSearchResult {
  const notice = queryNotice(input);
  if (notice) return { hits: [], corrections: [], notice };
  const hits = search(db, input, options);
  if (hits.length) return { hits, corrections: [] };
  const query = parseQuery(input);
  const replacements = new Map<string, string[]>();
  const corrections: Correction[] = [];
  for (const term of positiveTerms(query)) {
    if (term.phrase) continue;
    const suggestions = suggestTerms(db, term.text);
    if (suggestions.length) {
      replacements.set(term.text, suggestions);
      corrections.push({ from: term.text, to: suggestions });
    }
  }
  if (!corrections.length) return { hits: [], corrections: [] };
  const match = toMatch(query, replacements);
  const corrected = match ? runMatch(db, match, options) : [];
  return corrected.length ? { hits: corrected, corrections } : { hits: [], corrections: [] };
}

/** La consulta con las erratas corregidas por palabras que existen en el índice, o null si no hay nada que corregir. */
export function correctedMatchQuery(db: Db, input: string): string | null {
  const query = parseQuery(input);
  const replacements = new Map<string, string[]>();
  for (const term of positiveTerms(query)) {
    if (term.phrase) continue;
    const suggestions = suggestTerms(db, term.text);
    if (suggestions.length) replacements.set(term.text, suggestions);
  }
  return replacements.size ? toMatch(query, replacements) : null;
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
