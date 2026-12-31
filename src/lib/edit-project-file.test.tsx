// @vitest-environment jsdom

import { undo, undoDepth } from "@codemirror/commands";
import { foldedRanges, foldEffect } from "@codemirror/language";
import { EditorState, StateEffect } from "@codemirror/state";
import { act, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { editorText, editorView, renderStoreEditor, typeAtEnd } from "@/components/editor/test-editor-host";
import { setWysiwygEditor, setWysiwygVisible } from "@/components/editor/wysiwyg/controller";
import { LATEX_ENGINE } from "@/lib/document-engine";
import { useFilesStore } from "@/store/files";

const disk = vi.hoisted(() => ({ files: {} as Record<string, string> }));

vi.mock("@/lib/tauri", () => ({
  projectManifestHome: async () => "library",
  projectMutationGeneration: async () => 1,
  listFileTree: async () => ({ entries: useFilesStore.getState().tree, truncated: false }),
  readFileContent: async (_id: string, path: string) => disk.files[path] ?? "",
  writeFileContent: async (_id: string, path: string, content: string) => {
    disk.files[path] = content;
    return { path, generation: 1 };
  },
  mcpSetActiveProject: async () => {},
}));
vi.mock("@/lib/cross-window", () => ({ notifyProjectFilesChanged: vi.fn() }));

import { editOpenFile, writeProjectText } from "./edit-project-file";

const MAIN = "one\ntwo\nthree\n";
const BIB = "@book{a,\n  title = {A}\n}\n";

async function show(path: string) {
  await act(async () => useFilesStore.setState({ activePath: path }));
}

const stored = (path: string) => useFilesStore.getState().files[path].content;

beforeEach(async () => {
  const files = { "main.tex": MAIN, "refs.bib": BIB };
  disk.files = { ...files, "closed.bib": "" };
  await useFilesStore.getState().closeProject();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
  useFilesStore.setState({
    projectId: "paper",
    mainDoc: "main.tex",
    engine: LATEX_ENGINE,
    engineLoaded: true,
    tree: [...Object.keys(files).map((path) => ({ path, is_dir: false })), { path: "linked.bib", is_dir: false, read_only: true }],
    files: Object.fromEntries(Object.entries(files).map(([path, content]) => [path, { content, dirty: false }])),
    openTabs: Object.keys(files),
    activePath: "main.tex",
  });
  renderStoreEditor();
  await act(async () => {});
});

afterEach(() => {
  setWysiwygVisible(false);
  setWysiwygEditor(null);
  cleanup();
  vi.unstubAllGlobals();
});

describe("editOpenFile", () => {
  it("edits the file on screen as something undo can take back", () => {
    editorView().dispatch({ selection: { anchor: 5 } });
    expect(editOpenFile("main.tex", `zero\n${MAIN}`)).toBe(true);
    expect(editorText()).toBe(`zero\n${MAIN}`);
    expect(stored("main.tex")).toBe(editorText());
    expect(editorView().state.selection.main.head).toBe(10);

    undo(editorView());
    expect(editorText()).toBe(MAIN);
    expect(stored("main.tex")).toBe(MAIN);
  });

  it("leaves the text between two separate changes alone", () => {
    editorView().dispatch({ selection: { anchor: 5 } });
    const changes = [{ from: 0, to: 3, insert: "1" }, { from: 8, to: 13, insert: "3" }];
    expect(editOpenFile("main.tex", "1\ntwo\n3\n", { changes })).toBe(true);
    expect(editorText()).toBe("1\ntwo\n3\n");
    expect(editorView().state.selection.main.head).toBe(3);
  });

  it("keeps the undo history and folds of a file in another tab", async () => {
    await show("refs.bib");
    typeAtEnd("% mine\n");
    editorView().dispatch({ effects: foldEffect.of({ from: 8, to: 22 }) });
    await show("main.tex");

    const next = `${stored("refs.bib")}@book{b}\n`;
    expect(editOpenFile("refs.bib", next)).toBe(true);
    expect(editorText()).toBe(MAIN);

    await show("refs.bib");
    expect(editorText()).toBe(next);
    expect(foldedRanges(editorView().state).size).toBe(1);
    undo(editorView());
    expect(editorText()).toBe(`${BIB}% mine\n`);
    undo(editorView());
    expect(editorText()).toBe(BIB);
  });

  it("goes through the file store when the Visual editor is on top of the source", async () => {
    setWysiwygEditor({} as never);
    setWysiwygVisible(true);
    const version = useFilesStore.getState().docVersion;
    await act(async () => {
      expect(editOpenFile("main.tex", `zero\n${MAIN}`)).toBe(true);
    });
    expect(useFilesStore.getState().docVersion).toBe(version + 1);
    expect(editorText()).toBe(`zero\n${MAIN}`);
    expect(undoDepth(editorView().state)).toBe(0);
  });

  it("goes through the file store when the editor takes no edits", async () => {
    const locked = EditorState.transactionFilter.of((transaction) => (transaction.docChanged ? [] : transaction));
    editorView().dispatch({ effects: StateEffect.appendConfig.of(locked) });
    await act(async () => {
      expect(editOpenFile("main.tex", `zero\n${MAIN}`)).toBe(true);
    });
    expect(editorText()).toBe(`zero\n${MAIN}`);
  });

  it("refuses a file that can't be written", () => {
    useFilesStore.setState((state) => ({ files: { ...state.files, "linked.bib": { content: "", dirty: false } } }));
    expect(editOpenFile("linked.bib", "x")).toBe(false);
    expect(stored("linked.bib")).toBe("");
  });
});

describe("writeProjectText", () => {
  it("saves an open file, writes a closed one, and says when it can't", async () => {
    expect(await writeProjectText("paper", "refs.bib", `${BIB}%\n`, BIB)).toBe(true);
    expect(disk.files["refs.bib"]).toBe(`${BIB}%\n`);
    expect(await writeProjectText("paper", "closed.bib", BIB, "")).toBe(true);
    expect(disk.files["closed.bib"]).toBe(BIB);
    expect(useFilesStore.getState().files["closed.bib"]).toBeUndefined();

    useFilesStore.setState((state) => ({ files: { ...state.files, "linked.bib": { content: "", dirty: false } } }));
    expect(await writeProjectText("paper", "linked.bib", "x", "")).toBe(false);
  });
});
