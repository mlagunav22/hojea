import { app, BrowserWindow, Menu, shell } from "electron";
import { openDb } from "../index/db.js";
import { stats } from "../index/search.js";
import { terminateOcr } from "../extractors/ocr.js";
import { startUiServer, type UiServer } from "../ui/server.js";
import { createWatcher } from "../watch.js";

// Un AppImage no puede llevar el ayudante SUID del sandbox de Chromium, y Ubuntu reciente bloquea el alternativo.
// La ventana solo carga la página local de Hojea, así que ahí se arranca sin ese sandbox del sistema.
if (process.platform === "linux" && process.env.APPIMAGE) app.commandLine.appendSwitch("no-sandbox");

// La ventana es la misma página que `hojea ui`, servida en 127.0.0.1 desde este proceso.
const db = openDb();
const watcher = createWatcher(db);
let server: UiServer | null = null;
let window: BrowserWindow | null = null;

async function createWindow(): Promise<void> {
  if (!server) {
    for (const { root } of stats(db).roots) watcher.add(root);
    server = await startUiServer({
      db,
      watching: () => watcher.roots(),
      onIndexed: (root) => void watcher.add(root),
      onForgotten: (root) => watcher.remove(root),
    });
  }
  const origin = new URL(server.url).origin;

  window = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 520,
    minHeight: 420,
    title: "Hojea",
    backgroundColor: "#14161a",
    autoHideMenuBar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  window.on("closed", () => (window = null));

  // Solo se navega dentro de la propia página; cualquier enlace externo va al navegador del sistema.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault();
  });

  await window.loadURL(server.url);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    await createWindow();
    app.on("activate", () => {
      if (!window) void createWindow();
    });
  });

  app.on("window-all-closed", () => app.quit());

  let closing = false;
  app.on("before-quit", (event) => {
    if (closing) return;
    closing = true;
    event.preventDefault();
    void (async () => {
      await server?.close();
      await watcher.close();
      await terminateOcr();
      db.close();
      app.quit();
    })();
  });
}
