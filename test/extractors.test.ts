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

  it("lee un .doc antiguo", async () => {
    const text = (await extractText(fixture("informe-antiguo.doc")))!;
    expect(text).toContain("Pepito Pérez");
    expect(text).toContain("Lucía Fernández");
  });

  it("lee todas las hojas de un .xls antiguo", async () => {
    const text = (await extractText(fixture("datos-antiguo.xls")))!;
    expect(text).toContain("Clientes");
    expect(text).toContain("Pepito Gómez");
    expect(text).toContain("F-2026-0042");
    expect(text).toContain("Licencias Jira");
  });

  it("lee las diapositivas y las notas de un .ppt antiguo", async () => {
    const text = (await extractText(fixture("presentacion-antiguo.ppt")))!;
    expect(text).toContain("Plan de migración");
    expect(text).toContain("Pepito Martín");
    expect(text).toContain("Confluence Cloud");
  });

  it("lee una hoja .ods y una presentación .odp", async () => {
    expect(await extractText(fixture("datos.ods"))).toContain("Pepito Gómez");
    expect(await extractText(fixture("presentacion.odp"))).toContain("Plan de migración");
  });

  it("lee las cabeceras, el cuerpo y los adjuntos de un .eml", async () => {
    const text = (await extractText(fixture("correo.eml")))!;
    expect(text).toContain("Asunto: Factura de consultoría");
    expect(text).toContain("Lucía Fernández");
    expect(text).toContain("Argamasilla de Calatrava");
    expect(text).toContain("factura-marzo.pdf");
  });

  it("lee el asunto, los participantes y el cuerpo de un .msg", async () => {
    const text = (await extractText(fixture("correo.msg")))!;
    expect(text).toContain("Presupuesto de la migración a Jira Cloud");
    expect(text).toContain("Lucía Fernández");
    expect(text).toContain("jueves en Ciudad Real");
  });

  it("lee dentro de un .zip solo lo que sabe leer, sin entrar en zips anidados", async () => {
    const text = (await extractText(fixture("archivos.zip")))!;
    expect(text).toContain("documentos/informe.docx");
    expect(text).toContain("Pepito Pérez");
    expect(text).toContain("café");
    expect(text).toContain("zanahoria");
    expect(text).not.toContain("manzana");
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
    expect(isSupported("programa.exe")).toBe(false);
    expect(await extractText("programa.exe")).toBeNull();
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

  it("lee un .epub: título, autor y capítulos en el orden de lectura", async () => {
    const text = (await extractText(fixture("libro.epub")))!;
    expect(text).toContain("La casa del faro");
    expect(text).toContain("Ana Ruiz");
    expect(text).toContain("Saturnino encendió la luz");
    expect(text).toContain("Ciudad Real");
    expect(text).not.toContain("Cabecera oculta");
    expect(text).not.toContain("color: red");
    // En el zip están en orden alfabético (dos, uno, cap tres); se lee el del spine.
    expect(text.indexOf("Capítulo uno")).toBeLessThan(text.indexOf("Capítulo dos"));
    expect(text.indexOf("Capítulo dos")).toBeLessThan(text.indexOf("Capítulo tres"));
    expect(text).toContain("tormenta");
  });

  it("lee un .rtf con tildes, Unicode y tablas, sin los destinos ocultos", async () => {
    const text = (await extractText(fixture("nota.rtf")))!;
    expect(text).toContain("Adelaida Marín");
    expect(text).toContain("Pepito Pérez ganó € 500 en Ciudad Real");
    expect(text).toContain("negrita");
    expect(text).toContain("ñandu");
    expect(text).toMatch(/Producto\tCantidad/);
    expect(text).toMatch(/Licencias\t42/);
    expect(text).toContain("Texto final del documento");
    for (const hidden of ["Arial", "Titulo secreto", "Escritor oculto", "colortbl", "rtf1"]) expect(text).not.toContain(hidden);
  });

  it("un .rtf que no lo es se ignora y un .epub roto no tumba nada", async () => {
    const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(join(tmpdir(), "hojea-rtf-"));
    try {
      writeFileSync(join(dir, "falso.rtf"), "esto no es un rtf");
      writeFileSync(join(dir, "roto.epub"), "no soy un zip");
      expect(await extractText(join(dir, "falso.rtf"))).toBeNull();
      await expect(extractText(join(dir, "roto.epub"))).rejects.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reconoce .epub y .rtf como formatos admitidos", () => {
    expect(isSupported("libro.EPUB")).toBe(true);
    expect(isSupported("nota.rtf")).toBe(true);
  });
});
