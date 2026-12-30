import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@oleafly/latex": path.resolve(__dirname, "./packages/latex/src"),
      "@oleafly/wysiwyg": path.resolve(__dirname, "./packages/wysiwyg/src"),
      "@oleafly/ai-core": path.resolve(__dirname, "./packages/ai-core/src"),
      "@oleafly/backend-port": path.resolve(__dirname, "./packages/backend-port/src"),
      "@oleafly/compile-port/testing": path.resolve(__dirname, "./packages/compile-port/src/testing.ts"),
      "@oleafly/compile-port": path.resolve(__dirname, "./packages/compile-port/src"),
      "@oleafly/deck": path.resolve(__dirname, "./packages/deck/src"),
      "@oleafly/diagram": path.resolve(__dirname, "./packages/diagram/src"),
      "@oleafly/editor": path.resolve(__dirname, "./packages/editor/src"),
      "@oleafly/ai-tools": path.resolve(__dirname, "./packages/ai-tools/src"),
      "@oleafly/preflight": path.resolve(__dirname, "./packages/preflight/src"),
      "@oleafly/registry": path.resolve(__dirname, "./packages/registry/src"),
      "@oleafly/workspace": path.resolve(__dirname, "./packages/workspace/src"),
      "@oleafly/i18n-contract": path.resolve(__dirname, "./packages/i18n-contract/src"),
      "@oleafly/search-query": path.resolve(__dirname, "./packages/search-query/src"),
      "@oleafly/actions": path.resolve(__dirname, "./packages/actions/src"),
      "@oleafly/snippets": path.resolve(__dirname, "./packages/snippets/src"),
      "@oleafly/templates": path.resolve(__dirname, "./packages/templates/src"),
      "@oleafly/preview": path.resolve(__dirname, "./packages/preview/src"),
      "@oleafly/pdf-to-latex": path.resolve(__dirname, "./packages/pdf-to-latex/src"),
      "@oleafly/latex-intelligence": path.resolve(__dirname, "./packages/latex-intelligence/src"),
      "@oleafly/conversion-registry": path.resolve(__dirname, "./packages/conversion-registry/src"),
    },
  },
  test: {
    environment: "node",
    testTimeout: 20_000,
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "packages/**/*.test.ts", "packages/**/*.test.tsx"],
    setupFiles: ["./vitest.setup.ts"],
    coverage: {
      provider: "v8",
      reporter: ["lcov"],
      reportsDirectory: "coverage/frontend",
      include: ["src/**/*.{ts,tsx}", "packages/*/src/**/*.{ts,tsx}"],
      exclude: [
        "**/*.test.{ts,tsx}",
        "**/tests/**",
        "**/*.d.ts",
        "src/main.tsx",
        "src/developer/**",
        "src/lib/e2e-probe.ts",
        "src/lib/e2e-import-registry.ts",
      ],
      ...(process.env.OLEAFLY_COVERAGE_SHARD === "1"
        ? {}
        : { thresholds: { lines: 98, branches: 92, functions: 96, statements: 96 } }),
    },
  },
});
