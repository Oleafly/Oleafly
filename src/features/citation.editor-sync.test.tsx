// @vitest-environment jsdom

import { undo, undoDepth } from "@codemirror/commands";
import { foldedRanges, foldEffect } from "@codemirror/language";
import type { ZoteroHit } from "@oleafly/backend-port";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LATEX_ENGINE } from "@/lib/document-engine";
import type { DocumentEngineDescriptor } from "@/lib/tauri";
import type { ParsedBib } from "@/lib/citation/types";

const mocks = vi.hoisted(() => ({
  disk: {} as Record<string, string>,
  tree: [] as { path: string; is_dir: boolean }[],
  unreadable: "",
  exporting: Promise.resolve(),
}));

vi.mock("@/lib/tauri", () => ({
  projectManifestHome: async () => "library",
  projectMutationGeneration: async () => 1,
  listFiles: async () => mocks.tree,
  listFileTree: async () => ({ entries: mocks.tree, truncated: false }),
  readFileContent: async (_id: string, path: string) => {
    if (path === mocks.unreadable) throw new Error("not UTF-8");
    return mocks.disk[path] ?? "";
  },
  writeFileContent: async (_id: string, path: string, content: string) => {
    mocks.disk[path] = content;
    return { path, generation: 1 };
  },
  mcpSetActiveProject: async () => {},
  appVersion: async () => "0.4.6",
  zoteroProjectLinks: async () => ({}),
  zoteroUpdateProjectLinks: async () => ({}),
  zoteroLibraryExport: async (items: { library: string; itemKey: string }[]) => {
    await mocks.exporting;
    return items.map((item) => ({
      ...item,
      citationKey: "smith2020",
      entry: "@article{smith2020,\n  title = {Deep learning}\n}",
      dateModified: "2024-01-01T00:00:00Z",
      version: 3,
    }));
  },
}));
vi.mock("@/lib/cross-window", () => ({ notifyProjectFilesChanged: vi.fn() }));
vi.mock("@/store/project-index", () => {
  const state = {
    index: null,
    texts: {},
    compileFolder: "",
    intelligenceState: { status: "not_run", stale: false },
    rebuildFromDisk: async () => {},
    updateFile: () => {},
  };
  const useIndexStore = (select: (value: typeof state) => unknown) => select(state);
  return { useIndexStore: Object.assign(useIndexStore, { getState: () => state, subscribe: () => () => {} }) };
});

import { getEditorView } from "@/components/editor/cm/controller";
import { editorText, editorView, renderStoreEditor, typeAtEnd } from "@/components/editor/test-editor-host";
import { WysiwygEditor } from "@/components/editor/wysiwyg/WysiwygEditor";
import { flushWysiwygPendingEdits, getWysiwygEditor } from "@/components/editor/wysiwyg/controller";
import { project } from "@/lib/project-intelligence/project-fixture";
import { useCompileRootStore } from "@/store/compile-root";
import { useFilesStore } from "@/store/files";
import { addCitation, addCitations } from "./citation";
import { citeOleafly } from "./cite-oleafly";
import { insertZoteroCitation } from "./zotero-actions";
import { ensureZoteroEntries, resetZoteroCiteForTest } from "./zotero-cite";

const TYPST_ENGINE: DocumentEngineDescriptor = {
  ...LATEX_ENGINE,
  id: "typst",
  label: "Typst",
  source_format: "typst",
  main_document: "main.typ",
  source_extensions: ["typ"],
  capabilities: { ...LATEX_ENGINE.capabilities, formatting_profile: "typst" },
};

const MARKDOWN_ENGINE: DocumentEngineDescriptor = {
  ...LATEX_ENGINE,
  id: "markdown",
  label: "Markdown",
  source_format: "markdown",
  main_document: "notes.md",
  source_extensions: ["md"],
  capabilities: { ...LATEX_ENGINE.capabilities, formatting_profile: "markdown" },
};

const SMITH: ZoteroHit = {
  library: "user",
  itemKey: "SMITH234",
  citationKey: "smith2020",
  keySource: "bbt",
  title: "Deep learning",
  authors: ["Smith"],
  authorCount: 1,
  year: "2020",
  itemType: "journalArticle",
  dateModified: "2024-01-01T00:00:00Z",
  score: 1,
};

const KNUTH = "@book{knuth1984,\n  title = {The TeXbook}\n}\n";
const LATEX_MAIN = "\\documentclass{article}\n\\begin{document}\n\\bibliography{refs}\n\\end{document}\n";

const ENTRY: ParsedBib = {
  key: "placeholder",
  type: "article",
  fields: { title: "Edge Sensing", author: "Ada Lovelace", year: "2024" },
};

async function openProject(
  engine: DocumentEngineDescriptor,
  mainDoc: string,
  activePath: string,
  files: Record<string, string>,
) {
  mocks.disk = { ...files };
  mocks.tree = Object.keys(files).map((path) => ({ path, is_dir: false }));
  useFilesStore.setState({
    projectId: "paper",
    projectName: "Paper",
    mainDoc,
    engine,
    engineLoaded: true,
    tree: mocks.tree,
    files: Object.fromEntries(Object.entries(files).map(([path, content]) => [path, { content, dirty: false }])),
    openTabs: Object.keys(files),
    activePath,
  });
  renderStoreEditor();
  await act(async () => {});
}

async function show(path: string) {
  await act(async () => useFilesStore.setState({ activePath: path }));
}

async function typeAndSave(path: string, text: string): Promise<string> {
  typeAtEnd(text);
  await useFilesStore.getState().saveFile(path);
  return mocks.disk[path];
}

beforeEach(async () => {
  mocks.unreadable = "";
  await useFilesStore.getState().closeProject();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
});

afterEach(async () => {
  await vi.dynamicImportSettled();
  vi.unstubAllGlobals();
});

describe("citation writes to the file open in the editor", () => {
  it("shows imported entries in the open bibliography and keeps them after the next keystroke", async () => {
    await openProject(LATEX_ENGINE, "main.tex", "refs.bib", { "main.tex": LATEX_MAIN, "refs.bib": KNUTH });

    const result = await addCitations([ENTRY]);

    expect(result).toMatchObject({ imported: 1, errors: [], bibPath: "refs.bib" });
    expect(editorText()).toBe(useFilesStore.getState().files["refs.bib"].content);
    const saved = await typeAndSave("refs.bib", "\n");
    expect(saved).toContain("Edge Sensing");
    expect(saved).toContain("knuth1984");
  });

  it("keeps the bibliography declaration it adds to the open main document", async () => {
    await openProject(TYPST_ENGINE, "main.typ", "main.typ", {
      "main.typ": "= Paper\n\nEdge sensing matters.\n",
      "refs.bib": "",
    });

    const result = await addCitation(
      "@article{fresh,\n  title = {Edge Sensing},\n  author = {Ada Lovelace},\n  year = {2024}\n}",
    );

    if (!("key" in result) || !result.cite) throw new Error(`citation was not inserted: ${JSON.stringify(result)}`);
    const main = useFilesStore.getState().files["main.typ"].content;
    expect(main).toContain('#bibliography("refs.bib")');
    expect(main).toContain(result.cite);
    expect(editorText()).toBe(main);
    const saved = await typeAndSave("main.typ", "\n");
    expect(saved).toContain('#bibliography("refs.bib")');
    expect(saved).toContain(result.cite);
  });

  it("takes the declaration and the citation back with one undo", async () => {
    const main = "= Paper\n\nSee  for edge sensing.\n";
    await openProject(TYPST_ENGINE, "main.typ", "main.typ", { "main.typ": main, "refs.bib": "" });
    editorView().dispatch({ selection: { anchor: main.indexOf(" for") } });
    await addCitation("@article{fresh,\n  title = {Edge Sensing}\n}", { key: "fresh" });
    expect(editorText()).toBe('= Paper\n\nSee @fresh for edge sensing.\n\n#bibliography("refs.bib")\n');

    undo(editorView());
    expect(editorText()).toBe(main);
    expect(undoDepth(editorView().state)).toBe(0);
  });

  it("keeps the folds and undo steps of a bibliography in another tab", async () => {
    await openProject(LATEX_ENGINE, "main.tex", "refs.bib", { "main.tex": LATEX_MAIN, "refs.bib": KNUTH });
    typeAtEnd("% mine\n");
    editorView().dispatch({ effects: foldEffect.of({ from: 16, to: 40 }) });
    await show("main.tex");
    await addCitation("@article{fresh,\n  title = {Edge Sensing}\n}", { key: "fresh" });

    await show("refs.bib");
    expect(editorText()).toContain("fresh");
    expect(foldedRanges(editorView().state).size).toBe(1);
    undo(editorView());
    expect(editorText()).toBe(`${KNUTH}% mine\n`);
    undo(editorView());
    expect(editorText()).toBe(KNUTH);
  });

  it("shows the Oleafly entry in the open bibliography and keeps it after the next keystroke", async () => {
    await openProject(LATEX_ENGINE, "main.tex", "refs.bib", { "main.tex": LATEX_MAIN, "refs.bib": KNUTH });

    const outcome = await citeOleafly();

    expect(outcome).toMatchObject({ kind: "added", path: "refs.bib" });
    expect(editorText()).toBe(useFilesStore.getState().files["refs.bib"].content);
    const saved = await typeAndSave("refs.bib", "\n");
    expect(saved).toContain("@software{oleafly,");
    expect(saved).toContain("knuth1984");
    undo(editorView());
    undo(editorView());
    expect(editorText()).toBe(KNUTH);
  });

  describe("in a Markdown note in Visual mode", () => {
    const NOTE = "---\ntitle: Notes\n---\n\nFirst words here.\n\nLast line.\n";
    const cited = (key: string) =>
      `---\ntitle: Notes\nbibliography: "refs.bib"\n---\n\nFirst words[@${key}] here.\n\nLast line.\n`;
    const FIRST_WORDS = 1 + "First words".length;

    beforeEach(async () => {
      resetZoteroCiteForTest();
      await openProject(MARKDOWN_ENGINE, "notes.md", "notes.md", { "notes.md": NOTE, "refs.bib": KNUTH });
      render(<WysiwygEditor wysiwyg />);
      await act(async () => {});
      getWysiwygEditor()?.commands.setTextSelection(FIRST_WORDS);
    });

    it("cites at the caret after it declares the bibliography", async () => {
      await act(() => addCitation("@article{fresh,\n  title = {Edge Sensing}\n}", { key: "fresh" }));
      flushWysiwygPendingEdits();
      expect(useFilesStore.getState().files["notes.md"].content).toBe(cited("fresh"));
    });

    it("keeps a Zotero citation when the bibliography is declared right after it", async () => {
      await act(async () => {
        expect(insertZoteroCitation(SMITH)).toBe("[@smith2020]");
        await ensureZoteroEntries([]);
      });
      flushWysiwygPendingEdits();
      expect(useFilesStore.getState().files["notes.md"].content).toBe(cited("smith2020"));
    });
  });

  it("leaves the library of another document in the folder alone", async () => {
    const files = {
      "thesis.tex": LATEX_MAIN.replace("refs", "thesis"),
      "thesis.bib": KNUTH,
      "letter.tex": "\\documentclass{article}\n\\begin{document}\nDear Ada,\n\\end{document}\n",
    };
    const { latexUnits: units } = project(files, "thesis.tex");
    if (!units) throw new Error("no documents found");
    useCompileRootStore.setState({ latexUnits: { projectId: "paper", units } });
    await openProject(LATEX_ENGINE, "thesis.tex", "letter.tex", files);

    expect(await addCitations([ENTRY])).toMatchObject({ imported: 1, errors: [], bibPath: "references.bib" });
    expect(useFilesStore.getState().files["thesis.bib"].content).toBe(KNUTH);

    await show("thesis.tex");
    expect(await addCitations([ENTRY])).toMatchObject({ imported: 1, errors: [], bibPath: "thesis.bib" });
  });

  describe("in a document that keeps its entries in filecontents", () => {
    const entry = (key: string) => `@book{${key},\n  title = {Known},\n  doi = {10.1/${key}}\n}\n`;
    const document = (entries: string, cited = "") =>
      [
        String.raw`\begin{filecontents*}[overwrite]{refs.bib}`,
        entries + String.raw`  \end{filecontents*}`,
        String.raw`\documentclass{article}`,
        String.raw`\begin{document}`,
        String.raw`See \cite{known}. Also ${cited}`,
        String.raw`\bibliography{refs}`,
        String.raw`\end{document}`,
        "",
      ].join("\n");
    const NEW = "@article{fresh,\n  title = {Edge Sensing},\n  author = {Ada Lovelace},\n  year = {2024}\n}";

    async function openDocument(entries: string, others: Record<string, string> = {}) {
      const main = document(entries);
      await openProject(LATEX_ENGINE, "main.tex", "main.tex", { "main.tex": main, ...others });
      getEditorView()?.dispatch({ selection: { anchor: main.indexOf("Also ") + "Also ".length } });
    }

    it("adds the entry there and cites it at the cursor", async () => {
      await openDocument(entry("known"));

      const result = await addCitation(NEW, { key: "fresh" });

      expect(result).toEqual({ key: "fresh", cite: String.raw`\cite{fresh}` });
      expect(editorText()).toBe(document(`${entry("known")}\n${NEW}\n`, String.raw`\cite{fresh}`));
      await typeAndSave("main.tex", "\n");
      expect(Object.keys(mocks.disk)).toEqual(["main.tex"]);
    });

    it("takes the entry and its citation back with one undo", async () => {
      await openDocument(entry("known"));
      await addCitation(NEW, { key: "fresh" });
      undo(editorView());
      expect(editorText()).toBe(document(entry("known")));
      expect(undoDepth(editorView().state)).toBe(0);

      await addCitations([ENTRY]);
      undo(editorView());
      expect(editorText()).toBe(document(entry("known")));
    });

    describe("citing from Zotero", () => {
      const CITED = document(`${entry("known")}\n@article{smith2020,\n  title = {Deep learning}\n}\n`, String.raw`\cite{smith2020}`);

      beforeEach(() => resetZoteroCiteForTest());

      async function cite() {
        expect(insertZoteroCitation(SMITH)).toBe(String.raw`\cite{smith2020}`);
        await ensureZoteroEntries([]);
      }

      it("takes back an entry that arrived after its citation, and adds both again", async () => {
        await openDocument(entry("known"));
        await cite();
        expect(editorText()).toBe(CITED);
        undo(editorView());
        expect(editorText()).toBe(document(entry("known")));
        await cite();
        expect(editorText()).toBe(CITED);
      });

      it("keeps what was typed while the entry was on its way", async () => {
        let arrive = () => {};
        mocks.exporting = new Promise((resolve) => {
          arrive = resolve;
        });
        await openDocument(entry("known"));
        const citing = cite();
        typeAtEnd("% typed\n");
        arrive();
        await citing;
        expect(editorText()).toBe(`${CITED}% typed\n`);
        undo(editorView());
        const cited = document(entry("known"), String.raw`\cite{smith2020}`);
        expect(editorText()).toBe(`${cited}% typed\n`);
      });
    });

    it("starts an empty block with it", async () => {
      await openDocument("");
      await addCitation(NEW, { key: "fresh", cite: false });
      expect(editorText()).toBe(document(`${NEW}\n`));
    });

    it("cites an entry it already has", async () => {
      await openDocument(entry("known"));
      expect(await addCitation(NEW.replace("year", "doi = {10.1/KNOWN},\n  year"))).toMatchObject({ key: "known" });
      expect(editorText()).toBe(document(entry("known"), String.raw`\cite{known}`));
    });

    it("takes a whole import, without what it already has", async () => {
      await openDocument(entry("known"));
      const known = { ...ENTRY, fields: { ...ENTRY.fields, doi: "10.1/known" } };
      expect(await addCitations([known, ENTRY])).toMatchObject({ imported: 1, duplicates: 1, errors: [], bibPath: "main.tex" });
      expect(editorText()).toContain("Edge Sensing");
      expect(Object.keys(mocks.disk)).toEqual(["main.tex"]);
    });

    it("leaves the block alone once the file is on disk, or when another file is chosen", async () => {
      await openDocument(entry("known"), { "refs.bib": KNUTH });
      expect(await addCitations([ENTRY])).toMatchObject({ bibPath: "refs.bib" });
      expect(editorText()).toBe(document(entry("known")));

      await openDocument(entry("known"), { "archive.bib": KNUTH });
      await addCitation(NEW, { bibliography: "archive.bib", key: "fresh", cite: false });
      expect(useFilesStore.getState().files["archive.bib"].content).toContain("fresh");
      expect(editorText()).toBe(document(entry("known")));
    });

    function closeDocument() {
      const { "main.tex": _closed, ...files } = useFilesStore.getState().files;
      useFilesStore.setState({ files, activePath: null });
    }

    it("reads the document from disk when it is not open", async () => {
      await openDocument(entry("known"));
      closeDocument();
      mocks.disk["main.tex"] = document(`% newer on disk\n${entry("known")}`);
      await addCitation(NEW, { key: "fresh", cite: false });
      expect(mocks.disk["main.tex"]).toBe(document(`% newer on disk\n${entry("known")}\n${NEW}\n`));
    });

    it("still adds to the .bib when the document can't be read", async () => {
      await openDocument(entry("known"), { "refs.bib": KNUTH });
      closeDocument();
      mocks.unreadable = "main.tex";
      expect(await addCitation(NEW, { key: "fresh", cite: false })).toEqual({ key: "fresh", cite: null });
      expect(mocks.disk["refs.bib"]).toContain("fresh");
    });
  });
});
