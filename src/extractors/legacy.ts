import { readFile } from "node:fs/promises";
import * as CFB from "cfb";
import * as XLSX from "@e965/xlsx";
import WordExtractor from "word-extractor";

/** Word 97-2003 (.doc): cuerpo, cabeceras y pies, notas al pie y comentarios. */
export async function extractDoc(path: string): Promise<string> {
  const doc = await new WordExtractor().extract(path);
  return [
    doc.getBody(),
    doc.getHeaders({ includeFooters: true }),
    doc.getFootnotes(),
    doc.getEndnotes(),
    doc.getAnnotations(),
  ]
    .map((part) => part.replace(/\r/g, "\n").trim())
    .filter(Boolean)
    .join("\n");
}

/** Excel 97-2003 (.xls): todas las hojas, con su nombre y las celdas separadas por tabuladores. */
export async function extractXls(path: string): Promise<string> {
  const workbook = XLSX.read(await readFile(path), { type: "buffer", cellFormula: false, cellHTML: false });
  return workbook.SheetNames.map((name) => {
    const rows = XLSX.utils.sheet_to_csv(workbook.Sheets[name], { FS: "\t", blankrows: false }).trim();
    return rows ? `${name}\n${rows}` : "";
  })
    .filter(Boolean)
    .join("\n\n");
}

const TEXT_CHARS = 0x0fa0; // TextCharsAtom: UTF-16
const TEXT_BYTES = 0x0fa8; // TextBytesAtom: Windows-1252
const MAX_DEPTH = 16;

function collectPptText(data: Uint8Array, start: number, end: number, depth: number, out: string[]): void {
  if (depth > MAX_DEPTH) return;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let position = start;
  while (position + 8 <= end) {
    const versionAndInstance = view.getUint16(position, true);
    const type = view.getUint16(position + 2, true);
    const length = view.getUint32(position + 4, true);
    const bodyStart = position + 8;
    const bodyEnd = bodyStart + length;
    if (bodyEnd > end) return;
    if ((versionAndInstance & 0x0f) === 0x0f) {
      collectPptText(data, bodyStart, bodyEnd, depth + 1, out);
    } else if (type === TEXT_CHARS) {
      out.push(new TextDecoder("utf-16le").decode(data.subarray(bodyStart, bodyEnd)));
    } else if (type === TEXT_BYTES) {
      out.push(new TextDecoder("windows-1252").decode(data.subarray(bodyStart, bodyEnd)));
    }
    position = bodyEnd;
  }
}

/** PowerPoint 97-2003 (.ppt): textos de las diapositivas y de las notas. */
export async function extractPpt(path: string): Promise<string> {
  const container = CFB.read(await readFile(path), { type: "buffer" });
  const stream = CFB.find(container, "/PowerPoint Document");
  if (!stream) return "";
  const data = Uint8Array.from(stream.content);
  const pieces: string[] = [];
  collectPptText(data, 0, data.length, 0, pieces);
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const piece of pieces) {
    const text = piece.replace(/[\r\v]/g, "\n").trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    lines.push(text);
  }
  return lines.join("\n");
}
