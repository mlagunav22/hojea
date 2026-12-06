import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { extractText, isSupported } from "../src/extractors/index.js";
import { collectRuns, decodeXml } from "../src/extractors/xml.js";

const fixture = (name: string) => join(import.meta.dirname, "fixtures", name);

describe("extractores", () => {
  it("lee el cuerpo, las tablas, la cabecera y el pie de un .docx", async () => {
    const text = (await extractText(fixture("informe.docx")))!;
    expect(text).toContain("Pepito Pérez");
    expect(text).toContain("Lucía Fernández");
    expect(text).toContain("Confidencial Indra");
    expect(text).toContain("Pie de página interno");
  });

  it("lee todas las hojas de un .xlsx, con textos y números", async () => {
    const text = (await extractText(fixture("datos.xlsx")))!;
    expect(text).toContain("Clientes");
    expect(text).toContain("Pepito Gómez");
    expect(text).toContain("987654");
    expect(text).toContain("F-2026-0042");
    expect(text).toContain("Licencias Jira");
  });

  it("lee las diapositivas y las notas de un .pptx", async () => {
    const text = (await extractText(fixture("presentacion.pptx")))!;
    expect(text).toContain("Plan de migración");
    expect(text).toContain("Pepito Martín");
    expect(text).toContain("Confluence Cloud");
  });

  it("lee todas las páginas de un .pdf", async () => {
    const text = (await extractText(fixture("contrato.pdf")))!;
    expect(text).toContain("Pepito Ramirez");
    expect(text).toContain("condiciones de pago");
  });

  it("lee un documento de OpenDocument", async () => {
    const text = (await extractText(fixture("informe.odt")))!;
    expect(text).toContain("Pepito Pérez");
  });

  it("lee texto en UTF-8 y en Latin-1", async () => {
    expect(await extractText(fixture("notas.txt"))).toContain("café");
    expect(await extractText(fixture("antiguo.txt"))).toContain("Reunión con Pepito Núñez");
  });

  it("quita las etiquetas y los scripts de un .html", async () => {
    const text = (await extractText(fixture("pagina.html")))!;
    expect(text).toContain("Hola Pepito & compañía");
    expect(text).not.toContain("oculto");
    expect(text).not.toContain("color:red");
  });

  it("recorta el texto al máximo indicado", async () => {
    const text = (await extractText(fixture("informe.docx"), 20))!;
    expect(text.length).toBe(20);
  });

  it("ignora las extensiones que no conoce", async () => {
    expect(isSupported("foto.png")).toBe(false);
    expect(await extractText("foto.png")).toBeNull();
    expect(isSupported("Informe.DOCX")).toBe(true);
  });
});

describe("xml", () => {
  it("decodifica entidades con nombre y numéricas", () => {
    expect(decodeXml("a &amp; b &lt;c&gt; &#233; &#xE9;")).toBe("a & b <c> é é");
  });

  it("une los textos de un párrafo y separa los párrafos", () => {
    const xml = "<w:p><w:r><w:t>Hola </w:t></w:r><w:r><w:t xml:space=\"preserve\">mundo</w:t></w:r></w:p><w:p><w:t>Fin</w:t></w:p>";
    expect(collectRuns(xml, "w:t", "w:p")).toBe("Hola mundo\nFin\n");
  });
});
