import { readFile } from "node:fs/promises";
import { decodeXml } from "./xml.js";

function decode(buffer: Buffer): string | null {
  if (buffer.includes(0) && !(buffer[0] === 0xff && buffer[1] === 0xfe)) {
    return null;
  }
  if (buffer[0] === 0xff && buffer[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(buffer.subarray(2));
  }
  if (buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    buffer = buffer.subarray(3);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder("windows-1252").decode(buffer);
  }
}

export async function extractPlainText(path: string): Promise<string | null> {
  return decode(await readFile(path));
}

export async function extractHtml(path: string): Promise<string | null> {
  const raw = await extractPlainText(path);
  if (raw === null) return null;
  return decodeXml(
    raw
      .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<\/(p|div|li|tr|h[1-6]|br)>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n");
}
