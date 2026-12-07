const MARK_START = "\u0001";
const MARK_END = "\u0002";
const token = document.querySelector('meta[name="peek-token"]').content;

const FILTERS = [
  { id: "all", label: "Todo", ext: [] },
  { id: "word", label: "Word", ext: ["docx", "doc", "odt"] },
  { id: "excel", label: "Excel", ext: ["xlsx", "xls", "ods"] },
  { id: "powerpoint", label: "PowerPoint", ext: ["pptx", "ppt", "odp"] },
  { id: "pdf", label: "PDF", ext: ["pdf"] },
  { id: "mail", label: "Correo", ext: ["eml", "msg"] },
  { id: "archive", label: "Zip", ext: ["zip"] },
  { id: "image", label: "Imágenes", ext: ["png", "jpg", "jpeg", "webp", "bmp", "gif", "tif", "tiff"] },
  { id: "text", label: "Texto", ext: ["txt", "md", "csv", "log", "json", "html", "htm"] },
];

const MB = 1024 * 1024;
const DAY = 24 * 60 * 60 * 1000;
const SIZES = {
  small: { maxSize: MB - 1 },
  medium: { minSize: MB, maxSize: 10 * MB },
  large: { minSize: 10 * MB + 1 },
};

function dateBound(kind) {
  const now = new Date();
  if (kind === "today") return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (kind === "week") return now.getTime() - 7 * DAY;
  if (kind === "month") return new Date(now.getFullYear(), now.getMonth() - 1, now.getDate()).getTime();
  if (kind === "year") return new Date(now.getFullYear() - 1, now.getMonth(), now.getDate()).getTime();
  return undefined;
}

const $ = (id) => document.getElementById(id);
const els = {
  form: $("search-form"),
  q: $("q"),
  filters: $("filters"),
  fDate: $("f-date"),
  fFolder: $("f-folder"),
  fSize: $("f-size"),
  fClear: $("f-clear"),
  summary: $("summary"),
  results: $("results"),
  empty: $("empty"),
  stats: $("stats"),
  openIndex: $("open-index"),
  dialog: $("index-dialog"),
  indexForm: $("index-form"),
  folder: $("folder"),
  detected: $("detected"),
  runDetected: $("run-detected"),
  ocr: $("ocr"),
  runIndex: $("run-index"),
  closeIndex: $("close-index"),
  indexStatus: $("index-status"),
  roots: $("roots"),
  toast: $("toast"),
  pv: $("preview-dialog"),
  pvName: $("pv-name"),
  pvPath: $("pv-path"),
  pvCount: $("pv-count"),
  pvNote: $("pv-note"),
  pvText: $("pv-text"),
  pvPrev: $("pv-prev"),
  pvNext: $("pv-next"),
};

let activeFilter = "all";
let indexedFiles = 0;
let searchTimer = null;
let controller = null;
let requestId = 0;

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "x-peek-token": token, ...(options.headers ?? {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? `Error ${response.status}`);
  return data;
}

const number = new Intl.NumberFormat("es-ES");

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}

function formatDate(ms) {
  return new Date(ms).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" });
}

function folderOf(path) {
  const cut = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  return cut > 0 ? path.slice(0, cut) : path;
}

function kindOf(ext) {
  const clean = ext.replace(".", "").toLowerCase();
  return FILTERS.find((filter) => filter.ext.includes(clean))?.id ?? "text";
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderSnippet(snippet) {
  const paragraph = el("p", "snippet");
  const clean = snippet.replace(/\s+/g, " ").trim();
  if (!clean) {
    paragraph.classList.add("muted");
    paragraph.textContent = "Coincide con el nombre o la carpeta del archivo";
    return paragraph;
  }
  let open = false;
  for (const part of clean.split(/([\u0001\u0002])/)) {
    if (part === MARK_START) open = true;
    else if (part === MARK_END) open = false;
    else if (part) paragraph.append(open ? el("mark", "", part) : document.createTextNode(part));
  }
  return paragraph;
}

let toastTimer = null;
function showToast(text) {
  els.toast.textContent = text;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (els.toast.hidden = true), 4000);
}

async function openHit(hit, mode) {
  try {
    await api("/api/open", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: hit.path, mode }),
    });
  } catch (error) {
    showToast(error.message);
  }
}

let previewMarks = [];
let previewIndex = -1;
let previewHit = null;

function goToMatch(index) {
  if (!previewMarks.length) return;
  previewMarks[previewIndex]?.classList.remove("current");
  previewIndex = (index + previewMarks.length) % previewMarks.length;
  const mark = previewMarks[previewIndex];
  mark.classList.add("current");
  mark.scrollIntoView({ block: "center" });
  els.pvCount.textContent = `Coincidencia ${previewIndex + 1} de ${number.format(previewMarks.length)}`;
}

function renderPreviewText(preview) {
  const nodes = [];
  if (preview.cutStart) nodes.push(el("span", "cut", "… el documento sigue más arriba …"));
  let open = false;
  for (const part of preview.text.split(/([\u0001\u0002])/)) {
    if (part === MARK_START) open = true;
    else if (part === MARK_END) open = false;
    else if (part) nodes.push(open ? el("mark", "", part) : document.createTextNode(part));
  }
  if (preview.cutEnd) nodes.push(el("span", "cut", "… el documento sigue más abajo …"));
  els.pvText.replaceChildren(...nodes);
  previewMarks = [...els.pvText.querySelectorAll("mark")];
  previewIndex = -1;
}

async function openPreview(hit) {
  previewHit = hit;
  els.pvName.textContent = hit.name;
  els.pvPath.textContent = hit.path;
  els.pvText.replaceChildren(document.createTextNode("Cargando…"));
  els.pvCount.textContent = "";
  els.pvNote.hidden = true;
  if (!els.pv.open) els.pv.showModal();
  try {
    const params = new URLSearchParams({ path: hit.path, q: els.q.value.trim() });
    const preview = await api(`/api/preview?${params}`);
    if (previewHit !== hit) return;
    renderPreviewText(preview);
    const note = !preview.text.trim()
      ? preview.error
        ? `No se pudo leer este archivo al indexarlo: ${preview.error}`
        : preview.needsOcr
          ? "Este archivo es una imagen sin texto leído. Indexa su carpeta con la casilla de OCR para poder verlo aquí."
          : "Peek no ha guardado texto de este archivo: solo se encuentra por su nombre."
      : "";
    els.pvNote.textContent = note;
    els.pvNote.hidden = !note;
    if (!preview.text.trim()) els.pvText.replaceChildren();
    els.pvPrev.disabled = els.pvNext.disabled = !previewMarks.length;
    if (previewMarks.length) goToMatch(0);
    else els.pvCount.textContent = els.q.value.trim() && preview.text.trim() ? "Sin coincidencias en el contenido" : "";
    els.pvText.scrollTop = previewMarks.length ? els.pvText.scrollTop : 0;
    els.pvText.focus({ preventScroll: true });
  } catch (error) {
    els.pvText.replaceChildren();
    els.pvNote.textContent = error.message;
    els.pvNote.hidden = false;
  }
}

function actionButton(label, onClick) {
  const button = el("button", "action", label);
  button.type = "button";
  button.addEventListener("click", onClick);
  return button;
}

function renderHit(hit) {
  const item = el("li", "result");
  const head = el("div", "result-head");
  head.append(el("span", `badge ${kindOf(hit.ext)}`, hit.ext.replace(".", "")));
  const name = el("button", "result-name", hit.name);
  name.type = "button";
  name.title = "Ver una vista previa";
  name.addEventListener("click", () => openPreview(hit));
  head.append(name);
  const copy = actionButton("Copiar ruta", async () => {
    try {
      await navigator.clipboard.writeText(hit.path);
      copy.textContent = "Copiada";
    } catch {
      copy.textContent = "No se pudo";
    }
    setTimeout(() => (copy.textContent = "Copiar ruta"), 1500);
  });
  const actions = el("div", "actions-row");
  actions.append(
    actionButton("Vista previa", () => openPreview(hit)),
    actionButton("Abrir", () => openHit(hit, "file")),
    actionButton("Mostrar en carpeta", () => openHit(hit, "folder")),
    copy,
  );
  head.append(actions);
  item.append(head);
  item.append(el("p", "result-path", folderOf(hit.path)));
  item.append(renderSnippet(hit.snippet));
  item.append(el("p", "meta", `${formatSize(hit.size)} · modificado ${formatDate(hit.mtimeMs)}`));
  return item;
}

function showEmpty(title, lines, withButton = false) {
  els.empty.replaceChildren(el("h2", "", title), ...lines.map((line) => el("p", "", line)));
  if (withButton) {
    const all = el("button", "btn primary", "Indexar mi equipo");
    all.type = "button";
    all.addEventListener("click", indexMyComputer);
    const one = el("button", "btn ghost", "Elegir carpetas");
    one.type = "button";
    one.addEventListener("click", openIndexDialog);
    els.empty.append(all, one);
  }
  els.empty.hidden = false;
}

function currentExtensions() {
  return FILTERS.find((filter) => filter.id === activeFilter).ext;
}

async function runSearch() {
  const query = els.q.value.trim();
  els.fClear.hidden = !(els.fDate.value || els.fFolder.value || els.fSize.value);
  controller?.abort();
  els.empty.hidden = true;
  if (!query) {
    els.results.replaceChildren();
    els.summary.textContent = "";
    if (indexedFiles === 0) {
      showEmpty("Aún no hay nada indexado", ["Peek puede indexar tus carpetas de Documentos, Escritorio, Descargas y OneDrive, o las que elijas, y podrás buscar por lo que hay dentro."], true);
    } else {
      showEmpty("¿Qué estás buscando?", ["Escribe una palabra o una frase entre comillas y Peek la encontrará dentro de tus archivos, aunque no esté en el nombre."]);
    }
    return;
  }
  controller = new AbortController();
  const mine = ++requestId;
  const params = new URLSearchParams({ q: query, limit: "50" });
  if (currentExtensions().length) params.set("ext", currentExtensions().join(","));
  const after = dateBound(els.fDate.value);
  if (after !== undefined) params.set("after", String(after));
  if (els.fFolder.value) params.set("folder", els.fFolder.value);
  const size = SIZES[els.fSize.value];
  if (size?.minSize !== undefined) params.set("minSize", String(size.minSize));
  if (size?.maxSize !== undefined) params.set("maxSize", String(size.maxSize));
  try {
    const data = await api(`/api/search?${params}`, { signal: controller.signal });
    if (mine !== requestId) return;
    els.results.replaceChildren(...data.hits.map(renderHit));
    if (data.hits.length) {
      els.empty.hidden = true;
      const fixes = (data.corrections ?? []).map((fix) => `«${fix.from}» → ${fix.to.map((word) => `«${word}»`).join(", ")}`);
      els.summary.textContent =
        `${number.format(data.hits.length)} resultado${data.hits.length === 1 ? "" : "s"} · ${data.tookMs} ms` +
        (fixes.length ? ` · Sin coincidencias exactas; se muestra: ${fixes.join("; ")}` : "");
    } else {
      els.summary.textContent = "";
      showEmpty("Sin resultados", [`No hay documentos con «${query}».`, "Prueba con menos palabras o quita los filtros."]);
    }
  } catch (error) {
    if (error.name === "AbortError") return;
    els.summary.textContent = `No se pudo buscar: ${error.message}`;
  }
}

function scheduleSearch() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearch, 160);
}

function renderFilters() {
  els.filters.replaceChildren(
    ...FILTERS.map((filter) => {
      const chip = el("button", "chip", filter.label);
      chip.type = "button";
      chip.setAttribute("aria-pressed", String(filter.id === activeFilter));
      chip.addEventListener("click", () => {
        activeFilter = filter.id;
        renderFilters();
        runSearch();
      });
      return chip;
    }),
  );
}

async function loadStats() {
  const info = await api("/api/stats");
  indexedFiles = info.files;
  if (!els.dialog.open) els.ocr.checked = Boolean(info.ocr);
  els.stats.textContent = info.files
    ? `${number.format(info.files)} archivos indexados${info.failed ? ` · ${info.failed} con error` : ""}${info.watching?.length ? " · al día" : ""}`
    : "";
  const chosen = els.fFolder.value;
  els.fFolder.replaceChildren(
    new Option("Todas las carpetas", ""),
    ...info.roots.map((root) => new Option(root.root, root.root)),
  );
  els.fFolder.value = info.roots.some((root) => root.root === chosen) ? chosen : "";
  els.roots.replaceChildren(
    ...(info.roots.length
      ? info.roots.map((root) => {
          const row = el("li");
          const watched = info.watching?.includes(root.root) ? " · vigilada" : "";
          row.append(el("span", "", root.root + watched), el("span", "", number.format(root.files)));
          return row;
        })
      : [el("li", "", "Todavía ninguna")]),
  );
}

function setStatus(text, kind = "") {
  els.indexStatus.textContent = text;
  els.indexStatus.className = `status ${kind}`.trim();
}

let detectedFolders = [];

async function loadDetected() {
  const data = await api("/api/folders");
  detectedFolders = data.folders;
  els.detected.replaceChildren(
    ...(detectedFolders.length
      ? detectedFolders.map((folder) => {
          const row = el("li");
          const label = el("label");
          const box = el("input");
          box.type = "checkbox";
          box.value = folder.path;
          box.checked = !folder.indexed;
          label.append(box, el("strong", "", folder.label), el("span", "path", folder.path));
          if (folder.indexed) label.append(el("span", "tag", "ya indexada"));
          row.append(label);
          return row;
        })
      : [el("li", "", "No he encontrado carpetas habituales; indica una a mano.")]),
  );
  els.runDetected.disabled = !detectedFolders.length;
}

function openIndexDialog() {
  setStatus("");
  loadStats().catch(() => {});
  loadDetected().catch(() => {});
  if (!els.dialog.open) els.dialog.showModal();
}

function setBusy(busy) {
  els.runIndex.disabled = busy;
  els.runDetected.disabled = busy || !detectedFolders.length;
}

async function runIndexing(payload) {
  setBusy(true);
  setStatus("Indexando… puede tardar un poco si hay muchos archivos.");
  const poll = setInterval(async () => {
    try {
      const info = await api("/api/stats");
      if (info.progress) {
        const where = info.progress.count > 1 ? ` (carpeta ${info.progress.index} de ${info.progress.count})` : "";
        setStatus(`Indexando${where}: ${number.format(info.progress.scanned)} archivos revisados…`);
      }
    } catch {
      // Si falla una consulta de progreso, la siguiente lo recupera.
    }
  }, 700);
  try {
    const report = await api("/api/index", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...payload, ocr: els.ocr.checked }),
    });
    setStatus(
      `Listo: ${number.format(report.scanned)} archivos revisados, ${number.format(report.added)} nuevos, ${number.format(report.updated)} actualizados, ${report.failed} con error.`,
      "ok",
    );
    await loadStats();
    await loadDetected();
    runSearch();
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    clearInterval(poll);
    setBusy(false);
  }
}

async function indexMyComputer() {
  openIndexDialog();
  try {
    await loadDetected();
  } catch (error) {
    setStatus(error.message, "error");
    return;
  }
  const pending = detectedFolders.filter((folder) => !folder.indexed).map((folder) => folder.path);
  if (!pending.length) {
    setStatus(detectedFolders.length ? "Las carpetas habituales ya están indexadas." : "No he encontrado carpetas habituales; indica una a mano.");
    return;
  }
  await runIndexing({ folders: pending });
}

els.form.addEventListener("submit", (event) => {
  event.preventDefault();
  clearTimeout(searchTimer);
  runSearch();
});
els.q.addEventListener("input", scheduleSearch);
$("pv-close").addEventListener("click", () => els.pv.close());
$("pv-open").addEventListener("click", () => previewHit && openHit(previewHit, "file"));
$("pv-folder").addEventListener("click", () => previewHit && openHit(previewHit, "folder"));
els.pvPrev.addEventListener("click", () => goToMatch(previewIndex - 1));
els.pvNext.addEventListener("click", () => goToMatch(previewIndex + 1));
els.pv.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && event.target === els.pvText) {
    event.preventDefault();
    goToMatch(previewIndex + (event.shiftKey ? -1 : 1));
  }
});
els.pv.addEventListener("close", () => (previewHit = null));
for (const select of [els.fDate, els.fFolder, els.fSize]) select.addEventListener("change", runSearch);
els.fClear.addEventListener("click", () => {
  els.fDate.value = "";
  els.fFolder.value = "";
  els.fSize.value = "";
  runSearch();
});
els.openIndex.addEventListener("click", openIndexDialog);
els.closeIndex.addEventListener("click", () => els.dialog.close());

els.indexForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!els.folder.value.trim()) {
    setStatus("Escribe la ruta de una carpeta, o marca arriba las que quieras.", "error");
    return;
  }
  runIndexing({ folder: els.folder.value });
});

els.runDetected.addEventListener("click", () => {
  const chosen = [...els.detected.querySelectorAll("input:checked")].map((box) => box.value);
  if (!chosen.length) {
    setStatus("Marca al menos una carpeta.", "error");
    return;
  }
  runIndexing({ folders: chosen });
});

document.addEventListener("keydown", (event) => {
  const typing = ["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName);
  if (event.key === "/" && !typing && !els.dialog.open) {
    event.preventDefault();
    els.q.focus();
    els.q.select();
  } else if (event.key === "Escape" && document.activeElement === els.q && els.q.value) {
    els.q.value = "";
    runSearch();
  }
});

renderFilters();
loadStats()
  .then(runSearch)
  .catch((error) => {
    els.summary.textContent = `No se pudo conectar con Peek: ${error.message}`;
  });
