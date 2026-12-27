// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { latexTreeSupport } from "../latex-tree";
import { MathMacros, mathMacroEvents, mathMacrosField, setMathMacros } from "../math-macros";
import { loadMathRender } from "../math-render-loader";
import { stubRangeGeometry } from "../test-geometry";
import { mathPreviewTooltip, visualMode } from "./index";
import { mathPreviewTooltipField } from "./math-preview";
import { parsedState } from "./test-document";

stubRangeGeometry();

const macros = (source: string) =>
  setMathMacros.of(new MathMacros(mathMacroEvents(source).flatMap((event) => (event.kind === "macro" ? [event.macro] : []))));

let view: EditorView | null = null;

function mount(state: EditorState): EditorView {
  view = new EditorView({ state, parent: document.body });
  return view;
}

function drawn(root: ParentNode, selector: string): string[] {
  return [...root.querySelectorAll(`${selector} .katex-html`)].map((node) => node.textContent?.replace(/[\u200b\s]/gu, "") ?? "");
}

beforeAll(async () => {
  await loadMathRender();
});

afterEach(() => {
  view?.destroy();
  view = null;
});

describe("the floating math preview", () => {
  const doc = String.raw`Let $\Expect{X}$ and $y^2$.`;
  const at = (cursor: number) =>
    EditorState.create({ doc, selection: { anchor: cursor }, extensions: [mathMacrosField, mathPreviewTooltip("latex")] });
  const text = (editor: EditorView) => {
    const tooltip = editor.state.field(mathPreviewTooltipField).tooltip;
    return tooltip?.create(editor).dom.textContent ?? "";
  };

  it("shows a macro once the document defines it, and follows a change to it", () => {
    const editor = mount(at(doc.indexOf("Expect")));
    expect(text(editor)).toContain("Undefined control sequence");
    editor.dispatch({ effects: macros(String.raw`\newcommand{\Expect}[1]{\mathbb{E}[#1]}`) });
    expect(text(editor)).toContain("E[X]");
    editor.dispatch({ effects: macros(String.raw`\newcommand{\Expect}[1]{\langle #1\rangle}`) });
    expect(text(editor)).toContain("⟨X⟩");
  });

  it("stays as it is when the formula uses none of the macros", () => {
    const editor = mount(at(doc.indexOf("y^2")));
    const before = editor.state.field(mathPreviewTooltipField).tooltip;
    editor.dispatch({ effects: macros(String.raw`\newcommand{\Expect}[1]{\mathbb{E}[#1]}`) });
    expect(editor.state.field(mathPreviewTooltipField).tooltip).toBe(before);
  });
});

describe("Visual view", () => {
  const doc = String.raw`\documentclass{article}
\title{On $\Expect{T}$}
\author{Ann}
\newtheorem{lemma}{Lemma}
\begin{document}
\maketitle
\begin{lemma}[About $\Expect{L}$]
Body.
\end{lemma}
Inline $\Expect{X}$ and $y$.
\begin{equation}
  \Expect{Z} = 1
\end{equation}
\begin{frame}{Slide $\Expect{S}$}
Text.
\end{frame}
Last line.
\end{document}
`;

  it("redraws every formula that uses a macro when the macro changes", () => {
    const editor = mount(
      parsedState(
        EditorState.create({
          doc,
          selection: { anchor: doc.indexOf("Last line") },
          extensions: [mathMacrosField, latexTreeSupport(), visualMode({ resolveImage: async () => null })],
        }),
      ),
    );
    const formulas = () => drawn(editor.contentDOM, ".ofl-visual-math");
    expect(formulas()).toEqual(["y"]);
    const untouched = [...editor.contentDOM.querySelectorAll(".ofl-visual-math")].find((node) => node.querySelector(".katex-html"));

    editor.dispatch({ effects: macros(String.raw`\newcommand{\Expect}[1]{\mathbb{E}[#1]}`) });
    expect(formulas()).toEqual(["E[T]", "E[L]", "E[X]", "y", "E[Z]=1", "E[S]"]);
    expect(untouched?.isConnected).toBe(true);

    editor.dispatch({ effects: macros(String.raw`\newcommand{\Expect}[1]{\langle #1\rangle}`) });
    expect(formulas()).toEqual(["⟨T⟩", "⟨L⟩", "⟨X⟩", "y", "⟨Z⟩=1", "⟨S⟩"]);
  });
});
