// Genera correo.msg (un mensaje de Outlook mínimo) con los campos que Hojea lee.
// Uso: node test/fixtures/make-msg.mjs
import * as CFB from "cfb";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const utf16 = (text) => Buffer.from(text, "utf16le");
const container = CFB.utils.cfb_new();
const add = (name, data) => CFB.utils.cfb_add(container, `/${name}`, data);

add("__substg1.0_001A001F", utf16("IPM.Note"));
add("__substg1.0_0037001F", utf16("Presupuesto de la migración a Jira Cloud"));
add("__substg1.0_0C1A001F", utf16("Lucía Fernández"));
add("__substg1.0_0C1F001F", utf16("lucia.fernandez@example.com"));
add("__substg1.0_0E04001F", utf16("Pepito Pérez"));
add(
  "__substg1.0_1000001F",
  utf16("Hola Pepito,\r\n\r\nTe envío el presupuesto de la migración. La reunión es el jueves en Ciudad Real.\r\n\r\nUn saludo."),
);
const properties = Buffer.alloc(32);
properties.writeUInt32LE(0, 8);
add("__properties_version1.0", properties);

const target = join(dirname(fileURLToPath(import.meta.url)), "correo.msg");
writeFileSync(target, CFB.write(container, { type: "buffer" }));
console.log("escrito", target);
