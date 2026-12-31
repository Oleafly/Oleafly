import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isolateHistory } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { useFolderAccessStore } from "@/store/folder-access";
import { analyzeProjectFile } from "@/lib/project-intelligence/analyze-file";
import { assembleProjectIntelligence } from "@/lib/project-intelligence/assemble";
import { lazyLegacyIndex } from "@/lib/project-intelligence/legacy-index";
import type { Sym } from "./types";
import { useCollabEditorGate } from "@/lib/collab-live-bridge";
import { setWysiwygEditor, setWysiwygVisible } from "@/components/editor/wysiwyg/controller";

const mocks = vi.hoisted(() => ({
  writeProjectFile: vi.fn(),
  setContent: vi.fn(),
  rebuildFromDisk: vi.fn(),
  renamePlan: vi.fn(),
  indexSymbolAt: vi.fn(),
  definitionFor: vi.fn(),
  updateFile: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  toastInfoUnique: vi.fn(),
  toastErrorUnique: vi.fn(),
  currentSource: vi.fn(),
  accepted: vi.fn(),
  symbolAt: vi.fn(),
  definitionsForUse: vi.fn(),
  referencesFor: vi.fn(),
  navigate: vi.fn(),
  showReferences: vi.fn(),
  openRename: vi.fn(),
  setRailTab: vi.fn(),
  toggleTree: vi.fn(),
}));

const settingsState = { showTree: true };

const filesState = {
  projectId: "project-1" as string | null,
  activePath: "main.tex" as string | null,
  manifestHome: "library" as string,
  tree: [] as Array<{ path: string; is_dir: boolean; read_only?: boolean }>,
  files: {} as Record<string, { content: string; dirty: boolean }>,
  setContent: mocks.setContent,
  writeProjectFile: mocks.writeProjectFile,
};

const indexState = {
  index: {
    renamePlan: mocks.renamePlan,
    symbolAt: mocks.indexSymbolAt,
    definitionFor: mocks.definitionFor,
  } as unknown,
  texts: {} as Record<string, string>,
  indexedTexts: undefined as Record<string, string> | undefined,
  intelligenceState: { status: "not_run", stale: false } as Record<string, unknown>,
  rebuildFromDisk: mocks.rebuildFromDisk,
  updateFile: mocks.updateFile,
};

vi.mock("@/store/files", () => ({
  useFilesStore: { getState: () => ({ ...filesState }) },
}));
vi.mock("@/store/project-index", () => ({
  useIndexStore: { getState: () => ({ ...indexState, indexedTexts: indexState.indexedTexts ?? indexState.texts }) },
}));
vi.mock("@/store/references", () => ({
  useReferencesStore: { getState: () => ({ show: mocks.showReferences }) },
}));
vi.mock("@/store/rename", () => ({
  useRenameStore: { getState: () => ({ open: mocks.openRename }) },
}));
vi.mock("@/store/settings", () => ({
  useSettingsStore: {
    getState: () => ({
      setRailTab: mocks.setRailTab,
      showTree: settingsState.showTree,
      toggleTree: mocks.toggleTree,
    }),
  },
}));
vi.mock("@/lib/project-intelligence/current", () => ({
  currentSourceProjectIntelligence: mocks.currentSource,
  acceptedProjectSnapshot: mocks.accepted,
}));
vi.mock("@/lib/project-intelligence/selectors", () => ({
  symbolAt: mocks.symbolAt,
  definitionsForUse: mocks.definitionsForUse,
  referencesFor: mocks.referencesFor,
}));
vi.mock("@/lib/project-intelligence/navigation", () => ({
  navigateToProjectRange: mocks.navigate,
}));
vi.mock("@/lib/toast", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    info: mocks.toastInfo,
    infoUnique: mocks.toastInfoUnique,
    errorUnique: mocks.toastErrorUnique,
  },
}));

import {
  NAVIGATION_LOOKUP_TOAST_KEY,
  applyProjectEdits,
  applyRename,
  explainMissingAnalysis,
  findReferences,
  goToDefinition,
  renamePreview,
  startRename,
  symbolLikeRanges,
} from "./nav";

const EDITOR_TEXT = "See \\ref{fig:x}.";
const UPDATING = "Project references are updating.";
const UNAVAILABLE = "Project reference analysis is unavailable.";

function editorView(text = EDITOR_TEXT, head = 8): EditorView {
  const lineAt = (pos: number) => {
    const from = text.lastIndexOf("\n", pos - 1) + 1;
    const end = text.indexOf("\n", pos);
    return { from, text: text.slice(from, end === -1 ? text.length : end) };
  };
  return {
    dispatch: vi.fn(),
    state: {
      doc: { toString: () => text, lineAt },
      selection: { main: { head } },
    },
  } as unknown as EditorView;
}

function expectNoPlainToasts() {
  expect(mocks.toastInfo).not.toHaveBeenCalled();
  expect(mocks.toastError).not.toHaveBeenCalled();
}

const SYMBOL: Sym = {
  kind: "label",
  name: "fig:old",
  file: "main.tex",
  from: 0,
  to: 8,
  nameFrom: 0,
  nameTo: 8,
} as unknown as Sym;

const view = { dispatch: vi.fn() } as unknown as EditorView;

beforeEach(() => {
  for (const fn of Object.values(mocks)) fn.mockReset();
  mocks.writeProjectFile.mockResolvedValue(undefined);
  mocks.rebuildFromDisk.mockResolvedValue(undefined);
  mocks.setContent.mockReturnValue(true);
  filesState.projectId = "project-1";
  filesState.activePath = "main.tex";
  filesState.manifestHome = "library";
  filesState.tree = [];
  filesState.files = {};
  indexState.texts = { "chapters/intro.tex": "See \\ref{fig:old}.\n" };
  indexState.indexedTexts = undefined;
  indexState.intelligenceState = { status: "not_run", stale: false };
  mocks.currentSource.mockReturnValue(null);
  mocks.accepted.mockReturnValue(null);
  settingsState.showTree = true;
});

describe("applyRename", () => {
  it("writes a closed file through the files store so the tree refreshes", async () => {
    mocks.renamePlan.mockReturnValue({
      collision: false,
      fileCount: 1,
      edits: [
        { file: "chapters/intro.tex", from: 9, to: 16, newText: "fig:new" },
      ],
    });

    await applyRename(view, SYMBOL, "fig:new");

    expect(mocks.writeProjectFile).toHaveBeenCalledWith(
      "project-1",
      "chapters/intro.tex",
      "See \\ref{fig:new}.\n",
    );
    expect(mocks.setContent).not.toHaveBeenCalled();
    expect(mocks.rebuildFromDisk).toHaveBeenCalled();
  });

  it("edits an open buffer in place instead of writing it", async () => {
    filesState.files = {
      "chapters/intro.tex": { content: "See \\ref{fig:old}.\n", dirty: false },
    };
    mocks.renamePlan.mockReturnValue({
      collision: false,
      fileCount: 1,
      edits: [
        { file: "chapters/intro.tex", from: 9, to: 16, newText: "fig:new" },
      ],
    });

    await applyRename(view, SYMBOL, "fig:new");

    expect(mocks.setContent).toHaveBeenCalledWith(
      "chapters/intro.tex",
      "See \\ref{fig:new}.\n",
      { bumpVersion: false },
    );
    expect(mocks.writeProjectFile).not.toHaveBeenCalled();
  });

  it("reports a partial rename instead of claiming success", async () => {
    indexState.texts = {
      "chapters/intro.tex": "See \\ref{fig:old}.\n",
      "chapters/method.tex": "Also \\ref{fig:old}.\n",
    };
    mocks.writeProjectFile.mockRejectedValueOnce(new Error("read only"));
    mocks.renamePlan.mockReturnValue({
      collision: false,
      fileCount: 2,
      edits: [
        { file: "chapters/intro.tex", from: 9, to: 16, newText: "fig:new" },
        { file: "chapters/method.tex", from: 10, to: 17, newText: "fig:new" },
      ],
    });

    await applyRename(view, SYMBOL, "fig:new");

    expect(mocks.writeProjectFile).toHaveBeenCalledTimes(2);
    expect(mocks.rebuildFromDisk).toHaveBeenCalled();
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledWith(
      'Renamed to "fig:new" in 1 of 2 files. Could not write chapters/intro.tex.',
    );
  });

  it("names every file it could not write", async () => {
    indexState.texts = {
      "chapters/intro.tex": "See \\ref{fig:old}.\n",
      "chapters/method.tex": "Also \\ref{fig:old}.\n",
    };
    mocks.writeProjectFile.mockRejectedValue(new Error("read only"));
    mocks.renamePlan.mockReturnValue({
      collision: false,
      fileCount: 2,
      edits: [
        { file: "chapters/intro.tex", from: 9, to: 16, newText: "fig:new" },
        { file: "chapters/method.tex", from: 10, to: 17, newText: "fig:new" },
      ],
    });

    await applyRename(view, SYMBOL, "fig:new");

    expect(mocks.toastError).toHaveBeenCalledWith(
      'Renamed to "fig:new" in 0 of 2 files. Could not write chapters/intro.tex and chapters/method.tex.',
    );
  });

  it("counts the edits it actually applied when every write lands", async () => {
    indexState.texts = {
      "chapters/intro.tex": "See \\ref{fig:old} and \\ref{fig:old}.\n",
    };
    mocks.renamePlan.mockReturnValue({
      collision: false,
      fileCount: 1,
      edits: [
        { file: "chapters/intro.tex", from: 9, to: 16, newText: "fig:new" },
        { file: "chapters/intro.tex", from: 27, to: 34, newText: "fig:new" },
      ],
    });

    await applyRename(view, SYMBOL, "fig:new");

    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      'Renamed to "fig:new" (2 edits in 1 file)',
    );
  });

  it("leaves a Typst label of the same name alone when renaming a LaTeX label", async () => {
    const sources = {
      "paper.tex": "\\label{eq:mae}\nSee \\eqref{eq:mae}.\n",
      "paper.typ": "$ x $ <eq:mae>\nSee @eq:mae.\n",
    };
    const index = lazyLegacyIndex(
      assembleProjectIntelligence({
        identity: { projectId: "project-1", projectRevision: 1, requestGeneration: 1 },
        files: Object.fromEntries(
          Object.entries(sources).map(([path, text]) => [path, analyzeProjectFile(path, text, 1)]),
        ),
        knownFiles: Object.keys(sources),
        stats: {
          fileCount: 2,
          characterCount: 0,
          parsedFileCount: 2,
          reusedFileCount: 0,
          durationMs: 0,
        },
      }),
    );
    const previous = indexState.index;
    indexState.index = index;
    indexState.texts = { ...sources };
    try {
      const label = index.defs.find((symbol) => symbol.kind === "label" && symbol.file === "paper.tex");
      await applyRename(view, label as Sym, "eq:new");

      expect(mocks.writeProjectFile).toHaveBeenCalledTimes(1);
      expect(mocks.writeProjectFile).toHaveBeenCalledWith(
        "project-1",
        "paper.tex",
        "\\label{eq:new}\nSee \\eqref{eq:new}.\n",
      );
    } finally {
      indexState.index = previous;
    }
  });
});

describe("applyRename in a file that links outside the folder", () => {
  const LINKED = { path: "refs.bib", is_dir: false, read_only: true };
  const KEY: Sym = { ...SYMBOL, kind: "bibentry", name: "old2020", file: "refs.bib" } as Sym;

  beforeEach(() => {
    filesState.manifestHome = "folder";
    filesState.tree = [{ path: "main.tex", is_dir: false }, LINKED];
    indexState.texts = {
      "main.tex": "See \\cite{old2020}.\n",
      "refs.bib": "@misc{old2020,}\n",
    };
  });

  it("does not count a linked bibliography it could not change", async () => {
    filesState.files = { "refs.bib": { content: "@misc{old2020,}\n", dirty: false } };
    mocks.setContent.mockImplementation((path: string) => path !== "refs.bib");
    mocks.renamePlan.mockReturnValue({
      collision: false,
      fileCount: 2,
      edits: [
        { file: "main.tex", from: 10, to: 17, newText: "new2021" },
        { file: "refs.bib", from: 6, to: 13, newText: "new2021" },
      ],
    });
    filesState.activePath = "chapters/intro.tex";

    await applyRename(view, KEY, "new2021");

    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledWith(
      'Renamed to "new2021" in 1 of 2 files. Could not write refs.bib.',
    );
  });

  it("leaves an open linked bibliography untouched in the editor", async () => {
    filesState.activePath = "refs.bib";
    filesState.files = { "refs.bib": { content: "@misc{old2020,}\n", dirty: false } };
    const editor = { dispatch: vi.fn() } as unknown as EditorView;
    mocks.renamePlan.mockReturnValue({
      collision: false,
      fileCount: 1,
      edits: [{ file: "refs.bib", from: 6, to: 13, newText: "new2021" }],
    });

    await applyRename(editor, KEY, "new2021");

    expect(editor.dispatch).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledWith(
      'Renamed to "new2021" in 0 of 1 files. Could not write refs.bib.',
    );
  });
});

describe("renaming in a read-only folder", () => {
  beforeEach(() => {
    useFolderAccessStore.setState({
      projectId: "project-1",
      status: { read_only: true, synced_with: null },
    });
  });

  afterEach(() => {
    useFolderAccessStore.getState().reset(null);
  });

  it("does not open the rename box and says the folder is read-only", () => {
    const label = { kind: "label", name: "fig:x", file: "main.tex" };
    mocks.indexSymbolAt.mockReturnValue(label);
    mocks.definitionFor.mockReturnValue(label);

    expect(startRename(editorView())).toBe(true);
    expect(mocks.openRename).not.toHaveBeenCalled();
    expect(mocks.toastInfoUnique).toHaveBeenCalledWith(
      NAVIGATION_LOOKUP_TOAST_KEY,
      enShell.openedFolder.readOnly.banner,
    );
  });

  it("changes no file and says the folder is read-only", async () => {
    const editor = { dispatch: vi.fn() } as unknown as EditorView;
    mocks.renamePlan.mockReturnValue({
      collision: false,
      fileCount: 2,
      edits: [
        { file: "main.tex", from: 5, to: 12, newText: "fig:new" },
        { file: "chapters/intro.tex", from: 9, to: 16, newText: "fig:new" },
      ],
    });

    await expect(applyRename(editor, SYMBOL, "fig:new")).resolves.toBe("skipped");

    expect(editor.dispatch).not.toHaveBeenCalled();
    expect(mocks.setContent).not.toHaveBeenCalled();
    expect(mocks.writeProjectFile).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledWith(enShell.openedFolder.readOnly.banner);
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
  });
});

describe("applyRename outcomes", () => {
  it("keeps the collision error for a name that already exists", async () => {
    mocks.renamePlan.mockReturnValue({ collision: true, fileCount: 0, edits: [] });

    await expect(applyRename(view, SYMBOL, "fig:new")).resolves.toBe("collision");
    expect(mocks.toastError).toHaveBeenCalledWith('"fig:new" already exists.');
    expect(mocks.writeProjectFile).not.toHaveBeenCalled();
  });

  it("reports each result so the caller can react", async () => {
    mocks.renamePlan.mockReturnValue({ collision: false, fileCount: 0, edits: [] });
    await expect(applyRename(view, SYMBOL, "fig:old")).resolves.toBe("unchanged");

    mocks.renamePlan.mockReturnValue({
      collision: false,
      fileCount: 1,
      edits: [
        { file: "chapters/intro.tex", from: 9, to: 16, newText: "fig:new" },
      ],
    });
    await expect(applyRename(view, SYMBOL, "fig:new")).resolves.toBe("renamed");
  });
});

describe("symbol lookups", () => {
  const snapshot = { identity: { projectId: "project-1" } };
  const use = {
    id: "use:fig",
    name: "fig:x",
    kind: "reference",
    definitionIds: [],
  };

  it("finds a command whose backslash is right after the caret, as inside the braces of \\newcommand", () => {
    const text = "\\newcommand{\\keeper}{Ada}";
    const definition = { id: "def:keeper", name: "keeper", kind: "macro" };
    mocks.currentSource.mockReturnValue({ snapshot, path: "main.tex" });
    mocks.symbolAt.mockImplementation((_snapshot: unknown, _path: string, offset: number) =>
      offset >= 13 && offset < 19 ? definition : null,
    );
    mocks.referencesFor.mockReturnValue([]);

    expect(goToDefinition(editorView(text, 12))).toBe(true);
    expect(mocks.toastInfoUnique).toHaveBeenLastCalledWith(NAVIGATION_LOOKUP_TOAST_KEY, 'No references to "keeper"');
    expect(goToDefinition(editorView(text, 11))).toBe(false);
  });

  it("answers a missing definition under the shared lookup key", () => {
    mocks.currentSource.mockReturnValue({ snapshot, path: "main.tex" });
    mocks.symbolAt.mockReturnValue(use);
    mocks.definitionsForUse.mockReturnValue([]);

    expect(goToDefinition(editorView())).toBe(true);
    expect(goToDefinition(editorView())).toBe(true);

    expect(mocks.toastInfoUnique).toHaveBeenCalledTimes(2);
    expect(mocks.toastInfoUnique).toHaveBeenLastCalledWith(
      NAVIGATION_LOOKUP_TOAST_KEY,
      'No definition found for "fig:x"',
    );
    expectNoPlainToasts();
  });

  it("answers missing references under the same key", () => {
    const definition = {
      id: "def:fig",
      name: "fig:x",
      kind: "label",
      location: { file: "main.tex", range: { from: 0, to: 1 } },
    };
    mocks.currentSource.mockReturnValue({ snapshot, path: "main.tex" });
    mocks.symbolAt.mockReturnValue(use);
    mocks.definitionsForUse.mockReturnValue([definition]);
    mocks.referencesFor.mockReturnValue([]);

    expect(findReferences(editorView())).toBe(true);
    expect(mocks.toastInfoUnique).toHaveBeenCalledWith(
      NAVIGATION_LOOKUP_TOAST_KEY,
      'No references to "fig:x"',
    );
    expectNoPlainToasts();
  });

  it("explains failed analysis with the localized reason and never the raw failure text", () => {
    indexState.intelligenceState = {
      status: "error",
      stale: false,
      failure: {
        message: "worker exploded at /Users/private/project",
        reason: { key: "timedOut" },
      },
    };

    expect(goToDefinition(editorView())).toBe(true);
    expect(findReferences(editorView())).toBe(true);

    expect(mocks.toastErrorUnique).toHaveBeenCalledTimes(2);
    expect(mocks.toastErrorUnique).toHaveBeenCalledWith(
      NAVIGATION_LOOKUP_TOAST_KEY,
      "Project intelligence timed out.",
    );
    expectNoPlainToasts();
  });

  it("falls back to the catalog text when a failure has no reason", () => {
    indexState.intelligenceState = {
      status: "unavailable",
      stale: false,
      failure: { message: "raw backend text" },
    };

    expect(goToDefinition(editorView())).toBe(true);
    expect(mocks.toastErrorUnique).toHaveBeenCalledWith(
      NAVIGATION_LOOKUP_TOAST_KEY,
      UNAVAILABLE,
    );
  });

  it("says references are updating while analysis catches up with an edit", () => {
    indexState.intelligenceState = { status: "running", stale: false };
    expect(goToDefinition(editorView())).toBe(true);

    indexState.intelligenceState = { status: "success", stale: false };
    mocks.accepted.mockReturnValue({ fileStates: { "main.tex": {} } });
    indexState.texts = { "main.tex": "See \\ref{fig:y}." };
    expect(findReferences(editorView())).toBe(true);

    expect(mocks.toastInfoUnique).toHaveBeenCalledTimes(2);
    expect(mocks.toastInfoUnique).toHaveBeenLastCalledWith(
      NAVIGATION_LOOKUP_TOAST_KEY,
      UPDATING,
    );
    expectNoPlainToasts();
  });

  it("stays quiet while analysis updates when the caret is on plain text", () => {
    indexState.intelligenceState = { status: "running", stale: false };
    const plain = editorView("Plain prose with no symbols.", 5);

    expect(goToDefinition(plain)).toBe(false);
    expect(findReferences(plain)).toBe(false);

    expect(mocks.toastInfoUnique).not.toHaveBeenCalled();
    expectNoPlainToasts();
  });

  it("does not explain an update for a pointer lookup", () => {
    indexState.intelligenceState = { status: "running", stale: false };

    expect(goToDefinition(editorView(), "pointer")).toBe(false);

    expect(mocks.toastInfoUnique).not.toHaveBeenCalled();
    expectNoPlainToasts();
  });

  it("returns false without a toast when no analysis applies, so the caller can answer", () => {
    expect(goToDefinition(editorView())).toBe(false);
    expect(findReferences(editorView())).toBe(false);

    expect(mocks.toastInfoUnique).not.toHaveBeenCalled();
    expect(mocks.toastErrorUnique).not.toHaveBeenCalled();
    expectNoPlainToasts();
  });

  it("answers a symbol that cannot be renamed under the lookup key", () => {
    const section = { kind: "section", name: "Intro", file: "main.tex" };
    mocks.indexSymbolAt.mockReturnValue(section);
    mocks.definitionFor.mockReturnValue(section);

    expect(startRename(editorView())).toBe(true);
    expect(mocks.openRename).not.toHaveBeenCalled();
    expect(mocks.toastInfoUnique).toHaveBeenCalledWith(
      NAVIGATION_LOOKUP_TOAST_KEY,
      "This symbol cannot be renamed.",
    );
    expectNoPlainToasts();
  });
});

const SYMBOL_LIKE_TABLE: ReadonlyArray<readonly [string, ReadonlyArray<readonly [number, number]>]> = [
  ["\\ref", [[0, 4]]],
  ["\\Ref", [[0, 4]]],
  ["\\ref{fig:x}", [[0, 11]]],
  ["See \\ref{fig:x}.", [[4, 15]]],
  ["\\section*{Intro}", [[0, 16]]],
  ["\\ref*{x}", [[0, 8]]],
  ["\\ref**", [[0, 5]]],
  ["\\cite[p.~4]{knuth}", [[0, 18]]],
  ["\\cite[p.~4]", [[0, 11]]],
  ["\\cite[p]x", [[0, 8]]],
  ["\\includegraphics[width=\\linewidth]{a.png}", [[0, 41]]],
  ["\\ref[]{}", [[0, 8]]],
  ["\\ref{}", [[0, 6]]],
  ["\\ref{fig:x", [[0, 10]]],
  ["\\cite[p. 4", [[0, 5]]],
  ["\\ref[a]{b", [[0, 9]]],
  ["\\ref[a]}", [[0, 7]]],
  ["\\ref[{]", [[0, 7]]],
  ["\\ref{a}{b}", [[0, 7]]],
  ["\\ref[a][b]", [[0, 7]]],
  ["\\ref{a}[b]", [[0, 7]]],
  ["\\ref{\\label{x}}", [[0, 14]]],
  ["\\ref {x}", [[0, 4]]],
  ["\\ref{a\nb}", [[0, 6]]],
  ["\\cite[a\nb]{c}", [[0, 5]]],
  ["\\foo@bar", [[0, 8]]],
  ["\\makeatletter\\@author", [[0, 13], [13, 21]]],
  ["\\a@b1", [[0, 4]]],
  ["\\foo\\bar", [[0, 4], [4, 8]]],
  ["\\cite{a}\\cite{b}", [[0, 8], [8, 16]]],
  ["\\\\", []],
  ["\\\\ref", [[1, 5]]],
  ["\\1", []],
  ["\\*", []],
  ["\\_x", []],
  ["\\é", []],
  ["\\", []],
  ["@article{knuth84,", [[0, 8]]],
  ["@fig:x.y-z_1", [[0, 12]]],
  ["email@example.com", [[5, 17]]],
  ["a@b@c", [[1, 3], [3, 5]]],
  ["@", []],
  ["@@", []],
  ["@ foo", []],
  ["@é", []],
  ["<fig:x>", [[0, 7]]],
  ["<a-b.c:d_1>", [[0, 11]]],
  ["<<a>>", [[1, 4]]],
  ["<>", []],
  ["<a b>", []],
  ["<a", []],
  ["a < b > c", []],
  ["<a\\b>", [[2, 4]]],
  ["<@a>", [[1, 3]]],
  ["\\a{<b>}", [[0, 7]]],
  ["\\ref{@key} and @other <tag>", [[0, 10], [15, 21], [22, 27]]],
  ["Plain prose with no symbols.", []],
  ["", []],
];

describe("symbol-like text under the caret", () => {
  it.each(SYMBOL_LIKE_TABLE)("finds the symbol-like spans in %j", (text, ranges) => {
    expect(symbolLikeRanges(text)).toEqual(ranges);
  });

  it("explains an update only when the caret touches a span, ends included", () => {
    indexState.intelligenceState = { status: "running", stale: false };
    for (const [text, ranges] of SYMBOL_LIKE_TABLE) {
      if (text.includes("\n")) continue;
      for (let column = 0; column <= text.length; column++) {
        const touches = ranges.some(([start, end]) => column >= start && column <= end);
        expect(goToDefinition(editorView(text, column)), `${JSON.stringify(text)} at ${column}`).toBe(touches);
      }
    }
  });
});

describe("local lookups through project intelligence", () => {
  const snapshot = { identity: { projectId: "project-1", projectRevision: 2, requestGeneration: 5 } };
  const use = { id: "use:fig", name: "fig:x", kind: "reference", definitionIds: ["def:a", "def:b"] };
  const definitionA = {
    id: "def:a",
    name: "fig:x",
    kind: "label",
    location: { file: "chapters/a.tex", range: { from: 3, to: 9 } },
  };
  const definitionB = { ...definitionA, id: "def:b", location: { file: "chapters/b.tex", range: { from: 1, to: 2 } } };

  beforeEach(() => {
    mocks.currentSource.mockReturnValue({ snapshot, path: "main.tex" });
  });

  it("returns false when the caret is on no symbol", () => {
    mocks.symbolAt.mockReturnValue(null);

    expect(goToDefinition(editorView())).toBe(false);
    expect(findReferences(editorView())).toBe(false);
    expect(mocks.symbolAt).toHaveBeenCalledWith(snapshot, "main.tex", 8);
    expect(mocks.symbolAt).toHaveBeenCalledWith(snapshot, "main.tex", 7);
    expect(mocks.toastInfoUnique).not.toHaveBeenCalled();
  });

  it("looks up only the caret position at the start of the document", () => {
    mocks.symbolAt.mockReturnValue(null);

    expect(goToDefinition(editorView(EDITOR_TEXT, 0))).toBe(false);
    expect(mocks.symbolAt).toHaveBeenCalledTimes(1);
    expect(mocks.symbolAt).toHaveBeenCalledWith(snapshot, "main.tex", 0);
  });

  it("uses the symbol just before the caret when the caret sits after it", () => {
    mocks.symbolAt.mockImplementation((_snapshot, _path, offset: number) => (offset === 7 ? use : null));
    mocks.definitionsForUse.mockReturnValue([definitionA]);

    expect(goToDefinition(editorView())).toBe(true);
    expect(mocks.navigate).toHaveBeenCalledWith({
      path: "chapters/a.tex",
      range: { from: 3, to: 9 },
      source: "editor",
    });
  });

  it("lists every definition when a use resolves to several and opens the tree", () => {
    settingsState.showTree = false;
    mocks.symbolAt.mockReturnValue(use);
    mocks.definitionsForUse.mockReturnValue([definitionA, definitionB]);

    expect(goToDefinition(editorView())).toBe(true);
    expect(mocks.showReferences).toHaveBeenCalledWith({
      ...snapshot.identity,
      mode: "definitions",
      targetId: "use:fig",
      title: "Definitions for fig:x",
    });
    expect(mocks.setRailTab).toHaveBeenCalledWith("refs");
    expect(mocks.toggleTree).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it("keeps an open tree open when listing definitions", () => {
    mocks.symbolAt.mockReturnValue(use);
    mocks.definitionsForUse.mockReturnValue([definitionA, definitionB]);

    expect(findReferences(editorView())).toBe(true);
    expect(mocks.showReferences).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "definitions", targetId: "use:fig" }),
    );
    expect(mocks.toggleTree).not.toHaveBeenCalled();
  });

  it("treats go to definition on a definition as find references", () => {
    mocks.symbolAt.mockReturnValue(definitionA);
    mocks.referencesFor.mockReturnValue([{ id: "use:1" }]);

    expect(goToDefinition(editorView())).toBe(true);
    expect(mocks.definitionsForUse).not.toHaveBeenCalled();
    expect(mocks.referencesFor).toHaveBeenCalledWith(snapshot, "def:a");
    expect(mocks.showReferences).toHaveBeenCalledWith({
      ...snapshot.identity,
      mode: "references",
      targetId: "def:a",
      title: "References to fig:x",
    });
  });

  it("says there is no definition when a use has none", () => {
    mocks.symbolAt.mockReturnValue({ ...use, definitionIds: [] });
    mocks.definitionsForUse.mockReturnValue([]);

    expect(findReferences(editorView())).toBe(true);
    expect(mocks.toastInfoUnique).toHaveBeenCalledWith(
      NAVIGATION_LOOKUP_TOAST_KEY,
      'No definition found for "fig:x"',
    );
    expect(mocks.showReferences).not.toHaveBeenCalled();
  });

  it("lists references of a use with a single definition", () => {
    mocks.symbolAt.mockReturnValue(use);
    mocks.definitionsForUse.mockReturnValue([definitionA]);
    mocks.referencesFor.mockReturnValue([{ id: "use:1" }, { id: "use:2" }]);

    expect(findReferences(editorView())).toBe(true);
    expect(mocks.showReferences).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "references", targetId: "def:a" }),
    );
  });
});

describe("explainMissingAnalysis", () => {
  it("returns false without an active file", () => {
    indexState.intelligenceState = { status: "success", stale: false };
    filesState.activePath = null;

    expect(explainMissingAnalysis()).toBe(false);
    expect(mocks.toastInfoUnique).not.toHaveBeenCalled();
  });

  it("returns false when the accepted snapshot does not track the file", () => {
    indexState.intelligenceState = { status: "success", stale: false };
    mocks.accepted.mockReturnValue({ fileStates: {} });

    expect(explainMissingAnalysis("changed")).toBe(false);
  });

  it("compares the open buffer with the indexed text when no editor text is given", () => {
    indexState.intelligenceState = { status: "success", stale: false };
    mocks.accepted.mockReturnValue({ fileStates: { "main.tex": {} } });
    filesState.files = { "main.tex": { content: "new text", dirty: true } };
    indexState.texts = { "main.tex": "old text" };

    expect(explainMissingAnalysis()).toBe(true);
    expect(mocks.toastInfoUnique).toHaveBeenCalledWith(NAVIGATION_LOOKUP_TOAST_KEY, UPDATING);

    mocks.toastInfoUnique.mockReset();
    indexState.texts = { "main.tex": "new text" };
    expect(explainMissingAnalysis()).toBe(false);
    expect(mocks.toastInfoUnique).not.toHaveBeenCalled();
  });

  it("returns false when neither the editor nor the store has text", () => {
    indexState.intelligenceState = { status: "success", stale: false };
    mocks.accepted.mockReturnValue({ fileStates: { "main.tex": {} } });

    expect(explainMissingAnalysis()).toBe(false);
  });

  it("explains a pending edit even when analysis is current", () => {
    indexState.intelligenceState = { status: "success", stale: false };

    expect(explainMissingAnalysis(undefined, true)).toBe(true);
    expect(mocks.toastInfoUnique).toHaveBeenCalledWith(NAVIGATION_LOOKUP_TOAST_KEY, UPDATING);
  });

  it("explains a stale analysis as updating", () => {
    indexState.intelligenceState = { status: "success", stale: true };

    expect(explainMissingAnalysis()).toBe(true);
    expect(mocks.toastInfoUnique).toHaveBeenCalledWith(NAVIGATION_LOOKUP_TOAST_KEY, UPDATING);
  });
});

describe("local rename entry", () => {
  it("returns false without an active file", () => {
    filesState.activePath = null;

    expect(startRename(editorView())).toBe(false);
    expect(mocks.updateFile).not.toHaveBeenCalled();
    expect(mocks.openRename).not.toHaveBeenCalled();
  });

  it("returns false when the caret is on no symbol", () => {
    mocks.indexSymbolAt.mockReturnValue(null);

    expect(startRename(editorView())).toBe(false);
    expect(mocks.updateFile).toHaveBeenCalledWith("main.tex", EDITOR_TEXT);
    expect(mocks.indexSymbolAt).toHaveBeenCalledWith("main.tex", 8);
  });

  it("opens the rename box on the definition of a renamable use", () => {
    const use = { kind: "ref", name: "fig:x", file: "main.tex" };
    const label = { kind: "label", name: "fig:x", file: "chapters/a.tex" };
    mocks.indexSymbolAt.mockReturnValue(use);
    mocks.definitionFor.mockReturnValue(label);

    expect(startRename(editorView())).toBe(true);
    expect(mocks.definitionFor).toHaveBeenCalledWith(use);
    expect(mocks.openRename).toHaveBeenCalledWith(label);
  });

  it("renames the symbol itself when it has no separate definition", () => {
    const macro = { kind: "macro", name: "\\foo", file: "main.tex" };
    mocks.indexSymbolAt.mockReturnValue(macro);
    mocks.definitionFor.mockReturnValue(undefined);

    expect(startRename(editorView())).toBe(true);
    expect(mocks.openRename).toHaveBeenCalledWith(macro);
  });
});

describe("renamePreview", () => {
  const index = { renamePlan: vi.fn() };

  beforeEach(() => {
    index.renamePlan.mockReset();
  });

  it("asks the index for a plan when the name changes", () => {
    const plan = { collision: false, fileCount: 1, edits: [] };
    index.renamePlan.mockReturnValue(plan);

    expect(renamePreview(index as never, SYMBOL, "fig:new")).toBe(plan);
    expect(index.renamePlan).toHaveBeenCalledWith(SYMBOL, "fig:new");
  });

  it("has no plan without an index, a name, or a change", () => {
    expect(renamePreview(null, SYMBOL, "fig:new")).toBeNull();
    expect(renamePreview(index as never, SYMBOL, "")).toBeNull();
    expect(renamePreview(index as never, SYMBOL, "fig:old")).toBeNull();
    expect(index.renamePlan).not.toHaveBeenCalled();
  });
});

describe("renaming in a text that changed after it was analysed", () => {
  const ANALYSED = "See \\ref{fig:old}.\n";
  const plan = (...files: string[]) => {
    indexState.texts = Object.fromEntries(files.map((file) => [file, ANALYSED]));
    mocks.renamePlan.mockReturnValue({
      collision: false,
      fileCount: files.length,
      edits: files.map((file) => ({ file, from: 9, to: 16, newText: "fig:new" })),
    });
  };

  it("changes the name where it is now in the document on screen", async () => {
    plan("main.tex");
    const shown = editorView(`\n${ANALYSED}`, 0);
    await expect(applyRename(shown, SYMBOL, "fig:new")).resolves.toBe("renamed");
    expect(shown.dispatch).toHaveBeenCalledExactlyOnceWith({
      changes: [{ from: 10, to: 17, insert: "fig:new" }],
      annotations: isolateHistory.of("full"),
    });
  });

  it("changes the document on screen before it waits for other files", async () => {
    plan("chapters/intro.tex", "main.tex");
    const shown = editorView(ANALYSED, 0);
    const changedFirst: boolean[] = [];
    mocks.writeProjectFile.mockImplementation(async () => {
      changedFirst.push(vi.mocked(shown.dispatch).mock.calls.length === 1);
    });
    await expect(applyRename(shown, SYMBOL, "fig:new")).resolves.toBe("renamed");
    expect(changedFirst).toEqual([true]);
  });

  it("changes the name where it is now in an open file in the background", async () => {
    plan("chapters/intro.tex");
    filesState.files = { "chapters/intro.tex": { content: `Reloaded from disk.\n${ANALYSED}`, dirty: false } };
    await expect(applyRename(view, SYMBOL, "fig:new")).resolves.toBe("renamed");
    expect(mocks.setContent).toHaveBeenCalledExactlyOnceWith(
      "chapters/intro.tex",
      "Reloaded from disk.\nSee \\ref{fig:new}.\n",
      { bumpVersion: false },
    );
  });

  it("changes the name where it is now in a closed file", async () => {
    plan("chapters/intro.tex");
    indexState.indexedTexts = indexState.texts;
    indexState.texts = { "chapters/intro.tex": `Pulled from Git.\n${ANALYSED}` };
    await expect(applyRename(view, SYMBOL, "fig:new")).resolves.toBe("renamed");
    expect(mocks.writeProjectFile).toHaveBeenCalledExactlyOnceWith(
      "project-1",
      "chapters/intro.tex",
      "Pulled from Git.\nSee \\ref{fig:new}.\n",
    );
  });

  it("leaves a file alone and names it when the name itself was changed", async () => {
    plan("main.tex");
    const shown = editorView("See \\ref{fig:bold}.\n", 0);
    await expect(applyRename(shown, SYMBOL, "fig:new")).resolves.toBe("partial");
    expect(shown.dispatch).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledWith('Renamed to "fig:new" in 0 of 1 files. Could not write main.tex.');
  });

  it("does not bring back a file that was deleted", async () => {
    plan("chapters/intro.tex");
    indexState.indexedTexts = indexState.texts;
    indexState.texts = {};
    await applyRename(view, SYMBOL, "fig:new");
    expect(mocks.writeProjectFile).not.toHaveBeenCalled();
  });
});

describe("applyProjectEdits", () => {
  const PLANNED = "one word, two words\nthree words\n";
  const edit = (from: number) => ({ file: "main.tex", from, to: from + 4, newText: "term" });
  const edits = [edit(4), edit(14), edit(26)];

  it("changes the places that are still there and leaves the ones that changed", async () => {
    indexState.texts = { "main.tex": PLANNED };
    const shown = editorView("Zero.\none word, two wards\nthree words\n", 0);
    await expect(applyProjectEdits(shown, edits, { "main.tex": PLANNED })).resolves.toEqual({
      editedFiles: 1,
      editedCount: 2,
      unwritten: [],
      undo: {
        edits: [
          { file: "main.tex", from: 10, to: 14, newText: "word" },
          { file: "main.tex", from: 32, to: 36, newText: "word" },
        ],
        texts: { "main.tex": "Zero.\none term, two wards\nthree terms\n" },
      },
    });
    expect(shown.dispatch).toHaveBeenCalledExactlyOnceWith({
      changes: [
        { from: 10, to: 14, insert: "term" },
        { from: 32, to: 36, insert: "term" },
      ],
      annotations: isolateHistory.of("full"),
    });
    expect(mocks.rebuildFromDisk).toHaveBeenCalledOnce();
  });

  it("marks a read-only active editor as unwritten instead of counting it as edited", async () => {
    indexState.texts = { "main.tex": PLANNED };
    const readonlyView = editorView(PLANNED, 0);
    Object.defineProperty(readonlyView.state, "readOnly", { value: true });
    await expect(applyProjectEdits(readonlyView, edits, { "main.tex": PLANNED })).resolves.toEqual({
      editedFiles: 0,
      editedCount: 0,
      unwritten: ["main.tex"],
    });
    expect(readonlyView.dispatch).not.toHaveBeenCalled();
  });

  it("does not write a file in which nothing is left to change", async () => {
    filesState.activePath = null;
    indexState.texts = { "main.tex": "rewritten\n" };
    await expect(applyProjectEdits(null, edits, { "main.tex": PLANNED })).resolves.toEqual({
      editedFiles: 0,
      editedCount: 0,
      unwritten: [],
    });
    expect(mocks.writeProjectFile).not.toHaveBeenCalled();
  });

  it("writes every change of a closed file at once", async () => {
    filesState.activePath = null;
    indexState.texts = { "main.tex": PLANNED };
    await applyProjectEdits(null, [...edits].reverse(), { "main.tex": PLANNED });
    expect(mocks.writeProjectFile).toHaveBeenCalledExactlyOnceWith(
      "project-1",
      "main.tex",
      "one term, two terms\nthree terms\n",
    );
  });
});

describe("applyRename edge cases", () => {
  it("skips the rename when no index is loaded", async () => {
    const previous = indexState.index;
    indexState.index = null;
    try {
      await expect(applyRename(view, SYMBOL, "fig:new")).resolves.toBe("skipped");
      expect(mocks.toastError).not.toHaveBeenCalled();
      expect(mocks.rebuildFromDisk).not.toHaveBeenCalled();
    } finally {
      indexState.index = previous;
    }
  });

  it("edits the active file through the editor", async () => {
    filesState.activePath = "chapters/intro.tex";
    const text = "See \\ref{fig:old} or \\ref{fig:old}.\n";
    indexState.texts = { "chapters/intro.tex": text };
    const editor = editorView(text, 0);
    mocks.renamePlan.mockReturnValue({
      collision: false,
      fileCount: 1,
      edits: [
        { file: "chapters/intro.tex", from: 26, to: 33, newText: "fig:new" },
        { file: "chapters/intro.tex", from: 9, to: 16, newText: "fig:new" },
      ],
    });

    await expect(applyRename(editor, SYMBOL, "fig:new")).resolves.toBe("renamed");
    expect(editor.dispatch).toHaveBeenCalledWith({
      changes: [
        { from: 9, to: 16, insert: "fig:new" },
        { from: 26, to: 33, insert: "fig:new" },
      ],
      annotations: isolateHistory.of("full"),
    });
    expect(mocks.writeProjectFile).not.toHaveBeenCalled();
  });

  it("changes the page itself while Visual mode hides the source editor", async () => {
    filesState.activePath = "notes.md";
    filesState.files = { "notes.md": { content: "See @fig:old here.\n", dirty: false } };
    indexState.texts = { "notes.md": "See @fig:old here.\n" };
    const hidden = { dispatch: vi.fn() } as unknown as EditorView;
    mocks.renamePlan.mockReturnValue({
      collision: false,
      fileCount: 1,
      edits: [{ file: "notes.md", from: 5, to: 12, newText: "fig:new" }],
    });
    setWysiwygEditor({} as never);
    setWysiwygVisible(true);
    try {
      await expect(applyRename(hidden, SYMBOL, "fig:new")).resolves.toBe("renamed");
    } finally {
      setWysiwygVisible(false);
      setWysiwygEditor(null);
    }
    expect(hidden.dispatch).not.toHaveBeenCalled();
    expect(mocks.setContent).toHaveBeenCalledExactlyOnceWith("notes.md", "See @fig:new here.\n", { bumpVersion: true });
  });

  it("skips files whose indexed text is missing without counting them", async () => {
    mocks.renamePlan.mockReturnValue({
      collision: false,
      fileCount: 2,
      edits: [
        { file: "chapters/intro.tex", from: 9, to: 16, newText: "fig:new" },
        { file: "chapters/gone.tex", from: 0, to: 3, newText: "fig:new" },
      ],
    });

    await expect(applyRename(view, SYMBOL, "fig:new")).resolves.toBe("renamed");
    expect(mocks.writeProjectFile).toHaveBeenCalledTimes(1);
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Renamed to "fig:new" (1 edit in 1 file)');
  });

  it("does not write closed files when no project is open", async () => {
    filesState.projectId = null;
    mocks.renamePlan.mockReturnValue({
      collision: false,
      fileCount: 1,
      edits: [{ file: "chapters/intro.tex", from: 9, to: 16, newText: "fig:new" }],
    });

    await expect(applyRename(view, SYMBOL, "fig:new")).resolves.toBe("renamed");
    expect(mocks.writeProjectFile).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Renamed to "fig:new" (0 edits in 0 files)');
  });
});

describe("renaming a symbol in a live shared project", () => {
  const PLANNED = "See \\ref{fig:old}.\n";
  const RENAMED = "See \\ref{fig:new}.\n";
  const plan = () =>
    mocks.renamePlan.mockReturnValue({
      collision: false,
      fileCount: 1,
      edits: [{ file: "chapters/intro.tex", from: 9, to: 16, newText: "fig:new" }],
    });

  it("changes an open background file where the name is after a co-author's edit", async () => {
    useCollabEditorGate.setState({ projectId: "project-1", viewer: false, connecting: false });
    try {
      plan();
      filesState.files = { "chapters/intro.tex": { content: `Bob's new sentence.\n${PLANNED}`, dirty: false } };
      await applyRename(view, SYMBOL, "fig:new");
      expect(mocks.setContent).toHaveBeenCalledExactlyOnceWith("chapters/intro.tex", `Bob's new sentence.\n${RENAMED}`, {
        bumpVersion: false,
      });
      expect(mocks.writeProjectFile).not.toHaveBeenCalled();
    } finally {
      useCollabEditorGate.setState({ projectId: null, viewer: false, connecting: false });
    }
  });

  it("changes an open file that has unsaved edits", async () => {
    useCollabEditorGate.setState({ projectId: "project-1", viewer: false, connecting: false });
    try {
      plan();
      filesState.files = { "chapters/intro.tex": { content: `Typed but unsaved.\n${PLANNED}`, dirty: true } };
      await expect(applyRename(view, SYMBOL, "fig:new")).resolves.toBe("renamed");
      expect(mocks.setContent.mock.calls[0][1]).toBe(`Typed but unsaved.\n${RENAMED}`);
    } finally {
      useCollabEditorGate.setState({ projectId: null, viewer: false, connecting: false });
    }
  });

  it("merges the edit into a closed file from the text it was planned on", async () => {
    useCollabEditorGate.setState({ projectId: "project-1", viewer: false, connecting: false });
    try {
      mocks.renamePlan.mockReturnValue({
        collision: false,
        fileCount: 1,
        edits: [{ file: "chapters/intro.tex", from: 9, to: 16, newText: "fig:new" }],
      });
      await applyRename(view, SYMBOL, "fig:new");
      expect(mocks.writeProjectFile).toHaveBeenCalledWith(
        "project-1",
        "chapters/intro.tex",
        "See \\ref{fig:new}.\n",
        { base: "See \\ref{fig:old}.\n" },
      );
    } finally {
      useCollabEditorGate.setState({ projectId: null, viewer: false, connecting: false });
    }
  });
});
