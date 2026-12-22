import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  HISTORY_LIMIT,
  addSaved,
  clearHistory,
  deleteSaved,
  historyEnabled,
  listHistory,
  listSaved,
  normalizeSpec,
  openDb,
  recordHistory,
  renameSaved,
  setHistoryEnabled,
  type Db,
} from "../src/index.js";
import { startUiServer } from "../src/ui/server.js";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

const spec = (query: string, extra: object = {}) => ({ query, type: "all", date: "", size: "", folder: null, ...extra });

describe("normalizeSpec", () => {
  it("acepta una búsqueda con filtros y rellena lo que falta", () => {
    expect(normalizeSpec({ query: "  informe -borrador " })).toEqual(spec("informe -borrador"));
    expect(normalizeSpec({ query: "a", type: "word", date: "week", size: "large", folder: "/docs" })).toEqual(
      spec("a", { type: "word", date: "week", size: "large", folder: "/docs" }),
    );
  });

  it("rechaza lo que no es una búsqueda razonable", () => {
    expect(normalizeSpec(null)).toBeNull();
    expect(normalizeSpec({ query: "   " })).toBeNull();
    expect(normalizeSpec({ query: "x".repeat(501) })).toBeNull();
    expect(normalizeSpec({ query: "a", type: 5 })).toBeNull();
    expect(normalizeSpec({ query: "a", type: "<script>" })).toBeNull();
    expect(normalizeSpec({ query: "a", folder: "" })).toBeNull();
    expect(normalizeSpec({ query: "a", folder: 3 })).toBeNull();
  });
});

describe("búsquedas guardadas", () => {
  it("guarda con nombre y filtros, y las devuelve en orden", () => {
    const first = addSaved(db, "  Informes   de ventas ", spec("informe ventas", { type: "word", folder: "/docs" }));
    const second = addSaved(db, "Facturas", spec("factura OR recibo"));
    expect(first).toMatchObject({ name: "Informes de ventas", query: "informe ventas", type: "word", folder: "/docs" });
    expect(listSaved(db).map((item) => item.name)).toEqual(["Informes de ventas", "Facturas"]);
    expect(listSaved(db)[1]).toMatchObject({ id: second!.id, query: "factura OR recibo", type: "all", folder: null });
  });

  it("rechaza nombres o búsquedas no válidos", () => {
    expect(addSaved(db, "", spec("a"))).toBeNull();
    expect(addSaved(db, "x".repeat(81), spec("a"))).toBeNull();
    expect(addSaved(db, "ok", { query: "" })).toBeNull();
    expect(addSaved(db, 5, spec("a"))).toBeNull();
    expect(listSaved(db)).toEqual([]);
  });

  it("se pueden renombrar y eliminar", () => {
    const saved = addSaved(db, "Viejo", spec("a"))!;
    expect(renameSaved(db, saved.id, "Nuevo nombre")).toBe(true);
    expect(listSaved(db)[0].name).toBe("Nuevo nombre");
    expect(renameSaved(db, saved.id, "  ")).toBe(false);
    expect(renameSaved(db, 9999, "x")).toBe(false);
    expect(deleteSaved(db, saved.id)).toBe(true);
    expect(deleteSaved(db, saved.id)).toBe(false);
    expect(listSaved(db)).toEqual([]);
  });

  it("tiene un límite de 100", () => {
    for (let i = 0; i < 100; i++) expect(addSaved(db, `b${i}`, spec(`q${i}`))).not.toBeNull();
    expect(addSaved(db, "una más", spec("extra"))).toBeNull();
  });
});

describe("historial", () => {
  it("guarda lo más reciente primero y no repite búsquedas seguidas", () => {
    recordHistory(db, spec("uno"));
    recordHistory(db, spec("dos"));
    recordHistory(db, spec("dos"));
    recordHistory(db, spec("dos", { type: "pdf" }));
    recordHistory(db, spec("uno"));
    expect(listHistory(db).map((entry) => `${entry.query}:${entry.type}`)).toEqual(["uno:all", "dos:pdf", "dos:all", "uno:all"]);
  });

  it("conserva como mucho 20", () => {
    for (let i = 0; i < 30; i++) recordHistory(db, spec(`consulta ${i}`));
    const history = listHistory(db);
    expect(history).toHaveLength(HISTORY_LIMIT);
    expect(history[0].query).toBe("consulta 29");
    expect(history.at(-1)!.query).toBe("consulta 10");
  });

  it("se puede vaciar y desactivar", () => {
    recordHistory(db, spec("a"));
    expect(clearHistory(db)).toBe(1);
    expect(listHistory(db)).toEqual([]);
    expect(historyEnabled(db)).toBe(true);
    setHistoryEnabled(db, false);
    expect(recordHistory(db, spec("b"))).toBe(false);
    expect(listHistory(db)).toEqual([]);
    setHistoryEnabled(db, true);
    expect(recordHistory(db, spec("c"))).toBe(true);
    expect(recordHistory(db, { query: "" })).toBe(false);
  });
});

describe("API de búsquedas", () => {
  it("guarda, renombra, borra y gestiona el historial por HTTP", async () => {
    const server = await startUiServer({ db });
    const call = async (method: string, path: string, body?: object) => {
      const response = await fetch(new URL(path, server.url), {
        method,
        headers: { "x-hojea-token": server.token, "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: response.status, data: (await response.json()) as Record<string, any> };
    };
    try {
      const saved = await call("POST", "/api/searches/save", { name: "Mi búsqueda", spec: spec("jirafas", { date: "month" }) });
      expect(saved.status).toBe(200);
      expect((await call("POST", "/api/searches/save", { name: "", spec: spec("a") })).status).toBe(400);
      expect((await call("POST", "/api/searches/rename", { id: saved.data.id, name: "Otra" })).status).toBe(200);
      expect((await call("POST", "/api/searches/rename", { id: 999, name: "Otra" })).status).toBe(404);
      expect((await call("POST", "/api/searches/history", { spec: spec("jirafas") })).data).toEqual({ recorded: true });
      expect((await call("POST", "/api/searches/history", { spec: { query: "" } })).data).toEqual({ recorded: false });
      let list = (await call("GET", "/api/searches")).data;
      expect(list.saved).toHaveLength(1);
      expect(list.saved[0]).toMatchObject({ name: "Otra", query: "jirafas", date: "month" });
      expect(list.history).toHaveLength(1);
      expect(list.historyEnabled).toBe(true);
      expect((await call("POST", "/api/searches/history/enabled", { enabled: "sí" })).status).toBe(400);
      expect((await call("POST", "/api/searches/history/enabled", { enabled: false })).data).toEqual({ historyEnabled: false });
      expect((await call("POST", "/api/searches/history", { spec: spec("otra") })).data).toEqual({ recorded: false });
      expect((await call("POST", "/api/searches/history/clear", {})).data).toEqual({ removed: 1 });
      expect((await call("POST", "/api/searches/delete", { id: saved.data.id })).status).toBe(200);
      list = (await call("GET", "/api/searches")).data;
      expect(list).toEqual({ saved: [], history: [], historyEnabled: false });
      expect((await call("POST", "/api/searches/nada", {})).status).toBe(404);
    } finally {
      await server.close();
    }
  });
});
