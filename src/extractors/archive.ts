import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { unzipSync } from "fflate";

const MAX_ENTRIES = 500;
const MAX_ENTRY_BYTES = 50 * 1024 * 1024;
const MAX_TOTAL_BYTES = 200 * 1024 * 1024;

/**
 * Lee un .zip: extrae los archivos que Hojea sabe leer (sin entrar en zips anidados) a una carpeta
 * temporal con nombres propios, para que un nombre malicioso nunca escriba fuera de ella.
 */
export async function extractZip(
  path: string,
  canRead: (name: string) => boolean,
  readFileText: (tempPath: string) => Promise<string | null>,
): Promise<string> {
  let entries = 0;
  let total = 0;
  const files = unzipSync(new Uint8Array(await readFile(path)), {
    filter(file) {
      if (file.name.endsWith("/") || !canRead(file.name)) return false;
      if (file.originalSize > MAX_ENTRY_BYTES || total + file.originalSize > MAX_TOTAL_BYTES) return false;
      if (++entries > MAX_ENTRIES) return false;
      total += file.originalSize;
      return true;
    },
  });

  const folder = await mkdtemp(join(tmpdir(), "hojea-zip-"));
  const sections: string[] = [];
  try {
    let index = 0;
    for (const [name, data] of Object.entries(files)) {
      const temp = join(folder, `${index++}${extname(name).toLowerCase()}`);
      try {
        await writeFile(temp, data);
        const text = await readFileText(temp);
        if (text?.trim()) sections.push(`${name}\n${text.trim()}`);
      } catch {
        // Un archivo dañado o cifrado dentro del zip no impide leer el resto.
      }
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
  return sections.join("\n\n");
}
