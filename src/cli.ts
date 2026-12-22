#!/usr/bin/env node
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { defaultDbPath, openDb } from "./index/db.js";
import { detectFolders } from "./index/folders.js";
import { forgetFolder, indexFolder } from "./index/indexer.js";
import { parseDate, parseSize } from "./index/filters.js";
import { MARK_END, MARK_START, queryNotice, search, smartSearch, stats, type SearchOptions } from "./index/search.js";
import { SUPPORTED_EXTENSIONS } from "./extractors/index.js";
import { startUiServer } from "./ui/server.js";
import { createWatcher } from "./watch.js";

const useColor = process.stdout.isTTY === true;
const bold = (text: string) => (useColor ? `\u001b[1m${text}\u001b[22m` : text);
const dim = (text: string) => (useColor ? `\u001b[2m${text}\u001b[22m` : text);

function highlight(snippet: string): string {
  const open = useColor ? "\u001b[1;33m" : "[";
  const close = useColor ? "\u001b[0m" : "]";
  return snippet
    .replaceAll(MARK_START, open)
    .replaceAll(MARK_END, close)
    .replace(/\s+/g, " ")
    .trim();
}

function openInBrowser(url: string): void {
  const [command, args]: [string, string[]] =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  const child = spawn(command, args, { stdio: "ignore", detached: true });
  child.on("error", () => console.log(dim("No se pudo abrir el navegador: abre la dirección a mano.")));
  child.unref();
}

function help(): void {
  console.log(`Hojea: busca palabras dentro de tus documentos

Uso:
  hojea index <carpeta...>     Indexa (o actualiza) una o varias carpetas
  hojea search <texto>         Busca en el contenido indexado
  hojea forget <carpeta>       Quita una carpeta del índice
  hojea stats                  Muestra qué hay indexado
  hojea watch [carpeta...]     Vigila carpetas y reindexa al guardar, crear o borrar archivos
  hojea ui                     Abre la interfaz en el navegador (vigila las carpetas indexadas)

Opciones:
  --db <ruta>        Base de datos del índice (por defecto: ${defaultDbPath()})
  --limit <n>        Número máximo de resultados (search, por defecto 20)
  --ext <lista>      Filtra por extensión, separadas por comas (search), p. ej. docx,pdf
  --since <fecha>    Solo archivos modificados desde esa fecha: 2025-03-31, 2025-03, hoy, 7d, 2w, 3m, 1y (search)
  --before <fecha>   Solo archivos modificados antes del final de esa fecha (search)
  --in <carpeta>     Solo archivos de esa carpeta y sus subcarpetas (search)
  --min-size <n>     Tamaño mínimo: 500KB, 2MB, 1GB (search)
  --max-size <n>     Tamaño máximo (search)
  --exact            No corrige erratas: solo coincidencias exactas (search)
  --verbose          Muestra cada archivo procesado (index)
  --port <n>         Puerto de la interfaz (ui; por defecto uno libre)
  --no-open          No abre el navegador automáticamente (ui)
  --no-watch         No vigila las carpetas indexadas (ui)
  --auto             Indexa las carpetas habituales de este equipo: Documentos, Escritorio, Descargas, OneDrive (index)
  --ocr              Lee con OCR las imágenes y los PDF escaneados, en español e inglés (index, watch, ui; más lento)

Formatos: ${SUPPORTED_EXTENSIONS.join(" ")}`);
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      db: { type: "string" },
      limit: { type: "string" },
      ext: { type: "string" },
      exact: { type: "boolean", default: false },
      verbose: { type: "boolean", default: false },
      port: { type: "string" },
      "no-open": { type: "boolean", default: false },
      "no-watch": { type: "boolean", default: false },
      ocr: { type: "boolean", default: false },
      auto: { type: "boolean", default: false },
      since: { type: "string" },
      before: { type: "string" },
      in: { type: "string" },
      "min-size": { type: "string" },
      "max-size": { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const [command, ...rest] = positionals;
  if (values.help || !command) {
    help();
    return command || values.help ? 0 : 1;
  }
  const db = openDb(values.db);

  switch (command) {
    case "index": {
      const folders = values.auto ? detectFolders().map((folder) => folder.path) : rest;
      if (!folders.length) {
        console.error(values.auto ? "No he encontrado carpetas habituales en este equipo." : "Indica al menos una carpeta, o usa --auto.");
        return 1;
      }
      // Ctrl+C no corta a medias: termina el archivo actual y deja el índice consistente.
      const controller = new AbortController();
      process.once("SIGINT", () => {
        console.log(dim("\nCancelando: termino el archivo actual…"));
        controller.abort();
      });
      for (const folder of folders) {
        if (controller.signal.aborted) break;
        const report = await indexFolder(db, folder, {
          ocr: values.ocr,
          signal: controller.signal,
          onFile: values.verbose ? (path, status) => console.log(dim(`${status.padEnd(9)} ${path}`)) : undefined,
        });
        console.log(
          `${bold(report.root)}\n  ${report.scanned} archivos: ${report.added} nuevos, ${report.updated} actualizados, ` +
            `${report.unchanged} sin cambios, ${report.removed} eliminados, ${report.failed} con error` +
            (report.cancelled ? " (cancelado: lo indexado hasta aquí se conserva)" : ""),
        );
      }
      return controller.signal.aborted ? 130 : 0;
    }
    case "search": {
      const query = rest.join(" ");
      if (!query.trim()) {
        console.error("Escribe qué quieres buscar.");
        return 1;
      }
      let searchOptions: SearchOptions;
      try {
        searchOptions = {
          limit: values.limit ? Number(values.limit) : undefined,
          ext: values.ext?.split(",").map((value) => value.trim()).filter(Boolean),
          modifiedAfter: values.since ? parseDate(values.since) : undefined,
          modifiedBefore: values.before ? parseDate(values.before, { end: true }) : undefined,
          folder: values.in ? resolve(values.in) : undefined,
          minSize: values["min-size"] ? parseSize(values["min-size"]) : undefined,
          maxSize: values["max-size"] ? parseSize(values["max-size"]) : undefined,
        };
      } catch (error) {
        console.error((error as Error).message);
        return 1;
      }
      const notice = queryNotice(query);
      if (notice) {
        console.error(notice);
        return 1;
      }
      const { hits, corrections } = values.exact
        ? { hits: search(db, query, searchOptions), corrections: [] }
        : smartSearch(db, query, searchOptions);
      for (const fix of corrections) {
        console.log(dim(`Sin coincidencias exactas para «${fix.from}»; se muestra: ${fix.to.join(", ")}`));
      }
      if (!hits.length) {
        console.log("Sin resultados.");
        return 0;
      }
      for (const hit of hits) {
        console.log(`${bold(hit.name)}\n  ${dim(hit.path)}\n  ${highlight(hit.snippet)}\n`);
      }
      console.log(dim(`${hits.length} resultado${hits.length === 1 ? "" : "s"}`));
      return 0;
    }
    case "forget": {
      if (!rest[0]) {
        console.error("Indica la carpeta.");
        return 1;
      }
      console.log(`${forgetFolder(db, rest[0])} archivos quitados del índice.`);
      return 0;
    }
    case "stats": {
      const info = stats(db);
      console.log(`${info.files} archivos indexados (${info.failed} con error)`);
      for (const root of info.roots) console.log(`  ${root.files}\t${root.root}`);
      return 0;
    }
    case "ui": {
      const port = values.port ? Number(values.port) : 0;
      if (!Number.isInteger(port) || port < 0 || port > 65535) {
        console.error("El puerto no es válido.");
        return 1;
      }
      const watcher = values["no-watch"] ? null : createWatcher(db, { ocr: values.ocr });
      for (const { root } of stats(db).roots) watcher?.add(root);
      const server = await startUiServer({
        db,
        port,
        ocr: values.ocr,
        watching: () => watcher?.roots() ?? [],
        onIndexed: (root) => void watcher?.add(root),
        onForgotten: (root) => watcher?.remove(root),
      });
      console.log(`Hojea está en ${bold(server.url)}\n${dim("Pulsa Ctrl+C para cerrarlo.")}`);
      if (!values["no-open"]) openInBrowser(server.url);
      await new Promise<void>((done) => {
        process.once("SIGINT", done);
        process.once("SIGTERM", done);
      });
      await server.close();
      await watcher?.close();
      db.close();
      return 0;
    }
    case "watch": {
      for (const folder of rest) {
        const report = await indexFolder(db, folder, { ocr: values.ocr });
        console.log(`${bold(report.root)}\n  ${report.scanned} archivos revisados`);
      }
      const watcher = createWatcher(db, {
        ocr: values.ocr,
        onChange: ({ path, status }) => console.log(dim(`${status.padEnd(9)} ${path}`)),
        onError: (error, root) => console.error(`No se pudo vigilar ${root}: ${error.message}`),
      });
      const roots = rest.length ? rest : stats(db).roots.map((entry) => entry.root);
      if (!roots.length) {
        console.error("No hay carpetas indexadas. Indica una: hojea watch <carpeta>");
        return 1;
      }
      for (const root of roots) watcher.add(root);
      console.log(`Vigilando ${watcher.roots().length} carpeta${watcher.roots().length === 1 ? "" : "s"}. ${dim("Pulsa Ctrl+C para parar.")}`);
      await new Promise<void>((done) => {
        process.once("SIGINT", done);
        process.once("SIGTERM", done);
      });
      await watcher.close();
      db.close();
      return 0;
    }
    default:
      console.error(`Comando desconocido: ${command}`);
      help();
      return 1;
  }
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
