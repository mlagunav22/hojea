import { readFile } from "node:fs/promises";

/** Destinos que no son texto del documento: fuentes, colores, estilos, metadatos, imágenes, etc. */
const SKIPPED = new Set([
  "fonttbl", "colortbl", "stylesheet", "info", "pict", "object", "themedata", "colorschememapping",
  "datastore", "latentstyles", "listtable", "listoverridetable", "rsidtbl", "generator", "xmlnstbl",
  "fldinst", "bkmkstart", "bkmkend", "falt", "panose",
]);

const SYMBOLS: Record<string, string> = {
  par: "\n", line: "\n", sect: "\n", page: "\n", row: "\n", tab: "\t", cell: "\t", nestcell: "\t",
  emdash: "—", endash: "–", emspace: " ", enspace: " ", qmspace: " ",
  lquote: "‘", rquote: "’", ldblquote: "“", rdblquote: "”", bullet: "•",
};

const CODEPAGES: Record<number, string> = {
  874: "windows-874", 932: "shift_jis", 936: "gbk", 949: "euc-kr", 950: "big5",
  1250: "windows-1250", 1251: "windows-1251", 1252: "windows-1252", 1253: "windows-1253",
  1254: "windows-1254", 1255: "windows-1255", 1256: "windows-1256", 1257: "windows-1257", 1258: "windows-1258",
  10000: "macintosh", 65001: "utf-8",
};

interface State {
  skip: boolean;
  /** Caracteres que siguen a un \uN y hay que saltarse (su versión de respaldo). */
  uc: number;
}

function decoderFor(codepage: number): TextDecoder {
  try {
    return new TextDecoder(CODEPAGES[codepage] ?? "windows-1252");
  } catch {
    return new TextDecoder("windows-1252");
  }
}

/** Convierte un .rtf en texto: sin dependencias, con tildes (\'e1), Unicode (\u241?) y tablas. */
export function rtfToText(source: string): string {
  const codepage = Number(/\\ansicpg(\d+)/.exec(source)?.[1] ?? 1252);
  const decoder = decoderFor(codepage);
  const out: string[] = [];
  const stack: State[] = [];
  let state: State = { skip: false, uc: 1 };
  let pendingBytes: number[] = [];
  let skipChars = 0;

  const flushBytes = (): void => {
    if (pendingBytes.length) {
      if (!state.skip) out.push(decoder.decode(Uint8Array.from(pendingBytes)));
      pendingBytes = [];
    }
  };
  const emit = (text: string): void => {
    flushBytes();
    if (!state.skip) out.push(text);
  };

  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i];
    if (ch === "{") {
      flushBytes();
      stack.push({ ...state });
      i++;
    } else if (ch === "}") {
      flushBytes();
      state = stack.pop() ?? state;
      i++;
    } else if (ch === "\\") {
      const next = source[i + 1] ?? "";
      if (next === "'") {
        const byte = parseInt(source.slice(i + 2, i + 4), 16);
        i += 4;
        if (skipChars > 0) skipChars--;
        else if (Number.isFinite(byte)) pendingBytes.push(byte);
      } else if (/[a-zA-Z]/.test(next)) {
        flushBytes();
        let j = i + 1;
        while (j < n && /[a-zA-Z]/.test(source[j])) j++;
        const word = source.slice(i + 1, j);
        let k = j;
        if (source[k] === "-") k++;
        while (k < n && /\d/.test(source[k])) k++;
        const param = k > j ? Number(source.slice(j, k)) : undefined;
        if (source[k] === " ") k++; // el espacio que termina la palabra de control no es texto
        i = k;
        if (SKIPPED.has(word)) state.skip = true;
        else if (word === "uc" && param !== undefined) state.uc = param;
        else if (word === "u" && param !== undefined) {
          emit(String.fromCodePoint(param < 0 ? param + 65536 : param));
          skipChars = state.uc;
        } else if (word === "bin" && param) i += param;
        else if (word in SYMBOLS) emit(SYMBOLS[word]);
      } else if (next === "*") {
        // Destino opcional ({\*\algo ...}): si no se conoce, no es texto del documento.
        state.skip = true;
        i += 2;
      } else if (next === "~") {
        emit(" ");
        i += 2;
      } else if (next === "\\" || next === "{" || next === "}") {
        emit(next);
        i += 2;
      } else if (next === "\n" || next === "\r") {
        emit("\n");
        i += 2;
      } else {
        i += 2; // \- \_ \: y similares
      }
    } else if (ch === "\n" || ch === "\r") {
      i++; // los saltos de línea del archivo no son del texto
    } else {
      if (skipChars > 0) skipChars--;
      else emit(ch);
      i++;
    }
  }
  flushBytes();
  return out
    .join("")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function extractRtf(path: string): Promise<string | null> {
  const raw = (await readFile(path)).toString("latin1");
  if (!raw.trimStart().startsWith("{\\rtf")) return null;
  return rtfToText(raw);
}
