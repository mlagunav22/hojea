import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, sep } from "node:path";

export interface DetectedFolder {
  path: string;
  label: string;
}

interface DetectOptions {
  home?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
}

const isDirectory = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/** Carpetas de usuario de Linux (XDG), p. ej. "Documentos" en un sistema en español. */
function xdgFolders(home: string): Map<string, string> {
  const found = new Map<string, string>();
  try {
    const text = readFileSync(join(home, ".config", "user-dirs.dirs"), "utf8");
    for (const match of text.matchAll(/^XDG_(\w+)_DIR="([^"]+)"/gm)) {
      found.set(match[1], match[2].replace(/^\$HOME/, home));
    }
  } catch {
    // Sin archivo de carpetas de usuario: se usan los nombres habituales.
  }
  return found;
}

/**
 * Carpetas donde la gente suele tener sus documentos (Documentos, Escritorio, Descargas y OneDrive) que
 * existen en este equipo. Si una está dentro de otra (OneDrive suele contener Documentos y Escritorio), solo se
 * propone la de fuera para no indexar los mismos archivos dos veces.
 */
export function detectFolders(options: DetectOptions = {}): DetectedFolder[] {
  const home = options.home ?? homedir();
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const candidates: DetectedFolder[] = [];

  if (platform === "linux") {
    const xdg = xdgFolders(home);
    candidates.push(
      { path: xdg.get("DOCUMENTS") ?? join(home, "Documents"), label: "Documentos" },
      { path: xdg.get("DESKTOP") ?? join(home, "Desktop"), label: "Escritorio" },
      { path: xdg.get("DOWNLOAD") ?? join(home, "Downloads"), label: "Descargas" },
    );
  } else {
    candidates.push(
      { path: join(home, "Documents"), label: "Documentos" },
      { path: join(home, "Desktop"), label: "Escritorio" },
      { path: join(home, "Downloads"), label: "Descargas" },
    );
  }
  for (const variable of ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"]) {
    const value = env[variable];
    if (value) candidates.push({ path: value, label: "OneDrive" });
  }

  const real: DetectedFolder[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (!existsSync(candidate.path) || !isDirectory(candidate.path)) continue;
    let path: string;
    try {
      path = realpathSync(candidate.path);
    } catch {
      continue;
    }
    if (path === realpathSync(home) || seen.has(path)) continue;
    seen.add(path);
    real.push({ path, label: candidate.label });
  }
  return real.filter(
    (folder) => !real.some((other) => other !== folder && folder.path.startsWith(other.path + sep)),
  );
}
