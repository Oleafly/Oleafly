import { describe, expect, it } from "vitest";
import { analyzeProjectFile } from "./analyze-file";
import { INDEXABLE_PROJECT_FILE } from "./source";

describe("R/LaTeX documents in the project index", () => {
  it("are read as LaTeX, without the code in them", () => {
    const source = "\\section{Data}\\label{sec:data}\n<<a>>=\nx$b # \\section{Not one} \\label{no}\n@\nSee \\ref{sec:data} and \\Sexpr{\"\\\\label{no}\"}.\n\\section{End}\n";
    expect(INDEXABLE_PROJECT_FILE.test("report.Rnw")).toBe(true);
    const analysis = analyzeProjectFile("report.Rnw", source, 1);
    const text = JSON.stringify(analysis);
    expect(text).toContain("sec:data");
    expect(text).toContain("End");
    expect(text).not.toContain("Not one");
  });
});

const LATEX_LIST = /\\\.\((?:\?:)?(?=[a-z|_]*\|)[a-z|_]*\b(?:latex|ltx)\b[^)]*\)/giu;
const WITHOUT_CODE_DOCUMENTS: readonly string[] = [
  "packages/diagram/src/languages/index.ts",
  "packages/editor/src/CodeMirrorEditor.tsx",
  "packages/preflight/src/engine.ts",
  "packages/preflight/src/writing/consistency.ts",
  "packages/preflight/src/writing/promises.ts",
  "src/components/editor/cm/language-service.ts",
  "src/components/editor/cm/latex-format.ts",
  "src/components/editor/cm/preflight-linter.ts",
  "src/components/preflight/StyleRuleDialog.tsx",
  "src/features/arxiv-typst.ts",
  "src/features/chapter-import.ts",
  "src/features/latex-to-typst-migration.ts",
  "src/features/live-pages/latex/session.ts",
  "src/features/notation-table.ts",
  "src/lib/analysis/language-service-controller.ts",
  "src/lib/preflight-context.ts",
  "src/store/compile.ts",
  "src/store/typst-migration.ts",
];

describe("lists of LaTeX file types", () => {
  it("name R and Julia documents too, or are known not to", () => {
    const sources = import.meta.glob(["/src/**/*.{ts,tsx}", "/packages/*/src/**/*.{ts,tsx}", "!**/*.test.*"], {
      query: "?raw",
      import: "default",
      eager: true,
    }) as Record<string, string>;
    const missing = Object.entries(sources)
      .filter(([, text]) => [...text.matchAll(LATEX_LIST)].some(([list]) => !list.includes("rnw")))
      .map(([path]) => path.replace(/^\//u, ""))
      .sort((left, right) => left.localeCompare(right));
    expect(missing).toEqual([...WITHOUT_CODE_DOCUMENTS].sort((left, right) => left.localeCompare(right)));
  });
});
