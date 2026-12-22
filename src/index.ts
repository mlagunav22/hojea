export { extractText, extractDocument, isSupported, SUPPORTED_EXTENSIONS, type Extracted, type ExtractOptions } from "./extractors/index.js";
export { terminateOcr } from "./extractors/ocr.js";
export { openDb, defaultDbPath, importLegacyIndex, getSetting, setSetting, type Db } from "./index/db.js";
export { indexFolder, indexFile, removePath, forgetFolder, type IndexReport, type IndexOptions } from "./index/indexer.js";
export {
  search,
  smartSearch,
  queryNotice,
  stats,
  buildMatchQuery,
  MARK_START,
  MARK_END,
  type SearchHit,
  type Correction,
  type SmartSearchResult,
  type SearchOptions,
  type IndexStats,
} from "./index/search.js";
export { suggestTerms, editDistance, maxDistance, normalizeTerm } from "./index/fuzzy.js";
export { createWatcher, type Watcher, type WatcherOptions, type WatchEvent } from "./watch.js";
export { detectFolders, type DetectedFolder } from "./index/folders.js";
export { parseDate, parseSize } from "./index/filters.js";
export { previewDocument, type Preview } from "./index/preview.js";
export { browseFolder, listRoots, type Browse, type FileEntry, type FolderEntry, type RootInfo } from "./index/browse.js";
export * from "./index/saved.js";
