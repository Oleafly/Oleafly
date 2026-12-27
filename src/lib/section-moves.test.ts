// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { EDITOR_COMMANDS, setEditorDocumentPath, setEditorView } from "@oleafly/editor";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import { useToastStore } from "@/store/toast";
import { runSectionAction, sectionActionsAvailable, sectionHostFor } from "./section-moves";

const PAPER = "\\documentclass{article}\n\\begin{document}\n\\section{One}\nfirst\n\\section{Two}\nsecond\n\\end{document}\n";
let view: EditorView | null = null;

function open(path: string, doc: string, readOnly = false): EditorView {
  view = new EditorView({ parent: document.body, state: EditorState.create({ doc, extensions: EditorState.readOnly.of(readOnly) }) });
  setEditorView(view);
  setEditorDocumentPath(path);
  useFilesStore.setState({ projectId: "p", mainDoc: "main.tex", activePath: path, files: { [path]: { content: doc, dirty: false } } } as never);
  return view;
}

const messages = () => useToastStore.getState().toasts.map((toast) => toast.message);

beforeEach(() => {
  useIndexStore.setState({ texts: {}, index: null } as never);
  useToastStore.setState({ toasts: [] });
});

afterEach(() => {
  view?.destroy();
  view = null;
  setEditorView(null);
  setEditorDocumentPath(null);
});

describe("sectionHostFor", () => {
  it("knows which documents have chapters", () => {
    const chapters = (source: string) => {
      useFilesStore.setState({ mainDoc: "main.tex", files: { "main.tex": { content: source, dirty: false } } } as never);
      return sectionHostFor("main.tex")?.chapters;
    };
    expect(chapters("\\documentclass{article}")).toBe(false);
    expect(chapters("\\documentclass[12pt]{scrreprt}")).toBe(true);
    expect(chapters("\\documentclass{book}")).toBe(true);
    expect(chapters("no class here")).toBe(false);
    useIndexStore.setState({ index: { defs: [{ kind: "section", level: 0 }] } } as never);
    expect(chapters("\\documentclass{mythesisclass}")).toBe(true);
  });

  it("names the language of a file, and none for files without sections", () => {
    expect(sectionHostFor("notes.typ")).toEqual({ language: "typst", chapters: false });
    expect(sectionHostFor("notes.md")).toEqual({ language: "markdown", chapters: false });
    expect(sectionHostFor("data.csv")).toBeNull();
    expect(sectionHostFor(null)).toBeNull();
  });
});

describe("runSectionAction", () => {
  it("moves the section it was asked about and gives the editor the focus", async () => {
    const editor = open("main.tex", PAPER);
    await runSectionAction("main.tex", PAPER.indexOf("\\section{Two}"), "Two", "up");
    expect(editor.state.doc.toString()).toBe(PAPER.replace("\\section{One}\nfirst\n\\section{Two}\nsecond\n", "\\section{Two}\nsecond\n\\section{One}\nfirst\n"));
    expect(document.activeElement).toBe(editor.contentDOM);
    expect(messages()).toEqual([]);
  });

  it("says why nothing moved", async () => {
    const editor = open("main.tex", PAPER);
    await runSectionAction("main.tex", PAPER.indexOf("\\section{One}"), "One", "up");
    expect(messages()).toHaveLength(1);
    expect(editor.state.doc.toString()).toBe(PAPER);
    editor.dispatch({ selection: { anchor: PAPER.indexOf("first") } });
    EDITOR_COMMANDS.promoteSection(editor);
    expect(messages()).toHaveLength(2);
  });

  it("leaves the document alone when the section is no longer there", async () => {
    const editor = open("main.tex", PAPER);
    await runSectionAction("main.tex", PAPER.indexOf("\\section{Two}"), "Something else", "up");
    expect(messages()).toHaveLength(1);
    useToastStore.setState({ toasts: [] });
    await runSectionAction("main.tex", PAPER.length + 50, "", "up");
    expect(messages()).toHaveLength(1);
    expect(editor.state.doc.toString()).toBe(PAPER);
  });

  it("opens the file of the section first", async () => {
    open("main.tex", PAPER);
    const openFile = vi.fn(async (path: string) => {
      view?.destroy();
      open(path, "\\section{A}\na\n\\section{B}\nb\n");
    });
    useFilesStore.setState({ openFile } as never);
    await runSectionAction("chapters/one.tex", 0, "A", "down");
    expect(openFile).toHaveBeenCalledWith("chapters/one.tex");
    expect(view?.state.doc.toString()).toBe("\\section{B}\nb\n\\section{A}\na\n");
  });
});

describe("sectionActionsAvailable", () => {
  it("needs a file with sections that can be edited", () => {
    expect(sectionActionsAvailable()).toBe(false);
    open("main.tex", PAPER);
    expect(sectionActionsAvailable()).toBe(true);
    view?.destroy();
    open("main.tex", PAPER, true);
    expect(sectionActionsAvailable()).toBe(false);
    view?.destroy();
    open("data.csv", "a,b");
    expect(sectionActionsAvailable()).toBe(false);
  });
});
