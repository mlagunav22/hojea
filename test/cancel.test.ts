import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { indexFolder, openDb, search, stats, type Db } from "../src/index.js";
import { startUiServer, type UiServer } from "../src/ui/server.js";

let folder: string;
let db: Db;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "hojea-cancelar-"));
  db = openDb(":memory:");
});

afterEach(() => {
  db.close();
  rmSync(folder, { recursive: true, force: true });
});

function makeFiles(count: number): void {
  for (let i = 0; i < count; i++) writeFileSync(join(folder, `doc-${String(i).padStart(4, "0")}.txt`), `documento número ${i} sobre jirafas`);
}

describe("cancelar el indexado", () => {
  it("se detiene entre archivos, conserva lo indexado y avisa de que se canceló", async () => {
    makeFiles(40);
    const controller = new AbortController();
    const started: string[] = [];
    const report = await indexFolder(db, folder, {
      signal: controller.signal,
      onStart: (path) => started.push(path),
      onFile: () => {
        if (started.length === 5) controller.abort();
      },
    });
    expect(report.cancelled).toBe(true);
    expect(report.scanned).toBe(5);
    expect(report.removed).toBe(0);
    expect(stats(db).files).toBe(5);
    expect(search(db, "jirafas").length).toBe(5);
  });

  it("al volver a indexar continúa donde se quedó", async () => {
    makeFiles(40);
    const controller = new AbortController();
    await indexFolder(db, folder, { signal: controller.signal, onFile: () => controller.abort() });
    expect(stats(db).files).toBe(1);
    const again = await indexFolder(db, folder);
    expect(again.cancelled).toBeUndefined();
    expect(again).toMatchObject({ scanned: 40, unchanged: 1, added: 39, removed: 0 });
    expect(stats(db).files).toBe(40);
  });

  it("cancelado, no borra del índice archivos que no llegó a revisar", async () => {
    makeFiles(10);
    await indexFolder(db, folder);
    unlinkSync(join(folder, "doc-0009.txt"));
    const controller = new AbortController();
    controller.abort();
    const report = await indexFolder(db, folder, { signal: controller.signal });
    expect(report).toMatchObject({ cancelled: true, scanned: 0, removed: 0 });
    expect(stats(db).files).toBe(10);
    // Un indexado completo sí limpia lo que ya no existe.
    expect((await indexFolder(db, folder)).removed).toBe(1);
    expect(stats(db).files).toBe(9);
  });
});

describe("cancelar desde la interfaz", () => {
  let server: UiServer;
  const call = (path: string, init: RequestInit = {}) =>
    fetch(new URL(path, server.url), {
      ...init,
      headers: { "x-hojea-token": server.token, "content-type": "application/json", ...(init.headers ?? {}) },
    });

  beforeEach(async () => {
    server = await startUiServer({ db });
  });
  afterEach(async () => {
    await server.close();
  });

  it("no hay nada que cancelar si no se está indexando", async () => {
    const response = await call("/api/index/cancel", { method: "POST", body: "{}" });
    expect(response.status).toBe(409);
  });

  it("informa del avance y cancela a mitad", async () => {
    makeFiles(4000);
    const indexing = call("/api/index", { method: "POST", body: JSON.stringify({ folder }) });
    let progress: { scanned: number; current: string; folder: string } | null = null;
    for (let i = 0; i < 2000 && !progress?.scanned; i++) {
      progress = ((await (await call("/api/stats")).json()) as { progress: typeof progress }).progress;
      if (!progress?.scanned) await new Promise((resolve) => setTimeout(resolve, 2));
    }
    expect(progress?.scanned).toBeGreaterThan(0);
    expect(progress?.folder).toBe(folder);
    expect(progress?.current).toContain("doc-");
    const cancel = await call("/api/index/cancel", { method: "POST", body: "{}" });
    expect(await cancel.json()).toEqual({ cancelling: true });
    const report = (await (await indexing).json()) as { cancelled: boolean; scanned: number };
    expect(report.cancelled).toBe(true);
    expect(report.scanned).toBeLessThan(4000);
    expect(stats(db).files).toBe(report.scanned);
    // Ya libre: se puede volver a indexar y completa.
    const full = (await (await call("/api/index", { method: "POST", body: JSON.stringify({ folder }) })).json()) as { scanned: number; cancelled: boolean };
    expect(full.cancelled).toBe(false);
    expect(full.scanned).toBe(4000);
  }, 60_000);
});
