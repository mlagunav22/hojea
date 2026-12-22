import { readFile } from "node:fs/promises";
import { posix } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { htmlToText } from "./text.js";
import { decodeXml } from "./xml.js";

const MAX_ENTRY_BYTES = 50 * 1024 * 1024;
const MAX_TOTAL_BYTES = 200 * 1024 * 1024;
const TEXT_ENTRY = /\.(x?html?|xml|opf|ncx)$/i;

type Entries = Record<string, Uint8Array>;

function attribute(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag);
  return match ? decodeXml(match[2] ?? match[3] ?? "") : undefined;
}

function entry(entries: Entries, name: string): string {
  const data = entries[name];
  return data ? strFromU8(data) : "";
}

/** Los href del OPF van relativos a su carpeta y pueden venir con %20 y con #ancla. */
function resolve(opfFolder: string, href: string): string {
  const clean = href.split("#")[0];
  let decoded = clean;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    // Un % suelto: se usa tal cual.
  }
  return posix.normalize(posix.join(opfFolder, decoded));
}

/** Orden de lectura: los capítulos del `spine` del OPF; si no se entiende, todos los .xhtml por nombre. */
function chapterOrder(entries: Entries): { chapters: string[]; metadata: string[] } {
  const container = entry(entries, "META-INF/container.xml");
  const opfPath = attribute(/<rootfile\b[^>]*>/i.exec(container)?.[0] ?? "", "full-path");
  const opf = opfPath ? entry(entries, opfPath) : "";
  const everything = Object.keys(entries)
    .filter((name) => /\.x?html?$/i.test(name))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  if (!opfPath || !opf) return { chapters: everything, metadata: [] };

  const folder = posix.dirname(opfPath);
  const manifest = new Map<string, string>();
  for (const item of opf.match(/<item\b[^>]*>/gi) ?? []) {
    const id = attribute(item, "id");
    const href = attribute(item, "href");
    if (id && href) manifest.set(id, resolve(folder, href));
  }
  const chapters: string[] = [];
  for (const ref of opf.match(/<itemref\b[^>]*>/gi) ?? []) {
    const path = manifest.get(attribute(ref, "idref") ?? "");
    if (path && path in entries && !chapters.includes(path)) chapters.push(path);
  }
  const metadata = ["dc:title", "dc:creator"].flatMap((tag) =>
    [...opf.matchAll(new RegExp(`<${tag}\\b[^>]*>([^<]*)</${tag}>`, "gi"))].map((match) => decodeXml(match[1]).trim()),
  );
  return { chapters: chapters.length ? chapters : everything, metadata: metadata.filter(Boolean) };
}

/** Lee un libro .epub: título y autor, y el texto de los capítulos en su orden de lectura. */
export async function extractEpub(path: string): Promise<string> {
  let total = 0;
  const entries = unzipSync(new Uint8Array(await readFile(path)), {
    filter(file) {
      if (!TEXT_ENTRY.test(file.name) && file.name !== "META-INF/container.xml") return false;
      if (file.originalSize > MAX_ENTRY_BYTES || total + file.originalSize > MAX_TOTAL_BYTES) return false;
      total += file.originalSize;
      return true;
    },
  });
  const { chapters, metadata } = chapterOrder(entries);
  const sections = chapters
    .map((name) => {
      // Se descarta lo que hay antes de <body> (el <title> del capítulo suele repetirse).
      const html = entry(entries, name);
      const body = /<body\b[^>]*>([\s\S]*?)(<\/body>|$)/i.exec(html);
      return htmlToText(body ? body[1] : html).trim();
    })
    .filter(Boolean);
  return [...metadata, ...sections].join("\n\n");
}
