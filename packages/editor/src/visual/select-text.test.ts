// @vitest-environment jsdom

import { EditorState, type Extension, RangeSet } from "@codemirror/state";
import { Decoration, EditorView, runScopeHandlers } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { latexTreeSupport } from "../latex-tree";
import { visualModeActive } from "./facets";
import { visualKeymap } from "./keymap";
import { selectVisualText } from "./select-text";
import { parsedView } from "./test-document";

const DOCUMENT = String.raw`\documentclass{article}
\title{Tour}
\begin{document}
\maketitle

Hello world.

\section{Next}
Text here.
\end{document}
`;

let view: EditorView | null = null;

function atomic(from: number, to: number): Extension {
  const ranges = RangeSet.of([Decoration.replace({}).range(from, to)]);
  return EditorView.atomicRanges.of(() => ranges);
}

function mount(doc: string, extensions: Extension[]): EditorView {
  const parent = document.createElement("div");
  document.body.append(parent);
  view = new EditorView({ state: EditorState.create({ doc, extensions: [latexTreeSupport(), ...extensions] }), parent });
  return parsedView(view);
}

afterEach(() => {
  view?.destroy();
  view = null;
  document.body.innerHTML = "";
});

describe("select all in Visual mode", () => {
  it("selects the text of the document body, leaving out the preamble, the title block and the document markers", () => {
    const title = DOCUMENT.indexOf("\\maketitle");
    const editor = mount(DOCUMENT, [visualModeActive.of(true), atomic(title, title + "\\maketitle".length)]);
    expect(selectVisualText(editor)).toBe(true);
    const { from, to } = editor.state.selection.main;
    expect(editor.state.sliceDoc(from, to)).toBe("Hello world.\n\n\\section{Next}\nText here.");
  });

  it("runs from Mod-a in the Visual keymap", () => {
    const editor = mount(DOCUMENT, [visualModeActive.of(true), visualKeymap]);
    const handled = runScopeHandlers(editor, new KeyboardEvent("keydown", { key: "a", ctrlKey: true }), "editor");
    expect(handled).toBe(true);
    expect(editor.state.sliceDoc(editor.state.selection.main.from, editor.state.selection.main.to)).toMatch(/^\\maketitle[\s\S]*Text here\.$/u);
  });

  it("leaves select all to the editor in code mode and in a file without a document body", () => {
    expect(selectVisualText(mount(DOCUMENT, []))).toBe(false);
    view?.destroy();
    expect(selectVisualText(mount("\\section{Only}\nA chapter file.\n", [visualModeActive.of(true)]))).toBe(false);
  });
});
