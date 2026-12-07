import { readFile } from "node:fs/promises";
import msgreader from "@kenjiuno/msgreader";
import PostalMime from "postal-mime";
import { htmlToText } from "./text.js";

// Según cómo cargue el módulo (Node, vitest o un empaquetador), la clase está en uno u otro nivel de "default".
type MsgReaderClass = typeof msgreader.default;
function findMsgReader(candidate: unknown): MsgReaderClass {
  let current = candidate as { default?: unknown } | undefined;
  for (let level = 0; level < 4 && current; level++) {
    if (typeof current === "function") return current as MsgReaderClass;
    current = current.default as { default?: unknown } | undefined;
  }
  throw new Error("No se pudo cargar el lector de archivos .msg");
}
const MsgReader = findMsgReader(msgreader);

interface Person {
  name?: string | null;
  address?: string | null;
  email?: string | null;
}

function person(value: Person | undefined): string {
  if (!value) return "";
  const address = value.address ?? value.email ?? "";
  return [value.name, address && `<${address}>`].filter(Boolean).join(" ");
}

function message(parts: {
  subject?: string | null;
  from?: string;
  to?: string;
  cc?: string;
  date?: string | null;
  body: string;
  attachments: string[];
}): string {
  const lines: string[] = [];
  if (parts.subject) lines.push(`Asunto: ${parts.subject}`);
  if (parts.from) lines.push(`De: ${parts.from}`);
  if (parts.to) lines.push(`Para: ${parts.to}`);
  if (parts.cc) lines.push(`Cc: ${parts.cc}`);
  if (parts.date) lines.push(`Fecha: ${parts.date}`);
  if (parts.attachments.length) lines.push(`Adjuntos: ${parts.attachments.join(", ")}`);
  lines.push("", parts.body.trim());
  return lines.join("\n").trim();
}

/** Correo en formato .eml (RFC 822): cabeceras principales, cuerpo y nombres de los adjuntos. */
export async function extractEml(path: string): Promise<string> {
  const email = await PostalMime.parse(await readFile(path));
  const body = email.text?.trim() ? email.text : email.html ? htmlToText(email.html) : "";
  return message({
    subject: email.subject,
    from: person(email.from),
    to: (email.to ?? []).map(person).join(", "),
    cc: (email.cc ?? []).map(person).join(", "),
    date: email.date,
    body,
    attachments: (email.attachments ?? []).map((item) => item.filename ?? "").filter(Boolean),
  });
}

/** Correo de Outlook (.msg). */
export async function extractMsg(path: string): Promise<string> {
  const buffer = await readFile(path);
  const data = new MsgReader(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)).getFileData();
  if ("error" in data && data.error) throw new Error(String(data.error));
  const recipients = data.recipients ?? [];
  const html = data.bodyHtml ?? (data.html ? Buffer.from(data.html).toString("utf8") : "");
  const body = data.body?.trim() ? data.body : html ? htmlToText(html) : "";
  return message({
    subject: data.subject,
    from: [data.senderName, data.senderEmail && `<${data.senderEmail}>`].filter(Boolean).join(" "),
    to: recipients.map((item) => person({ name: item.name, email: item.email })).join(", "),
    body,
    attachments: (data.attachments ?? []).map((item) => item.fileName ?? item.name ?? "").filter(Boolean),
  });
}
