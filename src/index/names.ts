import { basename, dirname, extname, relative, sep } from "node:path";

/** Palabras del nombre del archivo, sin extensión y con los separadores como espacios. */
export function readableName(path: string): string {
  return basename(path, extname(path)).replace(/[_\-.]+/g, " ");
}

/**
 * Texto por el que se busca un archivo: su nombre y los nombres de las carpetas en las que está,
 * contando desde la carpeta indexada (la propia carpeta indexada no se incluye para no coincidir con todo).
 */
export function searchableName(root: string, path: string): string {
  const folders = relative(root, dirname(path))
    .split(sep)
    .filter((part) => part && part !== "..")
    .map((part) => part.replace(/[_\-.]+/g, " "));
  return [readableName(path), ...folders].join(" ");
}
