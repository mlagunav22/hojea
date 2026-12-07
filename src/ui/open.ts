import { spawn } from "node:child_process";
import { dirname } from "node:path";

export type OpenMode = "file" | "folder";

export const OPEN_MODES: readonly OpenMode[] = ["file", "folder"];

interface Launch {
  command: string;
  args: string[];
  verbatim?: boolean;
}

/**
 * Decide qué programa del sistema abre un archivo o lo muestra en su carpeta.
 * Nunca pasa por un shell: la ruta viaja como argumento, no como texto de un comando.
 */
export function launchFor(path: string, mode: OpenMode, platform: NodeJS.Platform = process.platform): Launch {
  if (platform === "win32") {
    // Los nombres de archivo de Windows no pueden contener comillas, así que ir entre comillas es seguro.
    return mode === "file"
      ? { command: "explorer.exe", args: [path] }
      : { command: "explorer.exe", args: [`/select,"${path}"`], verbatim: true };
  }
  if (platform === "darwin") {
    return { command: "open", args: mode === "file" ? [path] : ["-R", path] };
  }
  return { command: "xdg-open", args: [mode === "file" ? path : dirname(path)] };
}

export function systemOpen(path: string, mode: OpenMode): Promise<void> {
  const { command, args, verbatim } = launchFor(path, mode);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: "ignore",
      detached: true,
      windowsVerbatimArguments: verbatim,
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}
