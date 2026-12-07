import { readFile } from "node:fs/promises";

type TextItem = { str: string; hasEOL?: boolean };

export interface PdfOptions {
  /** Lee con OCR las páginas que son solo imagen. */
  ocr?: boolean;
  /** Máximo de páginas a las que se aplica OCR por archivo. */
  maxOcrPages?: number;
}

export interface PdfResult {
  text: string;
  /** Hay páginas sin texto que se podrían leer con OCR y no se han leído. */
  needsOcr: boolean;
}

/** Una página con menos letras que esto se considera una imagen escaneada. */
const MIN_PAGE_CHARS = 20;
const OCR_SCALE = 2;

export async function extractPdfDetailed(path: string, options: PdfOptions = {}): Promise<PdfResult> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const data = new Uint8Array(await readFile(path));
  const task = getDocument({
    data,
    useSystemFonts: false,
    disableFontFace: true,
    verbosity: 0,
  });
  const pdf = await task.promise;
  try {
    const pages: string[] = [];
    const scanned: number[] = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const content = await page.getTextContent();
      let text = "";
      for (const item of content.items as TextItem[]) {
        if (typeof item.str !== "string") continue;
        text += item.str;
        text += item.hasEOL ? "\n" : " ";
      }
      text = text.replace(/[ \t]+\n/g, "\n").trim();
      pages.push(text);
      if (text.replace(/\s/g, "").length < MIN_PAGE_CHARS) scanned.push(number);
      page.cleanup();
    }

    let needsOcr = scanned.length > 0;
    if (options.ocr && scanned.length) {
      const { ocrImage } = await import("./ocr.js");
      for (const number of scanned.slice(0, options.maxOcrPages ?? 100)) {
        const page = await pdf.getPage(number);
        const viewport = page.getViewport({ scale: OCR_SCALE });
        const factory = (pdf as unknown as { canvasFactory: { create: (w: number, h: number) => { canvas: { toBuffer: (type: string) => Buffer }; context: unknown } } }).canvasFactory;
        const { canvas, context } = factory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
        await page.render({ canvasContext: context as never, canvas: canvas as never, viewport }).promise;
        pages[number - 1] = (await ocrImage(canvas.toBuffer("image/png"))).trim();
        page.cleanup();
      }
      needsOcr = scanned.length > (options.maxOcrPages ?? 100);
    }
    return { text: pages.filter(Boolean).join("\n\n"), needsOcr };
  } finally {
    await task.destroy();
  }
}

export async function extractPdf(path: string): Promise<string> {
  return (await extractPdfDetailed(path)).text;
}
