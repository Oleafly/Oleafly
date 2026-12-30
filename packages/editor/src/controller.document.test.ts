// @vitest-environment jsdom

import { history } from "@codemirror/commands";
import { indentUnit } from "@codemirror/language";
import { searchPanelOpen, search } from "@codemirror/search";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  editBackgroundDocument,
  editorFind,
  editorRedo,
  editorUndo,
  editorVimRedo,
  editorVimUndo,
  focusEditor,
  getCurrentLine,
  getEditorDocumentPath,
  getEditorView,
  gotoLine,
  gotoRange,
  insertAtCursor,
  insertEnvironment,
  insertListEnvironment,
  insertTemplate,
  insertText,
  registerBackgroundDocumentEditor,
  replaceRange,
  selectWordAt,
  selectWordNearLine,
  setEditorDocumentPath,
  setEditorView,
  subscribeEditorDocument,
  waitForEditorDocument,
  wordAtCursor,
  wrapSelection,
  wrapSelectionOrPlaceholder,
} from "./controller";

let view: EditorView | null = null;

function mount(doc: string, anchor = 0, head = anchor, extensions: Extension[] = []): EditorView {
  view = new EditorView({
    state: EditorState.create({ doc, selection: { anchor, head }, extensions: [history(), search(), ...extensions] }),
    parent: document.body,
  });
  setEditorView(view);
  return view;
}

afterEach(() => {
  setEditorView(null);
  view?.destroy();
  view = null;
  document.body.replaceChildren();
});

describe("tracking the document in the shared editor", () => {
  it("notifies subscribers immediately and on every change until they unsubscribe", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeEditorDocument(listener);
    expect(listener).toHaveBeenLastCalledWith(null, null);
    const editor = mount("text");
    expect(listener).toHaveBeenLastCalledWith(null, editor);
    setEditorDocumentPath("main.tex");
    expect(getEditorDocumentPath()).toBe("main.tex");
    expect(listener).toHaveBeenLastCalledWith("main.tex", editor);
    unsubscribe();
    setEditorDocumentPath("other.tex");
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it("forgets the document path when the view goes away", () => {
    mount("text");
    setEditorDocumentPath("main.tex");
    setEditorView(null);
    expect(getEditorView()).toBeNull();
    expect(getEditorDocumentPath()).toBeNull();
  });

  it("resolves at once when the document is already loaded", async () => {
    const editor = mount("text");
    setEditorDocumentPath("main.tex");
    await expect(waitForEditorDocument("main.tex")).resolves.toBe(editor);
  });

  it("resolves with nothing for an already aborted wait", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(waitForEditorDocument("main.tex", controller.signal)).resolves.toBeNull();
  });

  it("waits until the matching document is installed", async () => {
    const controller = new AbortController();
    const waiting = waitForEditorDocument("chapter.tex", controller.signal);
    const editor = mount("text");
    setEditorDocumentPath("other.tex");
    setEditorDocumentPath("chapter.tex");
    await expect(waiting).resolves.toBe(editor);
    const listener = vi.fn();
    subscribeEditorDocument(listener)();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("stops waiting when the request is aborted", async () => {
    const controller = new AbortController();
    const waiting = waitForEditorDocument("chapter.tex", controller.signal);
    controller.abort();
    await expect(waiting).resolves.toBeNull();
    mount("text");
    setEditorDocumentPath("chapter.tex");
  });
});

describe("editing documents that are not open", () => {
  it("routes edits to the registered editor and stops after it unregisters", () => {
    expect(editBackgroundDocument("a.tex", "base", [])).toBe(false);
    const editor = vi.fn(() => true);
    const unregister = registerBackgroundDocumentEditor(editor);
    const changes = [{ from: 0, to: 1, insert: "x" }];
    expect(editBackgroundDocument("a.tex", "base", changes)).toBe(true);
    expect(editor).toHaveBeenCalledWith("a.tex", "base", changes);
    const replacement = vi.fn(() => false);
    const unregisterReplacement = registerBackgroundDocumentEditor(replacement);
    unregister();
    expect(editBackgroundDocument("a.tex", "base", changes)).toBe(false);
    expect(replacement).toHaveBeenCalledTimes(1);
    unregisterReplacement();
    expect(editBackgroundDocument("a.tex", "base", changes)).toBe(false);
    expect(replacement).toHaveBeenCalledTimes(1);
  });
});

describe("editor commands without a view", () => {
  it("does nothing and reports nothing", () => {
    setEditorView(null);
    expect(getCurrentLine()).toBeNull();
    expect(selectWordNearLine(1, "word")).toBe(false);
    expect(selectWordAt(1, 0, "word")).toBe(false);
    expect(editorVimUndo()).toBe(false);
    expect(editorVimRedo()).toBe(false);
    for (const command of [
      () => gotoLine(1),
      () => gotoRange(0, 1),
      () => insertAtCursor("x"),
      () => replaceRange(0, 1, "x"),
      () => wrapSelection("(", ")"),
      () => insertTemplate("x", 0, 0),
      () => wrapSelectionOrPlaceholder("(", ")", "x"),
      () => insertEnvironment("center"),
      () => insertListEnvironment("itemize"),
      () => focusEditor(),
      () => editorUndo(),
      () => editorRedo(),
      () => editorFind(),
    ]) {
      expect(command).not.toThrow();
    }
  });
});

describe("editor commands on the shared view", () => {
  it("reports the cursor line", () => {
    mount("one\ntwo\nthree", 6);
    expect(getCurrentLine()).toBe(2);
  });

  it("clamps a range before selecting it", () => {
    const editor = mount("hello world");
    gotoRange(-5, 99);
    expect(editor.state.selection.main.from).toBe(0);
    expect(editor.state.selection.main.to).toBe(11);
  });

  it("inserts text at the cursor as its own undo step", () => {
    const editor = mount("ab", 1);
    insertAtCursor("X");
    insertText("Y");
    expect(editor.state.doc.toString()).toBe("aXYb");
    expect(editor.state.selection.main.head).toBe(3);
    editorUndo();
    expect(editor.state.doc.toString()).toBe("aXb");
  });

  it("replaces a range and clamps a stale range to the document", () => {
    const editor = mount("hello world");
    replaceRange(6, 11, "there");
    expect(editor.state.doc.toString()).toBe("hello there");
    replaceRange(20, 30, "!");
    expect(editor.state.doc.toString()).toBe("hello there!");
    replaceRange(-3, 5, "Hi", { byAssistant: true });
    expect(editor.state.doc.toString()).toBe("Hi there!");
    expect(editor.state.selection.main.head).toBe(2);
  });

  it("wraps the selection and keeps the wrapped text selected", () => {
    const editor = mount("say word now", 4, 8);
    wrapSelection("\\emph{", "}");
    expect(editor.state.doc.toString()).toBe("say \\emph{word} now");
    const { from, to } = editor.state.selection.main;
    expect(editor.state.sliceDoc(from, to)).toBe("word");
  });

  it("wraps the selection or inserts a selected placeholder", () => {
    const editor = mount("a  b", 2);
    wrapSelectionOrPlaceholder("\\textbf{", "}", "text");
    expect(editor.state.doc.toString()).toBe("a \\textbf{text} b");
    expect(editor.state.sliceDoc(editor.state.selection.main.from, editor.state.selection.main.to)).toBe("text");
    const second = mount("x bold y", 2, 6);
    wrapSelectionOrPlaceholder("\\textbf{", "}", "text");
    expect(second.state.doc.toString()).toBe("x \\textbf{bold} y");
  });

  it("wraps the selection in an environment with the cursor after the content", () => {
    const editor = mount("body", 0, 4);
    insertEnvironment("center");
    expect(editor.state.doc.toString()).toBe("\\begin{center}\n  body\n\\end{center}\n");
    expect(editor.state.selection.main.head).toBe("\\begin{center}\n  body".length);
  });

  it.each([
    ["the whole line", 0],
    ["the text after its indentation", 2],
  ])("wraps an indented formula line, selected as %s, with the environment at the paragraph's indentation", (_name, start) => {
    const formula = "\\log_b (xy) = \\log_b x + \\log_b y .";
    const doc = `Text\n\n  ${formula}\n\nMore`;
    const lineStart = doc.indexOf(formula) - 2;
    const editor = mount(doc, lineStart + start, lineStart + 2 + formula.length);
    insertEnvironment("equation");
    expect(editor.state.doc.toString()).toBe(`Text\n\n\\begin{equation}\n  ${formula}\n\\end{equation}\n\nMore`);
    expect(editor.state.selection.main.head).toBe(`Text\n\n\\begin{equation}\n  ${formula}`.length);
  });

  it("keeps a wrapped line at its own indentation beside a sibling and indents every wrapped line", () => {
    const doc = "\\begin{itemize}\n  \\item One\n  a &= b \\\\\n    c &= d\n\\end{itemize}";
    const from = doc.indexOf("  a &=");
    const to = doc.indexOf("c &= d") + "c &= d".length;
    const editor = mount(doc, from, to);
    insertEnvironment("align");
    expect(editor.state.doc.toString()).toBe(
      "\\begin{itemize}\n  \\item One\n  \\begin{align}\n    a &= b \\\\\n      c &= d\n  \\end{align}\n\\end{itemize}",
    );
  });

  it("opens an empty environment on a blank line and keeps a selection inside a line where it was", () => {
    const blank = mount("Text\n\nMore", 5);
    insertEnvironment("equation");
    expect(blank.state.doc.toString()).toBe("Text\n\\begin{equation}\n  \n\\end{equation}\nMore");
    expect(blank.state.selection.main.head).toBe("Text\n\\begin{equation}\n  ".length);
    const inline = mount("see x here", 4, 5);
    insertEnvironment("center");
    expect(inline.state.doc.toString()).toBe("see \\begin{center}\n  x\n\\end{center}\n here");
  });

  it("indents the body by two spaces like every other inserted template, whatever the tab size", () => {
    const editor = mount("Text\n\nMore", 5, 5, [indentUnit.of("    ")]);
    insertEnvironment("align");
    expect(editor.state.doc.toString()).toBe("Text\n\\begin{align}\n  \n\\end{align}\nMore");
  });

  it("opens the search panel", () => {
    const editor = mount("find me");
    editorFind();
    expect(searchPanelOpen(editor.state)).toBe(true);
  });

  it("focuses the editor", () => {
    const editor = mount("text");
    const focus = vi.spyOn(editor, "focus");
    focusEditor();
    expect(focus).toHaveBeenCalled();
  });

  it("ignores an empty word and reports words it cannot find", () => {
    mount("alpha\nbeta\n");
    expect(selectWordNearLine(1, "   ")).toBe(false);
    expect(selectWordNearLine(1, "gamma")).toBe(false);
  });

  it("searches neighbouring lines and falls back to the longer word a match sits inside", () => {
    const editor = mount("one\ntwo\nthree\nnetwork\n");
    expect(selectWordNearLine(1, "work")).toBe(true);
    const { from, to } = editor.state.selection.main;
    // A PDF word inside a longer source word is half of a hyphenated word, so
    // the whole word is what the click meant.
    expect([editor.state.doc.lineAt(from).number, editor.state.sliceDoc(from, to)]).toEqual([4, "network"]);
    expect(selectWordNearLine(99, "three")).toBe(true);
    expect(editor.state.doc.lineAt(editor.state.selection.main.from).number).toBe(3);
  });

  it("selects the word at an exact column, or the one the column has just left", () => {
    const editor = mount("= Intro\nthe model of the data\n");
    const selected = () => editor.state.sliceDoc(editor.state.selection.main.from, editor.state.selection.main.to);
    expect(selectWordAt(2, 6, "model")).toBe(true);
    expect([editor.state.selection.main.from, selected()]).toEqual([12, "model"]);
    expect(selectWordAt(2, 21, "Data")).toBe(true);
    expect(selected()).toBe("data");
  });

  it("refuses a column whose word is not the clicked one", () => {
    const editor = mount("the  model of\n", 0);
    expect(selectWordAt(1, 4, "model")).toBe(false);
    expect(selectWordAt(1, 6, "of")).toBe(false);
    expect(selectWordAt(9, 0, "the")).toBe(false);
    expect(editor.state.selection.main.head).toBe(0);
  });
});

describe("reading the word at the cursor for a jump to the PDF", () => {
  it("gives the word the cursor is in with the source on each side", () => {
    mount("x\nthe model of the data\n", 7);
    expect(wordAtCursor()).toEqual({ word: "model", before: "x\nthe ", after: " of the data\n" });
  });

  it("takes the word the cursor has just left", () => {
    mount("the model of", 9);
    expect(wordAtCursor()?.word).toBe("model");
  });

  it("has nothing for a command name or a spot away from any word", () => {
    mount(String.raw`\section{Introduction}`, 3);
    expect(wordAtCursor()).toBeNull();
    mount("a  -  b", 3);
    expect(wordAtCursor()).toBeNull();
  });

  it("spells an accent macro the way the PDF shows it", () => {
    const source = String.raw`The caf\'e noir`;
    mount(source, source.indexOf("caf") + 2);
    expect(wordAtCursor()).toEqual({ word: "café", before: "The ", after: " noir" });
  });
});
