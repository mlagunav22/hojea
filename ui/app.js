const MARK_START = "\u0001";
const MARK_END = "\u0002";
const token = document.querySelector('meta[name="hojea-token"]').content;

const FILTERS = [
  { id: "all", label: "Todo", ext: [] },
  { id: "word", label: "Word", ext: ["docx", "doc", "odt", "rtf"] },
  { id: "excel", label: "Excel", ext: ["xlsx", "xls", "ods"] },
  { id: "powerpoint", label: "PowerPoint", ext: ["pptx", "ppt", "odp"] },
  { id: "pdf", label: "PDF", ext: ["pdf"] },
  { id: "book", label: "Libros", ext: ["epub"] },
  { id: "mail", label: "Correo", ext: ["eml", "msg"] },
  { id: "archive", label: "Zip", ext: ["zip"] },
  { id: "image", label: "Imágenes", ext: ["png", "jpg", "jpeg", "webp", "bmp", "gif", "tif", "tiff"] },
  { id: "text", label: "Texto", ext: ["txt", "md", "csv", "log", "json", "html", "htm"] },
];

const KIND_NAMES = {
  word: "Word", excel: "Excel", powerpoint: "PowerPoint", pdf: "PDF", book: "Libro", mail: "Correo",
  archive: "Zip", image: "Imagen", text: "Texto",
};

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
  shell: $("shell"),
  form: $("search-form"),
  q: $("q"),
  filtersBtn: $("filters-btn"),
  filtersPop: $("filters-pop"),
  helpBtn: $("help-btn"),
  helpPop: $("help-pop"),
  filtersCount: $("filters-count"),
  typeChips: $("type-chips"),
  fDate: $("f-date"),
  fSize: $("f-size"),
  fClear: $("f-clear"),
  active: $("active-filters"),
  togglePreview: $("toggle-preview"),
  openSettings: $("open-settings"),
  addFolders: $("add-folders"),
  tree: $("tree"),
  stats: $("stats"),
  crumbs: $("crumbs"),
  summary: $("summary"),
  head: document.querySelector(".list-head"),
  rows: $("rows"),
  empty: $("empty"),
  menu: $("menu"),
  toast: $("toast"),
  dialog: $("index-dialog"),
  indexForm: $("index-form"),
  folder: $("folder"),
  detected: $("detected"),
  runDetected: $("run-detected"),
  ocr: $("ocr"),
  runIndex: $("run-index"),
  settings: $("settings-dialog"),
  sTheme: $("s-theme"),
  sDensity: $("s-density"),
  sPreview: $("s-preview"),
  sLimit: $("s-limit"),
  sTypos: $("s-typos"),
  sOcr: $("s-ocr"),
  sDev: $("s-dev"),
  sRoots: $("s-roots"),
  sAdd: $("s-add"),
  sReindex: $("s-reindex"),
  sClear: $("s-clear"),
  sStatus: $("s-status"),
  sAbout: $("s-about"),
  sClose: $("s-close"),
  closeIndex: $("close-index"),
  indexStatus: $("index-status"),
  indexProgress: $("index-progress"),
  historyPop: $("history-pop"),
  saveBtn: $("save-btn"),
  savePop: $("save-pop"),
  saveName: $("save-name"),
  saveDetail: $("save-detail"),
  saveOk: $("save-ok"),
  saveCancel: $("save-cancel"),
  savedSection: $("saved-section"),
  savedList: $("saved-list"),
  sHistory: $("s-history"),
  sHistoryN: $("s-history-n"),
  sHistoryClear: $("s-history-clear"),
  sProgress: $("s-progress"),
  roots: $("roots"),
  pvEmpty: $("pv-empty"),
  pvBody: $("pv-body"),
  pvBadge: $("pv-badge"),
  pvName: $("pv-name"),
  pvPath: $("pv-path"),
  pvMeta: $("pv-meta"),
  pvCount: $("pv-count"),
  pvNote: $("pv-note"),
  pvText: $("pv-text"),
  pvPrev: $("pv-prev"),
  pvNext: $("pv-next"),
  pvOpen: $("pv-open"),
  pvFolder: $("pv-folder"),
};

const number = new Intl.NumberFormat("es-ES");

const state = {
  folder: null, // null = todo el índice
  scopeAll: false, // buscar en todo el índice aunque haya una carpeta elegida
  items: [],
  selected: null, // { path, kind, ... }
  previewOn: true,
  browseSort: { key: "name", desc: false },
  searchSort: null, // null = por relevancia
  filter: "all",
  roots: [],
  children: new Map(), // ruta → subcarpetas ya cargadas
  expanded: new Set(),
  indexedFiles: 0,
};

let searchTimer = null;
let controller = null;
let requestId = 0;

/* ---------- utilidades ---------- */

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "x-hojea-token": token, ...(options.headers ?? {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? `Error ${response.status}`);
  return data;
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}

function formatDate(ms) {
  return new Date(ms).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" });
}

function cleanExt(ext) {
  return (ext ?? "").replace(".", "").toLowerCase();
}

function kindOf(ext) {
  const clean = cleanExt(ext);
  return FILTERS.find((filter) => filter.ext.includes(clean))?.id ?? "text";
}

function sepOf(path) {
  return path.includes("\\") ? "\\" : "/";
}

function folderOf(path) {
  const cut = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  return cut > 0 ? path.slice(0, cut) : path;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const SVG_NS = "http://www.w3.org/2000/svg";
function icon(pathData, className) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  if (className) svg.setAttribute("class", className);
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", pathData);
  svg.append(path);
  return svg;
}
const FOLDER_PATH = "M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z";
const HOME_PATH = "M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10";
const CHEVRON_PATH = "M9 6l6 6-6 6";

function button(label, onClick, className = "action") {
  const node = el("button", className, label);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

function remember(key, value) {
  try {
    localStorage.setItem(`hojea.${key}`, String(value));
  } catch {
    // Sin almacenamiento: simplemente no se recuerda.
  }
}

function recall(key) {
  try {
    return localStorage.getItem(`hojea.${key}`);
  } catch {
    return null;
  }
}

let toastTimer = null;
function showToast(text) {
  els.toast.textContent = text;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (els.toast.hidden = true), 4000);
}

function appendMarked(parent, text) {
  let open = false;
  for (const part of text.split(/([\u0001\u0002])/)) {
    if (part === MARK_START) open = true;
    else if (part === MARK_END) open = false;
    else if (part) parent.append(open ? el("mark", "", part) : document.createTextNode(part));
  }
}

function renderSnippet(snippet) {
  const paragraph = el("p", "snippet");
  const clean = snippet.replace(/\s+/g, " ").trim();
  if (!clean) {
    paragraph.classList.add("muted");
    paragraph.textContent = "Coincide con el nombre o la carpeta del archivo";
    return paragraph;
  }
  appendMarked(paragraph, clean);
  return paragraph;
}

async function openHit(item, mode) {
  try {
    await api("/api/open", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: item.path, mode }),
    });
  } catch (error) {
    showToast(error.message);
  }
}

async function copyPath(item) {
  try {
    await navigator.clipboard.writeText(item.path);
    showToast("Ruta copiada");
  } catch {
    showToast("No se pudo copiar la ruta");
  }
}

/* ---------- filtros ---------- */

function currentExtensions() {
  return FILTERS.find((filter) => filter.id === state.filter).ext;
}

function filterCount() {
  return (state.filter !== "all" ? 1 : 0) + (els.fDate.value ? 1 : 0) + (els.fSize.value ? 1 : 0);
}

function selectedLabel(select) {
  return select.options[select.selectedIndex].textContent;
}

function renderTypeChips() {
  els.typeChips.replaceChildren(
    ...FILTERS.map((filter) => {
      const chip = el("button", "chip", filter.label);
      chip.type = "button";
      chip.setAttribute("aria-pressed", String(filter.id === state.filter));
      chip.addEventListener("click", () => {
        state.filter = filter.id;
        filtersChanged();
      });
      return chip;
    }),
  );
}

function renderActiveFilters() {
  const tags = [];
  const tag = (label, clear) => {
    const node = el("span", "tag-filter");
    const remove = el("button", "", "×");
    remove.type = "button";
    remove.setAttribute("aria-label", `Quitar el filtro ${label}`);
    remove.addEventListener("click", () => {
      clear();
      filtersChanged();
    });
    node.append(document.createTextNode(label), remove);
    tags.push(node);
  };
  if (state.filter !== "all") tag(FILTERS.find((filter) => filter.id === state.filter).label, () => (state.filter = "all"));
  if (els.fDate.value) tag(selectedLabel(els.fDate), () => (els.fDate.value = ""));
  if (els.fSize.value) tag(selectedLabel(els.fSize), () => (els.fSize.value = ""));
  els.active.replaceChildren(...tags);
  els.active.hidden = !tags.length;
  const count = filterCount();
  els.filtersCount.textContent = String(count);
  els.filtersCount.hidden = !count;
}

function filtersChanged() {
  renderTypeChips();
  renderActiveFilters();
  refreshView();
}

function passesFilters(file) {
  const exts = currentExtensions();
  if (exts.length && !exts.includes(cleanExt(file.ext))) return false;
  const after = dateBound(els.fDate.value);
  if (after !== undefined && file.mtimeMs < after) return false;
  const size = SIZES[els.fSize.value];
  if (size?.minSize !== undefined && file.size < size.minSize) return false;
  if (size?.maxSize !== undefined && file.size > size.maxSize) return false;
  return true;
}

function setFiltersOpen(open) {
  els.filtersPop.hidden = !open;
  els.filtersBtn.setAttribute("aria-expanded", String(open));
}

function setHelpOpen(open) {
  els.helpPop.hidden = !open;
  els.helpBtn.setAttribute("aria-expanded", String(open));
}

/* ---------- árbol de carpetas ---------- */

function rootLabel(root) {
  return root.name || root.path;
}

function ancestorsToReveal(path) {
  const root = state.roots.find((r) => path === r.path || path.startsWith(r.path.endsWith(sepOf(path)) ? r.path : r.path + sepOf(path)));
  if (!root) return [];
  const sep = sepOf(path);
  const chain = [root.path];
  let current = root.path;
  const rest = path.slice(root.path.length).split(sep).filter(Boolean);
  for (const part of rest.slice(0, -1)) {
    current = current.endsWith(sep) ? current + part : current + sep + part;
    chain.push(current);
  }
  return chain;
}

async function loadChildren(path) {
  if (state.children.has(path)) return state.children.get(path);
  try {
    const data = await api(`/api/browse?${new URLSearchParams({ folder: path, sort: "name" })}`);
    state.children.set(path, data.folders);
    return data.folders;
  } catch {
    state.children.set(path, []);
    return [];
  }
}

async function revealFolder(path) {
  for (const ancestor of ancestorsToReveal(path)) {
    await loadChildren(ancestor);
    state.expanded.add(ancestor);
  }
}

function treeNode(folder, depth, isAll = false) {
  const item = el("li");
  item.setAttribute("role", "treeitem");
  const row = el("div", "node");
  row.style.paddingLeft = `${depth * 14}px`;
  const path = isAll ? null : folder.path;
  const selected = state.folder === path;
  row.classList.toggle("selected", selected);
  item.setAttribute("aria-selected", String(selected));

  const kids = isAll ? state.roots : state.children.get(folder.path);
  const hasKids = isAll ? state.roots.length > 0 : kids === undefined || kids.length > 0;
  const open = isAll || state.expanded.has(folder.path);
  const twisty = el("button", `twisty${hasKids && !isAll ? "" : " blank"}${open ? " open" : ""}`);
  twisty.type = "button";
  twisty.tabIndex = -1;
  twisty.setAttribute("aria-label", open ? "Contraer" : "Expandir");
  twisty.append(icon(CHEVRON_PATH));
  if (isAll) twisty.classList.add("blank");
  twisty.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleNode(folder.path);
  });

  const label = el("button", "node-label", isAll ? "Todo el índice" : rootLabel(folder));
  label.type = "button";
  label.tabIndex = -1;
  if (!isAll) label.title = folder.path;
  row.append(twisty, icon(isAll ? HOME_PATH : FOLDER_PATH, `ico${isAll ? " all" : ""}`), label);
  if (!isAll && folder.files !== undefined) row.append(el("span", "node-count", number.format(folder.files)));
  row.addEventListener("click", () => goFolder(path));
  item.append(row);

  if (hasKids) item.setAttribute("aria-expanded", String(open));
  if (!isAll && open && kids?.length) {
    const group = el("ul");
    group.setAttribute("role", "group");
    group.append(...kids.map((child) => treeNode(child, depth + 1)));
    item.append(group);
  }
  return item;
}

function renderTree() {
  const all = treeNode(null, 0, true);
  const group = el("ul");
  group.setAttribute("role", "group");
  group.append(...state.roots.map((root) => treeNode(root, 1)));
  all.append(group);
  els.tree.replaceChildren(all);
  if (!state.roots.length) els.tree.append(el("p", "tree-note", "Aún no hay carpetas indexadas."));
}

async function toggleNode(path) {
  if (state.expanded.has(path)) {
    state.expanded.delete(path);
  } else {
    await loadChildren(path);
    state.expanded.add(path);
  }
  renderTree();
}

/* ---------- ruta (migas de pan) ---------- */

function renderCrumbs() {
  const parts = [];
  const crumb = (label, path, title) => {
    const node = button(label, () => goFolder(path), "");
    if (title) node.title = title;
    parts.push(node);
  };
  crumb("Todo el índice", null);
  if (state.folder !== null) {
    const chain = [...ancestorsToReveal(state.folder), state.folder];
    const sep = sepOf(state.folder);
    chain.forEach((path, index) => {
      parts.push(el("span", "sep", "›"));
      const root = state.roots.find((r) => r.path === path);
      const label = root ? rootLabel(root) : path.slice(path.lastIndexOf(sep) + 1) || path;
      crumb(label, path, path);
      if (index === 0 && !root) return;
    });
  }
  els.crumbs.replaceChildren(...parts);
}

/* ---------- lista del centro ---------- */

function currentSort() {
  return isSearching() ? state.searchSort : state.browseSort;
}

function renderSortHeaders() {
  const sort = currentSort();
  for (const col of els.head.querySelectorAll("[data-sort]")) {
    if (sort && col.dataset.sort === sort.key) col.setAttribute("aria-sort", sort.desc ? "descending" : "ascending");
    else col.removeAttribute("aria-sort");
  }
}

function sortItems(items, sort) {
  const factor = sort.desc ? -1 : 1;
  const compareName = (a, b) => a.name.localeCompare(b.name, "es", { numeric: true, sensitivity: "base" });
  const key = {
    name: compareName,
    type: (a, b) => cleanExt(a.ext).localeCompare(cleanExt(b.ext)) || compareName(a, b),
    size: (a, b) => a.size - b.size || compareName(a, b),
    modified: (a, b) => a.mtimeMs - b.mtimeMs || compareName(a, b),
  }[sort.key];
  return [...items].sort((a, b) => factor * key(a, b));
}

function renderRow(item) {
  const row = el("li", `row ${item.kind}`);
  row.id = `row-${rowCounter++}`;
  row.dataset.path = item.path;
  row.setAttribute("role", "option");
  row.setAttribute("aria-selected", String(state.selected?.path === item.path));

  const name = el("div", "cell-name");
  const block = el("div", "name-block");
  if (item.kind === "folder") {
    name.append(icon(FOLDER_PATH, "ico"));
    block.append(el("div", "name-line", item.name));
  } else {
    name.append(el("span", `badge ${kindOf(item.ext)}`, cleanExt(item.ext) || "?"));
    block.append(el("div", "name-line", item.name));
    if (item.snippet !== undefined) {
      block.append(el("p", "name-sub", folderOf(item.path)), renderSnippet(item.snippet));
    }
  }
  name.append(block);
  row.append(name);

  if (item.kind === "folder") {
    row.append(el("span", "cell type", "Carpeta"), el("span", "cell num", `${number.format(item.files)} arch.`), el("span", "cell num", ""));
  } else {
    row.append(
      el("span", "cell type", KIND_NAMES[kindOf(item.ext)] ?? "Archivo"),
      el("span", "cell num", formatSize(item.size)),
      el("span", "cell num", formatDate(item.mtimeMs)),
    );
  }

  const more = el("button", "more", "⋮");
  more.type = "button";
  more.title = "Más opciones";
  more.setAttribute("aria-label", `Más opciones de ${item.name}`);
  more.setAttribute("aria-haspopup", "menu");
  more.addEventListener("click", (event) => {
    event.stopPropagation();
    selectItem(item);
    openMenu(item, more);
  });
  row.append(more);

  row.addEventListener("click", () => selectItem(item));
  row.addEventListener("dblclick", () => activateItem(item));
  row.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    selectItem(item);
    openMenu(item, null, event.clientX, event.clientY);
  });
  return row;
}
let rowCounter = 0;

function renderItems() {
  els.rows.replaceChildren(...state.items.map(renderRow));
  renderSortHeaders();
  const selected = els.rows.querySelector('[aria-selected="true"]');
  if (selected) els.rows.setAttribute("aria-activedescendant", selected.id);
  else els.rows.removeAttribute("aria-activedescendant");
}

function showEmpty(title, lines, withButtons = false) {
  els.empty.replaceChildren(el("h2", "", title), ...lines.map((line) => el("p", "", line)));
  if (withButtons) {
    els.empty.append(button("Indexar mi equipo", indexMyComputer, "btn primary"), button("Elegir carpetas", openIndexDialog, "btn ghost"));
  }
  els.empty.hidden = false;
}

function setSummary(text, extra) {
  els.summary.replaceChildren(document.createTextNode(text));
  if (extra) els.summary.append(extra);
}

/* ---------- selección y navegación ---------- */

function selectItem(item) {
  state.selected = item;
  for (const row of els.rows.children) {
    const selected = row.dataset.path === item.path;
    row.setAttribute("aria-selected", String(selected));
    if (selected) {
      els.rows.setAttribute("aria-activedescendant", row.id);
      row.scrollIntoView({ block: "nearest" });
    }
  }
  els.shell.classList.toggle("has-selection", item.kind === "file");
  if (item.kind === "file") showPreview(item);
  else clearPreview();
}

function activateItem(item) {
  if (item.kind === "folder") goFolder(item.path);
  else openHit(item, "file");
}

async function goFolder(path) {
  state.folder = path;
  state.scopeAll = false;
  state.searchSort = null;
  state.selected = null;
  clearPreview();
  if (path !== null) await revealFolder(path);
  renderTree();
  renderCrumbs();
  refreshView();
}

function goUp() {
  if (state.folder === null) return;
  const root = state.roots.find((r) => r.path === state.folder);
  goFolder(root ? null : folderOf(state.folder));
}

function isSearching() {
  return els.q.value.trim() !== "";
}

function refreshView() {
  renderCrumbs();
  return isSearching() ? runSearch() : loadBrowse();
}

async function loadBrowse() {
  controller?.abort();
  controller = new AbortController();
  const mine = ++requestId;
  els.empty.hidden = true;

  if (state.folder === null) {
    if (!state.roots.length) {
      state.items = [];
      renderItems();
      setSummary("");
      if (state.indexedFiles === 0) {
        showEmpty("Aún no hay nada indexado", ["Hojea puede indexar tus carpetas de Documentos, Escritorio, Descargas y OneDrive, o las que elijas, y podrás explorarlas y buscar por lo que hay dentro."], true);
      }
      return;
    }
    const roots = state.roots.map((root) => ({ kind: "folder", path: root.path, name: rootLabel(root), files: root.files }));
    state.items = sortFolders(roots);
    renderItems();
    setSummary(`${number.format(roots.length)} carpeta${roots.length === 1 ? "" : "s"} indexada${roots.length === 1 ? "" : "s"}`);
    return;
  }

  const sort = state.browseSort;
  try {
    const params = new URLSearchParams({ folder: state.folder, sort: sort.key, dir: sort.desc ? "desc" : "asc" });
    const data = await api(`/api/browse?${params}`, { signal: controller.signal });
    if (mine !== requestId) return;
    const folders = data.folders.map((f) => ({ kind: "folder", path: f.path, name: f.name, files: f.files }));
    const files = data.files.map((f) => ({ kind: "file", ...f }));
    const shown = files.filter(passesFilters);
    state.items = [...(sort.key === "name" && sort.desc ? [...folders].reverse() : folders), ...shown];
    renderItems();
    const parts = [];
    if (folders.length) parts.push(`${number.format(folders.length)} carpeta${folders.length === 1 ? "" : "s"}`);
    parts.push(`${number.format(shown.length)} archivo${shown.length === 1 ? "" : "s"}`);
    if (shown.length !== files.length) parts.push(`de ${number.format(files.length)} (filtrado)`);
    setSummary(parts.join(" · ") + (data.truncated ? " · se muestran los primeros" : ""));
    if (!state.items.length) {
      showEmpty("Carpeta vacía", [files.length ? "Ningún archivo cumple los filtros." : "No hay archivos indexados en esta carpeta."]);
    }
  } catch (error) {
    if (error.name === "AbortError" || mine !== requestId) return;
    state.items = [];
    renderItems();
    setSummary("");
    showEmpty("No se pudo abrir la carpeta", [error.message]);
  }
}

function sortFolders(folders) {
  const sort = state.browseSort;
  const compare = (a, b) => a.name.localeCompare(b.name, "es", { numeric: true, sensitivity: "base" });
  const sorted = [...folders].sort(compare);
  return sort.key === "name" && sort.desc ? sorted.reverse() : sorted;
}

let historyTimer = null;

async function runSearch() {
  const query = els.q.value.trim();
  clearTimeout(historyTimer);
  controller?.abort();
  if (!query) return loadBrowse();
  controller = new AbortController();
  const mine = ++requestId;
  els.empty.hidden = true;
  const params = new URLSearchParams({ q: query, limit: String(searchLimit()) });
  if (recall("typos") === "0") params.set("exact", "1");
  if (currentExtensions().length) params.set("ext", currentExtensions().join(","));
  const after = dateBound(els.fDate.value);
  if (after !== undefined) params.set("after", String(after));
  if (state.folder !== null && !state.scopeAll) params.set("folder", state.folder);
  const size = SIZES[els.fSize.value];
  if (size?.minSize !== undefined) params.set("minSize", String(size.minSize));
  if (size?.maxSize !== undefined) params.set("maxSize", String(size.maxSize));
  try {
    const data = await api(`/api/search?${params}`, { signal: controller.signal });
    if (mine !== requestId) return;
    let items = data.hits.map((hit) => ({ kind: "file", ...hit }));
    if (state.searchSort) items = sortItems(items, state.searchSort);
    state.items = items;
    renderItems();
    // Una búsqueda con resultados que se queda un momento en pantalla pasa al historial.
    if (items.length) historyTimer = setTimeout(recordSearch, 1800);
    if (items.length) {
      const fixes = (data.corrections ?? []).map((fix) => `«${fix.from}» → ${fix.to.map((word) => `«${word}»`).join(", ")}`);
      let widen;
      if (state.folder !== null && !state.scopeAll) {
        widen = button("Buscar en todo el índice", () => {
          state.scopeAll = true;
          runSearch();
        }, "link");
      }
      setSummary(
        `${number.format(items.length)} resultado${items.length === 1 ? "" : "s"}${state.folder !== null && !state.scopeAll ? " en esta carpeta" : ""} · ${data.tookMs} ms` +
          (fixes.length ? ` · Sin coincidencias exactas; se muestra: ${fixes.join("; ")}` : ""),
        widen,
      );
      if (state.selected?.kind === "file") showPreview(state.selected);
    } else {
      let widen;
      if (state.folder !== null && !state.scopeAll) {
        widen = button("Buscar en todo el índice", () => {
          state.scopeAll = true;
          runSearch();
        }, "link");
      }
      setSummary("", widen);
      if (data.notice) showEmpty("Falta una palabra que buscar", [data.notice, "Ejemplo: informe -borrador"]);
      else showEmpty("Sin resultados", [`No hay documentos con «${query}»${state.folder !== null && !state.scopeAll ? " en esta carpeta" : ""}.`, "Prueba con menos palabras o quita los filtros."]);
    }
  } catch (error) {
    if (error.name === "AbortError") return;
    setSummary(`No se pudo buscar: ${error.message}`);
  }
}

function scheduleSearch() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.scopeAll = false;
    refreshView();
  }, 160);
}

/* ---------- vista previa fija ---------- */

let previewMarks = [];
let previewIndex = -1;
let previewItem = null;

function clearPreview() {
  previewItem = null;
  els.pvBody.hidden = true;
  els.pvEmpty.hidden = false;
}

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
  const holder = document.createDocumentFragment();
  appendMarked(holder, preview.text);
  nodes.push(holder);
  if (preview.cutEnd) nodes.push(el("span", "cut", "… el documento sigue más abajo …"));
  els.pvText.replaceChildren(...nodes);
  previewMarks = [...els.pvText.querySelectorAll("mark")];
  previewIndex = -1;
}

async function showPreview(item) {
  previewItem = item;
  els.pvEmpty.hidden = true;
  els.pvBody.hidden = false;
  els.pvBadge.className = `badge ${kindOf(item.ext)}`;
  els.pvBadge.textContent = cleanExt(item.ext) || "?";
  els.pvName.textContent = item.name;
  els.pvPath.textContent = item.path;
  els.pvMeta.textContent = `${formatSize(item.size)} · modificado ${formatDate(item.mtimeMs)}`;
  els.pvText.replaceChildren(document.createTextNode("Cargando…"));
  els.pvCount.textContent = "";
  els.pvNote.hidden = true;
  els.pvPrev.disabled = els.pvNext.disabled = true;
  if (!state.previewOn) return;
  try {
    const params = new URLSearchParams({ path: item.path, q: els.q.value.trim() });
    const preview = await api(`/api/preview?${params}`);
    if (previewItem !== item) return;
    renderPreviewText(preview);
    const note = !preview.text.trim()
      ? preview.error
        ? `No se pudo leer este archivo al indexarlo: ${preview.error}`
        : preview.needsOcr
          ? "Este archivo es una imagen sin texto leído. Indexa su carpeta con la casilla de OCR para poder verlo aquí."
          : "Hojea no ha guardado texto de este archivo: solo se encuentra por su nombre."
      : "";
    els.pvNote.textContent = note;
    els.pvNote.hidden = !note;
    if (!preview.text.trim()) els.pvText.replaceChildren();
    els.pvPrev.disabled = els.pvNext.disabled = !previewMarks.length;
    if (previewMarks.length) goToMatch(0);
    else els.pvCount.textContent = els.q.value.trim() && preview.text.trim() ? "Sin coincidencias en el contenido" : "";
    els.pvText.scrollTop = previewMarks.length ? els.pvText.scrollTop : 0;
  } catch (error) {
    if (previewItem !== item) return;
    els.pvText.replaceChildren();
    els.pvNote.textContent = error.message;
    els.pvNote.hidden = false;
  }
}

function setPreviewOn(on) {
  state.previewOn = on;
  els.shell.classList.toggle("no-preview", !on);
  els.togglePreview.setAttribute("aria-pressed", String(on));
  remember("preview", on ? "1" : "0");
  if (on && state.selected?.kind === "file") showPreview(state.selected);
}

/* ---------- menú de tres puntos ---------- */

let menuTrigger = null;

function closeMenu(restoreFocus = false) {
  if (els.menu.hidden) return;
  els.menu.hidden = true;
  menuTrigger?.setAttribute("aria-expanded", "false");
  if (restoreFocus) (menuTrigger ?? els.rows).focus();
  menuTrigger = null;
}

function openMenu(item, trigger, x, y) {
  closeMenu();
  const entries =
    item.kind === "folder"
      ? [["Abrir carpeta", () => goFolder(item.path)], ["Copiar ruta", () => copyPath(item)]]
      : [
          ["Abrir", () => openHit(item, "file")],
          ["Mostrar en carpeta", () => openHit(item, "folder")],
          ["Copiar ruta", () => copyPath(item)],
          ["Vista previa", () => {
            if (!state.previewOn) setPreviewOn(true);
            showPreview(item);
          }],
        ];
  els.menu.replaceChildren(
    ...entries.map(([label, run]) => {
      const entry = el("button", "", label);
      entry.type = "button";
      entry.setAttribute("role", "menuitem");
      entry.addEventListener("click", () => {
        closeMenu(true);
        run();
      });
      return entry;
    }),
  );
  els.menu.hidden = false;
  menuTrigger = trigger;
  trigger?.setAttribute("aria-expanded", "true");
  const box = trigger?.getBoundingClientRect();
  const width = els.menu.offsetWidth;
  const height = els.menu.offsetHeight;
  let left = box ? box.right - width : x;
  let top = box ? box.bottom + 4 : y;
  left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
  if (top + height > window.innerHeight - 8) top = Math.max(8, (box ? box.top - 4 : y) - height);
  els.menu.style.left = `${left}px`;
  els.menu.style.top = `${top}px`;
  els.menu.querySelector("button")?.focus();
}

els.menu.addEventListener("keydown", (event) => {
  const entries = [...els.menu.querySelectorAll("button")];
  const at = entries.indexOf(document.activeElement);
  if (event.key === "ArrowDown") {
    event.preventDefault();
    entries[(at + 1) % entries.length].focus();
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    entries[(at - 1 + entries.length) % entries.length].focus();
  } else if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeMenu(true);
  } else if (event.key === "Tab") {
    closeMenu();
  }
});

document.addEventListener("pointerdown", (event) => {
  if (!els.menu.hidden && !els.menu.contains(event.target)) closeMenu();
  if (!els.filtersPop.hidden && !els.filtersPop.contains(event.target) && !els.filtersBtn.contains(event.target)) setFiltersOpen(false);
  if (!els.helpPop.hidden && !els.helpPop.contains(event.target) && !els.helpBtn.contains(event.target)) setHelpOpen(false);
  if (!els.savePop.hidden && !els.savePop.contains(event.target) && !els.saveBtn.contains(event.target)) setSaveOpen(false);
});
els.rows.addEventListener("scroll", () => closeMenu());
window.addEventListener("resize", () => closeMenu());

/* ---------- teclado en la lista ---------- */

els.rows.addEventListener("keydown", (event) => {
  const items = state.items;
  if (!items.length) return;
  const at = items.findIndex((item) => item.path === state.selected?.path);
  const move = (index) => {
    event.preventDefault();
    selectItem(items[Math.max(0, Math.min(items.length - 1, index))]);
  };
  if (event.key === "ArrowDown") move(at + 1);
  else if (event.key === "ArrowUp") move(at < 0 ? 0 : at - 1);
  else if (event.key === "Home") move(0);
  else if (event.key === "End") move(items.length - 1);
  else if (event.key === "Enter" && at >= 0) {
    event.preventDefault();
    activateItem(items[at]);
  } else if (event.key === "Backspace" && !isSearching()) {
    event.preventDefault();
    goUp();
  } else if ((event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) && at >= 0) {
    event.preventDefault();
    const row = els.rows.querySelector('[aria-selected="true"]');
    openMenu(items[at], row?.querySelector(".more") ?? null, 200, 200);
  }
});

els.head.addEventListener("click", (event) => {
  const col = event.target.closest("[data-sort]");
  if (!col) return;
  const key = col.dataset.sort;
  const current = currentSort();
  const next = { key, desc: current?.key === key ? !current.desc : key === "size" || key === "modified" };
  if (isSearching()) state.searchSort = next;
  else state.browseSort = next;
  refreshView();
});

/* ---------- paneles redimensionables ---------- */

function setupSplitter(splitter, variable, min, max, fromRight) {
  const stored = Number(recall(variable));
  if (stored) document.documentElement.style.setProperty(`--${variable}`, `${Math.max(min, Math.min(max, stored))}px`);
  const apply = (width) => {
    const clamped = Math.round(Math.max(min, Math.min(max, width)));
    document.documentElement.style.setProperty(`--${variable}`, `${clamped}px`);
    remember(variable, clamped);
    return clamped;
  };
  splitter.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    splitter.setPointerCapture(event.pointerId);
    splitter.classList.add("dragging");
  });
  splitter.addEventListener("pointermove", (event) => {
    if (!splitter.classList.contains("dragging")) return;
    apply(fromRight ? window.innerWidth - event.clientX : event.clientX);
  });
  const stop = () => splitter.classList.remove("dragging");
  splitter.addEventListener("pointerup", stop);
  splitter.addEventListener("pointercancel", stop);
  splitter.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const current = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(`--${variable}`)) || (fromRight ? els.pvBody.parentElement.offsetWidth : document.querySelector(".sidebar").offsetWidth);
    const delta = (event.key === "ArrowRight" ? 1 : -1) * 16 * (fromRight ? -1 : 1);
    apply(current + delta);
  });
}

/* ---------- estadísticas e indexado ---------- */

async function loadStats() {
  const info = await api("/api/stats");
  state.indexedFiles = info.files;
  state.stats = info;
  if (!els.dialog.open) els.ocr.checked = ocrDefault(info.ocr);
  renderSettingsRoots();
  els.stats.textContent = info.files
    ? `${number.format(info.files)} archivos indexados${info.failed ? ` · ${info.failed} con error` : ""}${info.watching?.length ? " · al día" : ""}`
    : "";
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

async function loadRoots() {
  const data = await api("/api/roots");
  state.roots = data.roots;
  state.children.clear();
  for (const path of [...state.expanded]) {
    if (!state.roots.some((r) => path === r.path || path.startsWith(r.path))) state.expanded.delete(path);
  }
  for (const path of state.expanded) await loadChildren(path);
  if (state.folder !== null && !state.roots.some((r) => state.folder === r.path || state.folder.startsWith(r.path))) state.folder = null;
}

async function refreshAll() {
  await Promise.all([loadStats(), loadRoots()]);
  renderTree();
  await refreshView();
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

/** Barra de progreso con el avance y un botón para cancelar; vive dentro de `container`. */
function createProgress(container) {
  const bar = el("progress");
  const text = el("p", "progress-text");
  const stats = el("span");
  const file = el("span", "progress-file");
  text.append(stats, file);
  const cancel = button("Cancelar", async () => {
    cancel.disabled = true;
    cancel.textContent = "Cancelando…";
    try {
      await api("/api/index/cancel", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    } catch {
      // Si ya había terminado, no hay nada que cancelar.
    }
  }, "btn small ghost");
  const row = el("div", "progress-row");
  row.append(text, cancel);
  container.replaceChildren(bar, row);
  return {
    update(info) {
      container.hidden = false;
      const where = info.count > 1 ? ` · carpeta ${info.index} de ${info.count}` : "";
      stats.replaceChildren(
        ...[
          el("strong", "", `${number.format(info.scanned)} archivos revisados`),
          document.createTextNode(` · ${number.format(info.added)} nuevos · ${number.format(info.updated)} actualizados${info.failed ? ` · ${number.format(info.failed)} con error` : ""}${where}`),
        ],
      );
      file.textContent = info.cancelling ? "Cancelando… termino el archivo actual" : info.current ? `\u200E${info.current}` : "";
      file.title = info.current || "";
      cancel.disabled = info.cancelling;
      cancel.textContent = info.cancelling ? "Cancelando…" : "Cancelar";
    },
    reset() {
      cancel.disabled = false;
      cancel.textContent = "Cancelar";
    },
    hide() {
      container.hidden = true;
    },
  };
}

let indexProgress;
let settingsProgress;

async function runIndexing(payload, ui = { say: setStatus, busy: setBusy, progress: () => (indexProgress ??= createProgress(els.indexProgress)) }) {
  const progress = ui.progress();
  ui.busy(true);
  ui.say("Indexando… puede tardar un poco si hay muchos archivos.");
  progress.reset();
  const poll = setInterval(async () => {
    try {
      const info = await api("/api/stats");
      if (info.progress) progress.update(info.progress);
    } catch {
      // Si falla una consulta de progreso, la siguiente lo recupera.
    }
  }, 500);
  try {
    const report = await api("/api/index", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...payload, ocr: els.ocr.checked }),
    });
    const summary = `${number.format(report.scanned)} archivos revisados, ${number.format(report.added)} nuevos, ${number.format(report.updated)} actualizados, ${report.failed} con error.`;
    if (report.cancelled) ui.say(`Cancelado: ${summary} Lo indexado se conserva; vuelve a indexar para continuar.`, "ok");
    else ui.say(`Listo: ${summary}`, "ok");
    await refreshAll();
    await loadDetected();
  } catch (error) {
    ui.say(error.message, "error");
  } finally {
    clearInterval(poll);
    progress.hide();
    ui.busy(false);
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

/* ---------- ajustes ---------- */

const LIMITS = ["30", "50", "100"];

function searchLimit() {
  const stored = recall("limit");
  return LIMITS.includes(stored) ? Number(stored) : 100;
}

function ocrDefault(serverDefault) {
  const stored = recall("ocr");
  return stored === null ? Boolean(serverDefault) : stored === "1";
}

function applyTheme(value) {
  if (value === "light" || value === "dark") document.documentElement.dataset.theme = value;
  else delete document.documentElement.dataset.theme;
}

function applyDensity(value) {
  if (value === "compact") document.documentElement.dataset.density = "compact";
  else delete document.documentElement.dataset.density;
}

function setSettingsStatus(text, kind = "") {
  els.sStatus.textContent = text;
  els.sStatus.className = `status ${kind}`.trim();
}

function setSettingsBusy(busy) {
  for (const control of [els.sAdd, els.sReindex, els.sClear]) control.disabled = busy;
  for (const control of els.sRoots.querySelectorAll("button")) control.disabled = busy;
}

/** Un botón peligroso pide una segunda pulsación en 4 segundos antes de actuar. */
function armed(buttonEl, label, action) {
  let timer = null;
  const reset = () => {
    clearTimeout(timer);
    timer = null;
    buttonEl.classList.remove("armed");
    buttonEl.textContent = label;
  };
  buttonEl.addEventListener("click", () => {
    if (timer) {
      reset();
      action();
      return;
    }
    buttonEl.classList.add("armed");
    buttonEl.textContent = "¿Seguro? Pulsa otra vez";
    timer = setTimeout(reset, 4000);
  });
  buttonEl.addEventListener("blur", reset);
}

function renderSettingsRoots() {
  const roots = state.stats?.roots ?? [];
  const watching = state.stats?.watching ?? [];
  els.sRoots.replaceChildren(
    ...(roots.length
      ? roots.map((root) => {
          const row = el("li");
          const quit = el("button", "btn small danger", "Quitar");
          quit.type = "button";
          armed(quit, "Quitar", () => forgetRoots({ folder: root.root }, `Quitada ${root.root} del índice.`));
          const acts = el("span", "acts");
          acts.append(button("Reindexar", () => runIndexing({ folder: root.root }, settingsUi), "btn small"), quit);
          row.append(
            el("span", "path", root.root),
            el("span", "meta", `${number.format(root.files)} archivos${watching.includes(root.root) ? " · vigilada" : ""}`),
            acts,
          );
          return row;
        })
      : [el("li", "empty-li", "Todavía no hay carpetas indexadas. Pulsa «Añadir carpetas».")]),
  );
}

const settingsUi = { say: setSettingsStatus, busy: setSettingsBusy, progress: () => (settingsProgress ??= createProgress(els.sProgress)) };

async function forgetRoots(payload, message) {
  setSettingsBusy(true);
  try {
    const result = await api("/api/forget", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    setSettingsStatus(payload.all ? `Índice vaciado: ${number.format(result.removed)} archivos olvidados.` : message, "ok");
    state.expanded.clear();
    await refreshAll();
    await loadAbout();
  } catch (error) {
    setSettingsStatus(error.message, "error");
  } finally {
    setSettingsBusy(false);
  }
}

async function loadAbout() {
  try {
    const about = await api("/api/about");
    const platform = { win32: "Windows", linux: "Linux", darwin: "macOS" }[about.platform] ?? about.platform;
    const rows = [
      ["Versión", about.version],
      ["Sistema", platform],
      ["Archivos indexados", number.format(state.indexedFiles)],
      ["Índice", about.dbPath ? `${about.dbPath} (${formatSize(about.dbBytes)})` : "En memoria"],
    ];
    els.sAbout.replaceChildren(...rows.flatMap(([label, value]) => [el("dt", "", label), el("dd", "", value)]));
  } catch {
    els.sAbout.replaceChildren(el("dt", "", "Versión"), el("dd", "", "No disponible"));
  }
}

function openSettings() {
  els.sTheme.value = ["light", "dark"].includes(recall("theme")) ? recall("theme") : "system";
  els.sDensity.value = recall("density") === "compact" ? "compact" : "comfortable";
  els.sPreview.checked = state.previewOn;
  els.sLimit.value = String(searchLimit());
  els.sTypos.checked = recall("typos") !== "0";
  els.sOcr.checked = ocrDefault(state.stats?.ocr);
  setSettingsStatus("");
  api("/api/settings")
    .then((data) => (els.sDev.checked = Boolean(data.includeDevDirs)))
    .catch(() => {});
  renderSettingsRoots();
  loadSearches();
  loadStats().then(loadAbout).catch(() => {});
  if (!els.settings.open) els.settings.showModal();
}

els.sTheme.addEventListener("change", () => {
  remember("theme", els.sTheme.value);
  applyTheme(els.sTheme.value);
});
els.sDensity.addEventListener("change", () => {
  remember("density", els.sDensity.value);
  applyDensity(els.sDensity.value);
});
els.sPreview.addEventListener("change", () => setPreviewOn(els.sPreview.checked));
els.sLimit.addEventListener("change", () => {
  remember("limit", els.sLimit.value);
  if (isSearching()) runSearch();
});
els.sTypos.addEventListener("change", () => {
  remember("typos", els.sTypos.checked ? "1" : "0");
  if (isSearching()) runSearch();
});
els.sOcr.addEventListener("change", () => {
  remember("ocr", els.sOcr.checked ? "1" : "0");
  els.ocr.checked = els.sOcr.checked;
});
els.ocr.addEventListener("change", () => {
  remember("ocr", els.ocr.checked ? "1" : "0");
  els.sOcr.checked = els.ocr.checked;
});
els.sDev.addEventListener("change", async () => {
  const wanted = els.sDev.checked;
  try {
    await api("/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ includeDevDirs: wanted }),
    });
    setSettingsStatus("Guardado. Pulsa «Reindexar todo» para aplicarlo a lo que ya está indexado.", "ok");
  } catch (error) {
    els.sDev.checked = !wanted;
    setSettingsStatus(error.message, "error");
  }
});
els.sAdd.addEventListener("click", () => {
  els.settings.close();
  openIndexDialog();
});
els.sReindex.addEventListener("click", () => {
  const folders = (state.stats?.roots ?? []).map((root) => root.root);
  if (!folders.length) {
    setSettingsStatus("No hay carpetas indexadas.", "error");
    return;
  }
  runIndexing({ folders }, settingsUi);
});
armed(els.sClear, "Vaciar el índice", () => forgetRoots({ all: true }));
els.sClose.addEventListener("click", () => els.settings.close());

/* ---------- búsquedas guardadas e historial ---------- */

const searches = { saved: [], history: [], historyEnabled: true };
const BOOKMARK_PATH = "M7 4h10v16l-5-3.5L7 20z";
const PENCIL_PATH = "M4 20h4L19 9l-4-4L4 16zM13 7l4 4";
const CROSS_PATH = "M6 6l12 12M18 6L6 18";

function postJson(path, body) {
  return api(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

async function loadSearches() {
  try {
    Object.assign(searches, await api("/api/searches"));
  } catch {
    // Sin conexión con el servidor: se queda con lo que había.
  }
  renderSaved();
  renderHistory();
  renderHistorySetting();
}

/** La búsqueda tal y como está ahora en pantalla (consulta y filtros), o null si el buscador está vacío. */
function currentSpec() {
  const query = els.q.value.trim();
  if (!query) return null;
  return {
    query,
    type: state.filter,
    date: els.fDate.value,
    size: els.fSize.value,
    folder: state.folder !== null && !state.scopeAll ? state.folder : null,
  };
}

function specTags(spec) {
  const tags = [];
  const type = FILTERS.find((filter) => filter.id === spec.type);
  if (type && type.id !== "all") tags.push(type.label);
  const date = [...els.fDate.options].find((option) => option.value && option.value === spec.date);
  if (date) tags.push(date.textContent);
  const size = [...els.fSize.options].find((option) => option.value && option.value === spec.size);
  if (size) tags.push(size.textContent);
  if (spec.folder) tags.push(`en ${spec.folder.split(/[\\/]/).filter(Boolean).pop() ?? spec.folder}`);
  return tags;
}

/** Vuelve a una búsqueda: pone la consulta y los filtros, y abre la carpeta si la había. */
async function restoreSpec(spec) {
  closeSearchPops();
  els.q.value = spec.query;
  state.filter = FILTERS.some((filter) => filter.id === spec.type) ? spec.type : "all";
  els.fDate.value = [...els.fDate.options].some((option) => option.value === spec.date) ? spec.date : "";
  els.fSize.value = [...els.fSize.options].some((option) => option.value === spec.size) ? spec.size : "";
  renderTypeChips();
  renderActiveFilters();
  updateSaveButton();
  const stillIndexed = spec.folder && state.roots.some((root) => spec.folder === root.path || spec.folder.startsWith(root.path));
  await goFolder(stillIndexed ? spec.folder : null);
  if (spec.folder && !stillIndexed) showToast("Esa carpeta ya no está indexada: se busca en todo el índice");
  recordSearch();
}

function recordSearch() {
  const spec = currentSpec();
  if (!spec || !searches.historyEnabled) return;
  postJson("/api/searches/history", { spec })
    .then(loadSearches)
    .catch(() => {});
}

/* historial: se enseña al hacer clic en el buscador vacío */

function renderHistory() {
  if (!searches.history.length) {
    els.historyPop.replaceChildren();
    hideHistory();
    return;
  }
  const items = searches.history.map((spec) => {
    const row = el("button", "history-item");
    row.type = "button";
    row.setAttribute("role", "option");
    const tags = el("span", "history-tags");
    tags.append(...specTags(spec).map((tag) => el("span", "", tag)));
    row.append(el("span", "history-query", spec.query), tags);
    row.addEventListener("click", () => restoreSpec(spec));
    return row;
  });
  const foot = el("div", "history-foot");
  foot.append(el("span", "", "Búsquedas recientes"), button("Borrar historial", clearHistoryNow, "link"));
  els.historyPop.replaceChildren(...items, foot);
}

function showHistory() {
  if (!searches.historyEnabled || !searches.history.length || els.q.value.trim()) return;
  els.historyPop.hidden = false;
}

function hideHistory() {
  els.historyPop.hidden = true;
}

async function clearHistoryNow() {
  try {
    await postJson("/api/searches/history/clear", {});
    await loadSearches();
    showToast("Historial borrado");
  } catch (error) {
    showToast(error.message);
  }
}

/* guardar la búsqueda actual */

function updateSaveButton() {
  const has = Boolean(els.q.value.trim());
  els.saveBtn.hidden = !has;
  if (!has) setSaveOpen(false);
}

function setSaveOpen(open) {
  els.savePop.hidden = !open;
  els.saveBtn.setAttribute("aria-expanded", String(open));
  if (open) {
    const spec = currentSpec();
    if (!spec) return;
    hideHistory();
    els.saveName.value = spec.query.length > 60 ? `${spec.query.slice(0, 57)}…` : spec.query;
    const tags = specTags(spec);
    els.saveDetail.textContent = tags.length ? `Se guardan también los filtros: ${tags.join(" · ")}.` : "Se guarda la consulta; no hay filtros activos.";
    els.saveName.focus();
    els.saveName.select();
  }
}

async function saveCurrentSearch() {
  const spec = currentSpec();
  const name = els.saveName.value.trim();
  if (!spec) return;
  if (!name) {
    els.saveName.focus();
    return;
  }
  try {
    await postJson("/api/searches/save", { name, spec });
    setSaveOpen(false);
    await loadSearches();
    showToast(`Búsqueda guardada: ${name}`);
  } catch (error) {
    els.saveDetail.textContent = error.message;
  }
}

function closeSearchPops() {
  hideHistory();
  setSaveOpen(false);
  setHelpOpen(false);
}

/* lista de guardadas en el panel izquierdo */

function renderSaved() {
  els.savedSection.hidden = !searches.saved.length;
  els.savedList.replaceChildren(
    ...searches.saved.map((item) => {
      const row = el("li", "saved-item");
      const open = el("button", "saved-open", item.name);
      open.type = "button";
      open.title = [item.query, ...specTags(item)].join(" · ");
      open.addEventListener("click", () => restoreSpec(item));
      const rename = el("button", "icon-btn small");
      rename.type = "button";
      rename.title = "Cambiar el nombre";
      rename.setAttribute("aria-label", `Cambiar el nombre de ${item.name}`);
      rename.append(icon(PENCIL_PATH));
      rename.addEventListener("click", () => startRename(row, item));
      const remove = el("button", "icon-btn small");
      remove.type = "button";
      remove.title = "Eliminar";
      remove.setAttribute("aria-label", `Eliminar la búsqueda ${item.name}`);
      remove.append(icon(CROSS_PATH));
      remove.addEventListener("click", async () => {
        try {
          await postJson("/api/searches/delete", { id: item.id });
          await loadSearches();
          showToast("Búsqueda eliminada");
        } catch (error) {
          showToast(error.message);
        }
      });
      row.append(open, rename, remove);
      return row;
    }),
  );
}

function startRename(row, item) {
  const input = el("input", "saved-rename");
  input.type = "text";
  input.value = item.name;
  input.maxLength = 80;
  input.setAttribute("aria-label", "Nuevo nombre");
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const name = input.value.trim();
    if (save && name && name !== item.name) {
      try {
        await postJson("/api/searches/rename", { id: item.id, name });
      } catch (error) {
        showToast(error.message);
      }
    }
    await loadSearches();
  };
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      finish(true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      finish(false);
    }
  });
  input.addEventListener("blur", () => finish(true));
  row.replaceChildren(input);
  input.focus();
  input.select();
}

/* ajustes del historial */

function renderHistorySetting() {
  els.sHistory.checked = searches.historyEnabled;
  const count = searches.history.length;
  els.sHistoryN.textContent = count ? `${count} búsqueda${count === 1 ? "" : "s"} guardada${count === 1 ? "" : "s"} en el historial.` : "El historial está vacío.";
  els.sHistoryClear.disabled = !count;
}

/* ---------- eventos ---------- */

els.form.addEventListener("submit", (event) => {
  event.preventDefault();
  clearTimeout(searchTimer);
  state.scopeAll = false;
  hideHistory();
  refreshView();
  recordSearch();
});
els.q.addEventListener("focus", showHistory);
els.q.addEventListener("click", showHistory);
els.q.addEventListener("input", () => {
  updateSaveButton();
  if (els.q.value.trim()) hideHistory();
  else showHistory();
});
// El clic en la lista no debe quitarle el foco al buscador antes de que se registre.
els.historyPop.addEventListener("pointerdown", (event) => event.preventDefault());
els.form.addEventListener("focusout", (event) => {
  if (!els.form.contains(event.relatedTarget)) hideHistory();
});
els.saveBtn.addEventListener("click", () => setSaveOpen(els.savePop.hidden));
els.saveOk.addEventListener("click", saveCurrentSearch);
els.saveCancel.addEventListener("click", () => {
  setSaveOpen(false);
  els.q.focus();
});
els.saveName.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    saveCurrentSearch();
  }
});
els.sHistory.addEventListener("change", async () => {
  const wanted = els.sHistory.checked;
  try {
    await postJson("/api/searches/history/enabled", { enabled: wanted });
    await loadSearches();
  } catch (error) {
    els.sHistory.checked = !wanted;
    setSettingsStatus(error.message, "error");
  }
});
els.sHistoryClear.addEventListener("click", async () => {
  await clearHistoryNow();
});
els.q.addEventListener("input", scheduleSearch);
els.filtersBtn.addEventListener("click", () => setFiltersOpen(els.filtersPop.hidden));
els.helpBtn.addEventListener("click", () => setHelpOpen(els.helpPop.hidden));
for (const select of [els.fDate, els.fSize]) select.addEventListener("change", filtersChanged);
els.fClear.addEventListener("click", () => {
  state.filter = "all";
  els.fDate.value = "";
  els.fSize.value = "";
  filtersChanged();
});
els.togglePreview.addEventListener("click", () => setPreviewOn(!state.previewOn));
els.openSettings.addEventListener("click", openSettings);
els.addFolders.addEventListener("click", openIndexDialog);
els.closeIndex.addEventListener("click", () => els.dialog.close());

els.pvOpen.addEventListener("click", () => previewItem && openHit(previewItem, "file"));
els.pvFolder.addEventListener("click", () => previewItem && openHit(previewItem, "folder"));
els.pvPrev.addEventListener("click", () => goToMatch(previewIndex - 1));
els.pvNext.addEventListener("click", () => goToMatch(previewIndex + 1));
els.pvText.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    goToMatch(previewIndex + (event.shiftKey ? -1 : 1));
  }
});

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
  const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);
  if (event.key === "Escape") {
    if (!els.savePop.hidden) {
      setSaveOpen(false);
      els.saveBtn.focus();
    } else if (!els.historyPop.hidden) {
      hideHistory();
    } else if (!els.helpPop.hidden) {
      setHelpOpen(false);
      els.helpBtn.focus();
    } else if (!els.filtersPop.hidden) {
      setFiltersOpen(false);
      els.filtersBtn.focus();
    } else if (document.activeElement === els.q && els.q.value) {
      els.q.value = "";
      state.scopeAll = false;
      refreshView();
    }
  } else if (event.key === "/" && !typing && !els.dialog.open && !els.settings.open) {
    event.preventDefault();
    els.q.focus();
    els.q.select();
  } else if (event.key === "ArrowDown" && document.activeElement === els.q && state.items.length) {
    event.preventDefault();
    els.rows.focus();
    selectItem(state.selected && state.items.some((i) => i.path === state.selected.path) ? state.selected : state.items[0]);
  }
});

/* ---------- arranque ---------- */

setupSplitter($("split-side"), "side-w", 160, 480, false);
setupSplitter($("split-preview"), "pv-w", 280, 760, true);
state.previewOn = recall("preview") !== "0";
els.shell.classList.toggle("no-preview", !state.previewOn);
els.togglePreview.setAttribute("aria-pressed", String(state.previewOn));

renderTypeChips();
renderActiveFilters();
renderCrumbs();
loadSearches();
refreshAll().catch((error) => {
  setSummary(`No se pudo conectar con Hojea: ${error.message}`);
});
