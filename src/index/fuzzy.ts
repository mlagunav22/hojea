import type { Db } from "./db.js";

/** Minúsculas y sin tildes, igual que el tokenizador del índice. */
export function normalizeTerm(term: string): string {
  return term.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
}

/** Cuántas erratas se toleran según la longitud de la palabra. */
export function maxDistance(length: number): number {
  if (length < 4) return 0;
  if (length < 8) return 1;
  return 2;
}

/**
 * Distancia de Damerau-Levenshtein restringida (sustituir, borrar, insertar y
 * cambiar dos letras contiguas). Devuelve max + 1 en cuanto se sabe que se pasa.
 */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const rows = [new Array<number>(b.length + 1), new Array<number>(b.length + 1), new Array<number>(b.length + 1)];
  for (let j = 0; j <= b.length; j++) rows[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    const current = rows[i % 3];
    const previous = rows[(i - 1) % 3];
    const beforePrevious = rows[(i - 2 + 3) % 3];
    current[0] = i;
    let best = current[0];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, beforePrevious[j - 2] + 1);
      }
      current[j] = value;
      if (value < best) best = value;
    }
    if (best > max) return max + 1;
  }
  return rows[a.length % 3][b.length];
}

function hasPrefix(db: Db, term: string): boolean {
  // Rango de prefijo: [term, term + U+FFFF)
  const row = db
    .prepare("SELECT 1 FROM fts_vocab WHERE term >= ? AND term < ? LIMIT 1")
    .get(term, `${term}￿`);
  return row !== undefined;
}

/**
 * Palabras del índice parecidas a `term`. Devuelve una lista vacía si la palabra
 * ya existe (como palabra o como comienzo de otra) o si es demasiado corta.
 */
export function suggestTerms(db: Db, term: string, limit = 5): string[] {
  const word = normalizeTerm(term);
  const allowed = maxDistance(word.length);
  if (allowed === 0 || hasPrefix(db, word)) return [];
  const candidates = db
    .prepare("SELECT term, doc FROM fts_vocab WHERE length(term) BETWEEN ? AND ?")
    .all(word.length - allowed, word.length + allowed) as { term: string; doc: number }[];
  const scored: { term: string; distance: number; doc: number }[] = [];
  for (const candidate of candidates) {
    const distance = editDistance(word, candidate.term, allowed);
    if (distance <= allowed) scored.push({ ...candidate, distance });
  }
  scored.sort((x, y) => x.distance - y.distance || y.doc - x.doc || x.term.localeCompare(y.term));
  return scored.slice(0, limit).map((entry) => entry.term);
}
