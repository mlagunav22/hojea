export { extractText, isSupported, SUPPORTED_EXTENSIONS } from "./extractors/index.js";
export { openDb, defaultDbPath, type Db } from "./index/db.js";
export { indexFolder, forgetFolder, type IndexReport, type IndexOptions } from "./index/indexer.js";
export {
  search,
  smartSearch,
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
