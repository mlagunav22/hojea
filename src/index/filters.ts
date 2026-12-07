const UNITS: Record<string, number> = { b: 1, k: 1024, kb: 1024, m: 1024 ** 2, mb: 1024 ** 2, g: 1024 ** 3, gb: 1024 ** 3 };

/** "500", "200KB", "1,5 MB", "2gb" → bytes. */
export function parseSize(input: string): number {
  const match = /^(\d+(?:[.,]\d+)?)\s*([a-z]*)$/i.exec(input.trim());
  const unit = match ? (match[2] ? UNITS[match[2].toLowerCase()] : 1) : undefined;
  if (!match || unit === undefined) throw new Error(`Tamaño no válido: «${input}». Usa por ejemplo 500KB, 2MB o 1GB.`);
  return Math.round(Number(match[1].replace(",", ".")) * unit);
}

const startOfDay = (date: Date): Date => new Date(date.getFullYear(), date.getMonth(), date.getDate());

/**
 * Convierte una fecha en milisegundos. Acepta `2025-03-31`, `2025-03`, `hoy` y
 * relativas como `7d` (días), `2w` (semanas), `3m` (meses) o `1y` (años) hacia atrás.
 *
 * Con `end` devuelve el límite superior (exclusivo): `2025-03-31` incluye todo ese día y `2025-03` todo el mes.
 */
export function parseDate(input: string, options: { now?: Date; end?: boolean } = {}): number {
  const now = options.now ?? new Date();
  const text = input.trim().toLowerCase();
  const invalid = () => new Error(`Fecha no válida: «${input}». Usa 2025-03-31, 2025-03, hoy, o relativas como 7d, 2w, 3m, 1y.`);

  if (text === "hoy") {
    const start = startOfDay(now);
    if (!options.end) return start.getTime();
    return new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1).getTime();
  }

  const relative = /^(\d+)([dwmy])$/.exec(text);
  if (relative) {
    const amount = Number(relative[1]);
    const date = new Date(now);
    if (relative[2] === "d") date.setDate(date.getDate() - amount);
    else if (relative[2] === "w") date.setDate(date.getDate() - amount * 7);
    else if (relative[2] === "m") date.setMonth(date.getMonth() - amount);
    else date.setFullYear(date.getFullYear() - amount);
    return date.getTime();
  }

  const absolute = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(text);
  if (!absolute) throw invalid();
  const year = Number(absolute[1]);
  const month = Number(absolute[2]) - 1;
  const day = absolute[3] ? Number(absolute[3]) : 1;
  const start = new Date(year, month, day);
  // Rechaza fechas que JavaScript "corrige" (31 de febrero, mes 13…).
  if (start.getFullYear() !== year || start.getMonth() !== month || start.getDate() !== day) throw invalid();
  if (!options.end) return start.getTime();
  return (absolute[3] ? new Date(year, month, day + 1) : new Date(year, month + 1, 1)).getTime();
}
