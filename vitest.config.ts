import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Indexar documentos de ejemplo puede tardar en los ejecutores lentos (p. ej. Windows en CI).
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
