import { readFile } from "node:fs/promises";
import { unzipSync, strFromU8 } from "fflate";
import { collectRuns, decodeXml, stripTags } from "./xml.js";

type Entries = Record<string, Uint8Array>;

async function openZip(path: string): Promise<Entries> {
  return unzipSync(new Uint8Array(await readFile(path)));
}

function read(entries: Entries, name: string): string {
  const entry = entries[name];
  return entry ? strFromU8(entry) : "";
}

function matching(entries: Entries, pattern: RegExp): string[] {
  return Object.keys(entries)
    .filter((name) => pattern.test(name))
    .sort(naturalCompare);
}

function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true });
}

export async function extractDocx(path: string): Promise<string> {
  const entries = await openZip(path);
  const names = [
    "word/document.xml",
    ...matching(entries, /^word\/(header|footer)\d*\.xml$/),
    ...matching(entries, /^word\/(footnotes|endnotes|comments)\.xml$/),
  ];
  return names
    .map((name) => collectRuns(read(entries, name), "w:t", "w:p", ["w:tab", "w:br"]))
    .filter(Boolean)
    .join("\n");
}

export async function extractPptx(path: string): Promise<string> {
  const entries = await openZip(path);
  const names = [
    ...matching(entries, /^ppt\/slides\/slide\d+\.xml$/),
    ...matching(entries, /^ppt\/notesSlides\/notesSlide\d+\.xml$/),
  ];
  return names
    .map((name) => collectRuns(read(entries, name), "a:t", "a:p"))
    .filter(Boolean)
    .join("\n");
}

function sharedStrings(xml: string): string[] {
  const strings: string[] = [];
  for (const item of xml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    let value = "";
    for (const run of item[1].matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)) {
      value += decodeXml(run[1]);
    }
    strings.push(value);
  }
  return strings;
}

function sheetNames(workbookXml: string): string[] {
  return [...workbookXml.matchAll(/<sheet\s[^>]*?name="([^"]*)"/g)].map((m) =>
    decodeXml(m[1]),
  );
}

function sheetText(xml: string, strings: string[]): string {
  const rows: string[] = [];
  for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = [];
    for (const cell of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attributes = cell[1];
      const body = cell[2] ?? "";
      const type = /\bt="([^"]*)"/.exec(attributes)?.[1];
      const value = /<v>([^<]*)<\/v>/.exec(body)?.[1];
      if (type === "inlineStr") {
        const inline = [...body.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)]
          .map((m) => decodeXml(m[1]))
          .join("");
        if (inline) cells.push(inline);
      } else if (type === "s" && value !== undefined) {
        const text = strings[Number(value)];
        if (text) cells.push(text);
      } else if (type === "b" || type === "e") {
        continue;
      } else if (value !== undefined && value !== "") {
        cells.push(decodeXml(value));
      }
    }
    if (cells.length) rows.push(cells.join("\t"));
  }
  return rows.join("\n");
}

export async function extractXlsx(path: string): Promise<string> {
  const entries = await openZip(path);
  const strings = sharedStrings(read(entries, "xl/sharedStrings.xml"));
  const names = sheetNames(read(entries, "xl/workbook.xml"));
  const sheets = matching(entries, /^xl\/worksheets\/sheet\d+\.xml$/);
  return sheets
    .map((name, index) => {
      const heading = names[index] ?? "";
      return [heading, sheetText(read(entries, name), strings)].filter(Boolean).join("\n");
    })
    .filter(Boolean)
    .join("\n\n");
}

export async function extractOpenDocument(path: string): Promise<string> {
  const entries = await openZip(path);
  const xml = read(entries, "content.xml").replace(/<\/text:(p|h)>/g, "\n");
  return stripTags(xml)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
}
