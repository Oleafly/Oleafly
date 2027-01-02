// @vitest-environment jsdom
import { codeFolding, ensureSyntaxTree, foldEffect, forceParsing } from "@codemirror/language";
import { unifiedMergeView } from "@codemirror/merge";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { languageForPath } from "./languages";
import { latexTreeSupport } from "./latex-tree";
import { minimap } from "./minimap";
import { setEditorEndRoom } from "./scroll-surface";
import { stubRangeGeometry } from "./test-geometry";
import { deletedLineDirection } from "./text-direction";
import { editorTheme } from "./theme";
import { loadTypstParser } from "./typst";
import { atomicDecorations } from "./visual/atomic-decorations";
import { visualModeActive } from "./visual/facets";
import { typstAtomicDecorations } from "./visual/typst/field";

let view: EditorView | null = null;

function open(path: string, doc: string, extra: Extension = []): EditorView {
  const language = path === "visual.tex" ? latexTreeSupport() : languageForPath(path);
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc, extensions: [language ?? [], codeFolding(), EditorView.lineWrapping, extra] }),
  });
  ensureSyntaxTree(view.state, doc.length, 5_000);
  view.dispatch({ changes: { from: doc.length, insert: " " } });
  forceParsing(view, view.state.doc.length, 5_000);
  return view;
}

function directions(editor: EditorView): string[] {
  return [...editor.contentDOM.querySelectorAll<HTMLElement>(".cm-line")].map((line) => line.dir || "ltr");
}

function isolated(editor: EditorView, side: "ltr" | "rtl" = "ltr"): string[] {
  return [...editor.contentDOM.querySelectorAll(`.cm-${side}-markup`)].map((mark) => mark.textContent ?? "");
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
  it("directs each LaTeX line by its prose and isolates its commands and arguments", () => {
    const editor = open(
      "main.tex",
      [
        String.raw`\documentclass{article}`,
        "% توضیح",
        String.raw`\section{مقدمه}`,
        "",
        String.raw`\textbf{API} یک رابط $x$`,
        "",
        "English with سلام",
        "}",
        String.raw`\متن{سلام}`,
      ].join("\n"),
    );
    expect(directions(editor)).toEqual(["ltr", "rtl", "ltr", "ltr", "rtl", "rtl", "ltr", "ltr", "rtl"]);
    expect(isolated(editor)).toEqual([String.raw`\textbf{API}`, "$x$"]);
    expect(isolated(editor, "rtl")).toEqual(["مقدمه"]);
  });

  it("keeps a row of numbers beside the rows above it", () => {
    const editor = open("main.tex", ["نام & سن", "۲۳ & 45", "Name & Age", "23 & 45"].map((row) => String.raw`${row} \\`).join("\n"));
    expect(directions(editor)).toEqual(["rtl", "rtl", "ltr", "ltr"]);
  });

  it("directs entries in filecontents the way it does in a .bib file", () => {
    const entry = ["@book{key,", "  title = {کتاب LaTeX فارسی},", "  note = \"یادداشت\",", "}"];
    const shown = (editor: EditorView) =>
      [...editor.contentDOM.querySelectorAll<HTMLElement>(".cm-line")].map((line) => [line.dir, line.innerHTML]);
    const bibliography = shown(open("refs.bib", [...entry, ""].join("\n"))).slice(0, 4);
    view?.destroy();
    const editor = open(
      "visual.tex",
      [String.raw`\begin{filecontents}{refs.bib}`, ...entry, String.raw`\end{filecontents}`, "کتاب"].join("\n"),
    );
    expect(directions(editor)).toEqual(["ltr", ...bibliography.map(([dir]) => dir || "ltr"), "ltr", "rtl"]);
    const text = (html: string) => html.replaceAll(/<\/?span(?: class="ͼ[^"]*")?>/g, "");
    expect(shown(editor).slice(1, 5).map(([, html]) => text(html))).toEqual(bibliography.map(([, html]) => text(html)));
  });

  it("nests the argument of a command inside right-to-left prose", () => {
    const line = String.raw`متن \footnote{یک \emph{مهم} دو} ادامه`;
    const editor = open("main.tex", line);
    const footnote = editor.contentDOM.querySelector(".cm-line > .cm-ltr-markup");
    expect(footnote?.textContent).toBe(String.raw`\footnote{یک \emph{مهم} دو}`);
    const argument = footnote?.querySelector(".cm-rtl-markup");
    expect(argument?.textContent).toBe(String.raw`یک \emph{مهم} دو`);
    expect(argument?.querySelector(".cm-ltr-markup .cm-rtl-markup")?.textContent).toBe("مهم");
    expect(editor.contentDOM.querySelector(".cm-line")?.textContent?.trim()).toBe(line);
  });

  it("lets headings follow their text where Visual view hides the command", () => {
    const heading = String.raw`\section{مقدمه}`;
    expect(directions(open("visual.tex", heading))).toEqual(["ltr"]);
    view?.destroy();
    expect(directions(open("visual.tex", heading, visualModeActive.of(true)))).toEqual(["rtl"]);
  });

  it("keeps the preamble as in Code view where Visual view shows its commands", () => {
    const doc = [
      String.raw`\documentclass{article}`,
      String.raw`\title{مقاله}`,
      String.raw`\author{سارا}`,
      String.raw`\begin{document}`,
      String.raw`\section{مقدمه}`,
      "متن",
      String.raw`\end{document}`,
    ].join("\n");
    const editor = open("visual.tex", doc, [visualModeActive.of(true), atomicDecorations]);
    const sides = () =>
      Object.fromEntries(
        [...editor.contentDOM.querySelectorAll<HTMLElement>(".cm-line")].map((line) => [
          /\p{Script=Arabic}+/u.exec(line.textContent ?? "")?.[0] ?? line.textContent,
          line.dir || "ltr",
        ]),
      );
    editor.dispatch({ selection: { anchor: doc.indexOf("مقاله") } });
    expect(sides()).toMatchObject({ مقاله: "ltr", سارا: "ltr", مقدمه: "rtl", متن: "rtl" });

    const opening = String.raw`\begin{document}`;
    const from = editor.state.doc.toString().indexOf(opening);
    editor.dispatch({ changes: { from, insert: "\\date{امروز}\n" } });
    expect(sides()).toMatchObject({ مقاله: "ltr", سارا: "ltr", امروز: "ltr", مقدمه: "rtl", متن: "rtl" });
  });

  it("keeps the Typst settings as in Code view where Visual view shows them", () => {
    const doc = "#set document(title: [مقاله])\n\n#strong[مقدمه]\n";
    const editor = open("main.typ", doc, [visualModeActive.of(true), typstAtomicDecorations]);
    editor.dispatch({ selection: { anchor: 3 } });
    expect(editor.contentDOM.querySelector(".ofl-visual-preamble-line")?.textContent).toContain("#set document");
    expect(directions(editor)[0]).toBe("ltr");
    expect(directions(editor)[2]).toBe("rtl");
  });

  it("reads BibTeX fields as code and keeps their values the right way round", () => {
    const editor = open("refs.bib", '@article{key1400,\n  title = {عنوان API مقاله},\n  note = "یادداشت",\n}');
    expect(directions(editor)).toEqual(["ltr", "ltr", "ltr", "ltr"]);
    expect(isolated(editor, "rtl")).toEqual(["عنوان API مقاله", "یادداشت"]);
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
    expect(isolated(editor, "rtl")).toEqual(["اگر"]);
  });

  it("reads content blocks inside Typst code as prose", () => {
    const editor = open("main.typ", '= مقدمه\n#figure(\n  caption: [\n    شرح\n  ],\n  "نام": 1,\n)');
    expect(directions(editor)).toEqual(["rtl", "ltr", "ltr", "rtl", "ltr", "ltr", "ltr"]);
    expect(isolated(editor, "rtl")).toEqual(["نام"]);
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
    expect([...(line?.querySelectorAll(".cm-rtl-text") ?? [])].map((run) => run.textContent)).toEqual(["متن", "قدیم"]);
  });

  it("nests isolates inside a deleted line", async () => {
    const original = String.raw`\section[کوتاه]{عنوان \emph{مهم}}`;
    const editor = open("main.tex", "English", [
      unifiedMergeView({ original, mergeControls: false }),
      deletedLineDirection,
      editorTheme(),
    ]);
    await vi.waitFor(() => expect(editor.contentDOM.querySelector(".cm-deletedLine .cm-rtl-markup")).not.toBeNull());
    const line = editor.contentDOM.querySelector<HTMLElement>(".cm-deletedLine");
    expect(line?.dir).toBe("");
    expect(line?.textContent).toBe(original);
    const [short, long] = [...(line?.querySelectorAll(".cm-rtl-markup") ?? [])];
    expect([short.textContent, long.textContent]).toEqual(["کوتاه", String.raw`عنوان \emph{مهم}`]);
    expect(long.querySelector(".cm-ltr-markup .cm-rtl-markup")?.textContent).toBe("مهم");
  });

  it("leaves the side of deleted lines in other files alone", async () => {
    const editor = open("data.json", "{}", [
      unifiedMergeView({ original: "سلام", mergeControls: false }),
      deletedLineDirection,
    ]);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const line = editor.contentDOM.querySelector<HTMLElement>(".cm-deletedLine");
    expect(line?.dir).toBe("");
    expect(line?.querySelector(".cm-rtl-text")?.textContent).toBe("سلام");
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

    setEditorEndRoom(editor, "32px");
    await vi.waitFor(() =>
      expect(editor.scrollDOM.style.getPropertyValue("--cm-visible-text-width")).toBe("408px"),
    );
  });

  it("subtracts the minimap width from unwrapped right-to-left lines", async () => {
    const editor = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc: "سلام", extensions: [languageForPath("main.tex") ?? [], minimap] }),
    });
    view = editor;
    Object.defineProperty(editor.scrollDOM, "clientWidth", { configurable: true, value: 600 });
    Object.defineProperty(editor.contentDOM, "offsetLeft", { configurable: true, value: 40 });
    editor.dispatch({ changes: { from: 0, insert: "" } });
    await vi.waitFor(() => {
      const width = Number.parseFloat(editor.scrollDOM.style.getPropertyValue("--cm-visible-text-width"));
      expect(width).toBeGreaterThan(0);
      expect(width).toBeLessThan(560);
    });
  });
});
