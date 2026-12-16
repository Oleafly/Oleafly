// @vitest-environment jsdom
import { codeFolding, ensureSyntaxTree, foldEffect } from "@codemirror/language";
import { unifiedMergeView } from "@codemirror/merge";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { languageForPath } from "./languages";
import { latexTreeSupport } from "./latex-tree";
import { stubRangeGeometry } from "./test-geometry";
import { deletedLineDirection } from "./text-direction";
import { editorTheme } from "./theme";
import { loadTypstParser } from "./typst";

let view: EditorView | null = null;

function open(path: string, doc: string, extra: Extension = []): EditorView {
  const language = path === "visual.tex" ? latexTreeSupport() : languageForPath(path);
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc, extensions: [language ?? [], codeFolding(), EditorView.lineWrapping, extra] }),
  });
  ensureSyntaxTree(view.state, doc.length, 5_000);
  view.dispatch({ changes: { from: doc.length, insert: " " } });
  return view;
}

function directions(editor: EditorView): string[] {
  return [...editor.contentDOM.querySelectorAll<HTMLElement>(".cm-line")].map((line) => line.dir || "ltr");
}

function isolated(editor: EditorView): string[] {
  return [...editor.contentDOM.querySelectorAll(".cm-ltr-markup")].map((mark) => mark.textContent ?? "");
}

beforeAll(async () => {
  stubRangeGeometry();
  await loadTypstParser();
});

afterEach(() => {
  view?.destroy();
  view = null;
});

describe("textDirection", () => {
  it("directs each LaTeX line by its prose and isolates its commands", () => {
    const editor = open(
      "main.tex",
      [
        String.raw`\documentclass{article}`,
        "% توضیح",
        String.raw`\section{مقدمه}`,
        String.raw`\textbf{API} یک رابط $x$`,
        "",
        "English with سلام",
        "}",
      ].join("\n"),
    );
    expect(directions(editor)).toEqual(["ltr", "rtl", "rtl", "rtl", "rtl", "ltr", "ltr"]);
    expect(isolated(editor)).toEqual([String.raw`\section`, String.raw`\textbf{API}`, "$x$"]);
  });

  it.each(["main.tex", "visual.tex"])("keeps display math and verbatim left-to-right in %s", (path) => {
    const editor = open(
      path,
      [
        "متن",
        String.raw`\begin{align}`,
        String.raw`  \text{اگر} x`,
        String.raw`\end{align}`,
        String.raw`\begin{verbatim}`,
        "سلام",
        String.raw`\end{verbatim}`,
        "$x$ متن",
      ].join("\n"),
    );
    expect(directions(editor)).toEqual(["rtl", "ltr", "ltr", "ltr", "ltr", "ltr", "ltr", "rtl"]);
  });

  it("reads content blocks inside Typst code as prose", () => {
    const editor = open("main.typ", '= مقدمه\n#figure(\n  caption: [\n    شرح\n  ],\n  "نام": 1,\n)');
    expect(directions(editor)).toEqual(["rtl", "ltr", "ltr", "rtl", "ltr", "ltr", "ltr"]);
  });

  it("leaves Markdown code blocks left-to-right", () => {
    const editor = open("main.md", "- مورد `code`\n\n```\nسلام\n```");
    expect(directions(editor)).toEqual(["rtl", "rtl", "ltr", "ltr", "ltr"]);
    expect(isolated(editor)).toEqual(["`code`"]);
  });

  it("reads past folded lines for the direction of a blank line", () => {
    const editor = open("main.tex", "English\nمتن\n\n\nEnd");
    const { doc } = editor.state;
    editor.dispatch({ effects: foldEffect.of({ from: doc.line(1).to, to: doc.line(3).to }) });
    editor.dispatch({ changes: { from: doc.length, insert: "." } });
    expect(directions(editor)).toEqual(["ltr", "rtl", "ltr"]);
  });

  it("starts when right-to-left text arrives and stops when the document is replaced", () => {
    const editor = open("main.tex", String.raw`Plain \emph{text}`);
    expect(editor.state.facet(EditorView.perLineTextDirection)).toBe(false);
    expect(isolated(editor)).toEqual([]);

    editor.dispatch({ changes: { from: 0, insert: "سلام " } });
    expect(editor.state.facet(EditorView.perLineTextDirection)).toBe(true);
    expect(directions(editor)).toEqual(["rtl"]);

    editor.dispatch({ changes: { from: 0, to: 5 } });
    expect(directions(editor)).toEqual(["ltr"]);
    expect(editor.state.facet(EditorView.perLineTextDirection)).toBe(true);

    editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: "Plain" } });
    expect(editor.state.facet(EditorView.perLineTextDirection)).toBe(false);
  });

  it("directs deleted diff lines and isolates commands that span several tokens", async () => {
    const editor = open("main.tex", "سلام\nEnglish", [
      unifiedMergeView({ original: String.raw`متن \cite{key} قدیم` + "\nEnglish", mergeControls: false }),
      deletedLineDirection,
      editorTheme(),
    ]);
    await vi.waitFor(() => expect(editor.contentDOM.querySelector<HTMLElement>(".cm-deletedLine")?.dir).toBe("rtl"));
    const line = editor.contentDOM.querySelector(".cm-deletedLine");
    expect(line?.textContent).toBe(String.raw`متن \cite{key} قدیم`);
    expect(line?.querySelector(".cm-ltr-markup")?.textContent).toBe(String.raw`\cite{key}`);
  });

  it("leaves deleted lines of other files alone", async () => {
    const editor = open("data.json", "{}", [
      unifiedMergeView({ original: "سلام", mergeControls: false }),
      deletedLineDirection,
    ]);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(editor.contentDOM.querySelector<HTMLElement>(".cm-deletedLine")?.dir).toBe("");
  });

  it("gives unwrapped lines the visible width", async () => {
    const editor = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc: "سلام", extensions: [languageForPath("main.tex") ?? []] }),
    });
    view = editor;
    Object.defineProperty(editor.scrollDOM, "clientWidth", { configurable: true, value: 480 });
    Object.defineProperty(editor.contentDOM, "offsetLeft", { configurable: true, value: 40 });
    await vi.waitFor(() =>
      expect(editor.scrollDOM.style.getPropertyValue("--cm-visible-text-width")).toBe("440px"),
    );
  });
});
