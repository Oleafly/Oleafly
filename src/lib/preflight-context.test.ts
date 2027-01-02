import { describe, expect, it } from "vitest";
import { buildProjectContext, buildRefsContext, type PreflightContextInput } from "./preflight-context";
import { analyzeProjectFile } from "./project-intelligence/analyze-file";
import { assembleProjectIntelligence } from "./project-intelligence/assemble";
import { legacyIndexFromProjectIntelligence } from "./project-intelligence/legacy-index";

function input(
  indexTexts: Record<string, string>,
  over: Partial<PreflightContextInput> = {},
): PreflightContextInput {
  return {
    mainDoc: "main.tex",
    treePaths: Object.keys(indexTexts),
    indexTexts,
    openTexts: {},
    index: null,
    ...over,
  };
}

describe("buildRefsContext", () => {
  it("marks the bibliography loaded only when every declared file resolves", () => {
    expect(
      buildRefsContext(input({ "main.tex": "\\bibliography{refs}", "refs.bib": "@misc{a,}" })).bibLoaded,
    ).toBe(true);
    expect(buildRefsContext(input({ "main.tex": "\\bibliography{missing}" })).bibLoaded).toBe(false);
    expect(buildRefsContext(input({ "main.tex": "Text", "refs.bib": "" })).bibLoaded).toBe(true);
  });

  it("ignores a conflict copy that the document does not load", () => {
    const refs = buildRefsContext(
      input({
        "main.tex": "\\bibliography{refs}",
        "refs.bib": "@misc{kept,}",
        "refs (conflict).bib": "@misc{copied,}",
      }),
    );
    expect(refs.bibKeyDefinitions?.map((definition) => definition.key)).toEqual(["kept"]);
    expect(refs.bibEntries?.map((entry) => entry.key)).toEqual(["kept"]);
  });

  it("uses the biber dialect for addbibresource", () => {
    const refs = buildRefsContext(input({ "main.tex": "\\addbibresource{refs.bib}", "refs.bib": "" }));
    expect(refs.bibKeyDialect).toBe("biber");
  });

  it("counts an unsaved editor buffer as a known path", () => {
    const refs = buildRefsContext(
      input({ "main.tex": "\\bibliography{new}" }, { openTexts: { "new.bib": "@misc{n,}" } }),
    );
    expect(refs.bibLoaded).toBe(true);
    expect(refs.unresolvedBibliographies).toEqual([]);
    expect(refs.bibKeys).toContain("n");
  });

  it("collects cited keys and duplicate DOIs from the loaded files", () => {
    const refs = buildRefsContext(
      input({
        "main.tex": "\\cite{a, b}\n% \\cite{hidden}",
        "refs.bib": "@misc{a, doi = {10.1/X}}\n@misc{b, doi = {https://doi.org/10.1/x}}",
      }),
    );
    expect(refs.allCitedKeys).toEqual(["a", "b"]);
    expect(refs.duplicateDois).toEqual([{ doi: "10.1/x", keys: ["a", "b"] }]);
  });

  describe("entries a document keeps in filecontents", () => {
    const written = (name: string, key: string) =>
      ["", String.raw`\begin{filecontents}{${name}}`, `@misc{${key},}`, String.raw`\end{filecontents}`, ""].join("\n");
    const definitions = (texts: Record<string, string>, over?: Partial<PreflightContextInput>) =>
      buildRefsContext(input(texts, over)).bibKeyDefinitions?.map(({ key, file, line }) => `${file}:${line} ${key}`);

    it("stand in for the .bib file they are written to", () => {
      const refs = buildRefsContext(
        input({ "main.tex": String.raw`\cite{a}\bibliography{refs,gone}${written("refs.bib", "a")}` }),
      );
      expect(refs.bibKeys).toEqual(["a"]);
      expect(refs.bibEntries?.map(({ key }) => key)).toEqual(["a"]);
      expect(refs.bibLoaded).toBe(false);
      expect(refs.unresolvedBibliographies).toEqual([{ file: "main.tex", name: "gone" }]);
    });

    it("give way to the file on disk, because LaTeX does not write over it", () => {
      expect(
        definitions({
          "main.tex": String.raw`\bibliography{refs}${written("refs.bib", "a")}`,
          "refs.bib": "@misc{b,}",
        }),
      ).toEqual(["refs.bib:1 b"]);
    });

    it("count without a bibliography command", () => {
      expect(definitions({ "main.tex": written("refs.bib", "a"), "extra.bib": "@misc{b,}" })).toEqual([
        "extra.bib:1 b",
        "main.tex:3 a",
      ]);
    });

    it("come from another file when the document only names them", () => {
      expect(definitions({ "main.tex": String.raw`\bibliography{refs}`, "make.tex": written("refs.bib", "a") })).toEqual([
        "make.tex:3 a",
      ]);
    });

    it("are read from the text in the editor", () => {
      expect(
        definitions(
          { "main.tex": String.raw`\bibliography{refs}` },
          { openTexts: { "main.tex": String.raw`\bibliography{refs}${written("refs.bib", "typed")}` } },
        ),
      ).toEqual(["main.tex:3 typed"]);
    });
  });

  it("reports label facts for the main document's compilation unit", () => {
    const texts = {
      "main.tex": String.raw`\documentclass{article}
\input{shared}
\label{sec:shared}`,
      "main_v1.tex": String.raw`\documentclass{article}
\input{shared}
\label{sec:shared}
\label{fig:old}
\ref{fig:x}`,
      "shared.tex": String.raw`\label{sec:shared}\label{fig:x}`,
    };
    const files = Object.fromEntries(
      Object.entries(texts).map(([file, text]) => [file, analyzeProjectFile(file, text, 1)]),
    );
    const snapshot = assembleProjectIntelligence({
      identity: { projectId: "refs", projectRevision: 1, requestGeneration: 1 },
      files,
      knownFiles: Object.keys(texts),
      mainDocument: "main.tex",
      stats: { fileCount: 3, characterCount: 0, parsedFileCount: 3, reusedFileCount: 0, durationMs: 0 },
    });
    const refs = buildRefsContext(input(texts, { index: legacyIndexFromProjectIntelligence(snapshot) }));

    expect(refs.duplicateLabels).toEqual([{ label: "sec:shared", files: ["main.tex", "shared.tex"] }]);
    expect(refs.unreferencedLabels).toEqual([{ label: "fig:x", file: "shared.tex" }]);
  });
});

describe("buildProjectContext", () => {
  it("lists tree paths and open buffers, with content where a text exists", () => {
    const project = buildProjectContext({
      mainDoc: "main.tex",
      treePaths: ["main.tex", "figure.png"],
      indexTexts: { "main.tex": "saved" },
      openTexts: { "main.tex": "edited", "draft.tex": "new" },
    });
    expect(project).toEqual({
      mainFile: "main.tex",
      files: [
        { path: "main.tex", content: "edited" },
        { path: "figure.png" },
        { path: "draft.tex", content: "new" },
      ],
    });
  });
});
