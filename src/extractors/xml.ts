const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

export function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] === "#") {
      const code =
        entity[1] === "x" || entity[1] === "X"
          ? parseInt(entity.slice(2), 16)
          : parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    return NAMED[entity.toLowerCase()] ?? match;
  });
}

/**
 * Walks an XML string and joins the text of every `textTag` element,
 * breaking lines at the end of every `blockTag` element.
 */
export function collectRuns(
  xml: string,
  textTag: string,
  blockTag: string,
  extraBreaks: string[] = [],
): string {
  const text = escapeForRegex(textTag);
  const block = escapeForRegex(blockTag);
  const breaks = extraBreaks.map(escapeForRegex);
  const parts = [
    `<${text}(?:\\s[^>]*)?>([^<]*)</${text}>`,
    `</${block}>`,
    ...breaks.map((b) => `<${b}(?:\\s[^>]*)?/>`),
  ];
  const pattern = new RegExp(parts.join("|"), "g");
  const out: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml)) !== null) {
    if (match[1] !== undefined) out.push(decodeXml(match[1]));
    else out.push("\n");
  }
  return out.join("").replace(/\n{3,}/g, "\n\n");
}

export function stripTags(xml: string): string {
  return decodeXml(xml.replace(/<[^>]+>/g, " ")).replace(/[ \t]+/g, " ");
}

function escapeForRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
