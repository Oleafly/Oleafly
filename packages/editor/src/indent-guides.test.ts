// @vitest-environment jsdom
import { codeFolding, foldEffect } from "@codemirror/language";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { Indentation, indentGuides } from "./indent-guides";
import { languageForPath } from "./languages";
import { stubRangeGeometry } from "./test-geometry";
import { visualModeActive } from "./visual/facets";

let view: EditorView | null = null;

function open(lines: readonly string[], path = "main.tex", extra: Extension = []): EditorView {
  view?.destroy();
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: lines.join("\n"),
      extensions: [languageForPath(path) ?? [], indentGuides, codeFolding(), extra],
    }),
  });
  return view;
}

function caretOn(editor: EditorView, line: number) {
  editor.dispatch({ selection: { anchor: editor.state.doc.line(line).to } });
}

function drawn(editor: EditorView): string[] {
  return [...editor.contentDOM.querySelectorAll<HTMLElement>(".cm-line")].map((line) => {
    const kinds = line.style.getPropertyValue("--cm-guides").match(/active|guide\)/g) ?? [];
    const columns = [...line.style.getPropertyValue("--cm-guides-ltr").matchAll(/\+ (\d+) \*/g)].map(([, at]) => +at);
    const cells = [...(line.textContent ?? "").replaceAll("\t", "    ")];
    columns.forEach((column, index) => {
      while (cells.length <= column) cells.push(" ");
      expect(cells[column], "a guide never crosses text").toBe(" ");
      cells[column] = kinds[index] === "active" ? "!" : "|";
    });
    return cells.join("");
  });
}

beforeAll(stubRangeGeometry);

afterEach(() => {
  view?.destroy();
  view = null;
});

describe("indentGuides", () => {
  it("follows the indentation that is there, not multiples of the tab size", () => {
    const editor = open([
      String.raw`\newcommand{\important}[1]{%`,
      String.raw`  \textbf{%`,
      String.raw`     \textcolor{red}{#1}%`,
      "  }%",
      "}",
      "text",
    ]);
    caretOn(editor, 6);
    expect(drawn(editor)).toEqual([
      String.raw`\newcommand{\important}[1]{%`,
      String.raw`| \textbf{%`,
      String.raw`| |  \textcolor{red}{#1}%`,
      "| }%",
      "}",
      "text",
    ]);
  });

  it("carries on over blank lines as far as the block below reaches", () => {
    const editor = open(["one", "  two", "", "    three", "      ", "  four", "", "last", ""]);
    caretOn(editor, 8);
    expect(drawn(editor)).toEqual(["one", "| two", "| |", "| | three", "|     ", "| four", "", "last", ""]);
  });

  it("reaches a closing line over the blank lines before it", () => {
    const picture = (lines: string[]) => {
      const editor = open([...lines, "x"]);
      caretOn(editor, lines.length + 1);
      return drawn(editor).slice(0, -1);
    };
    expect(picture([String.raw`\begin{a}`, "  x", "", "", String.raw`\end{a}`])).toEqual([
      String.raw`\begin{a}`,
      "| x",
      "|",
      "|",
      String.raw`\end{a}`,
    ]);
    expect(picture(["f(", "  x", "", ")", "", "y"])).toEqual(["f(", "| x", "|", ")", "", "y"]);
    expect(picture([String.raw`\begin{a}`, "", String.raw`\end{a}`])[1]).toBe("");
    expect(picture([String.raw`\begin{a}`, "x", "", String.raw`\end{a}`])[2]).toBe("");
  });

  it("does not let a comment at the margin close the block around it", () => {
    const editor = open([String.raw`\begin{a}`, "  x", "% note", "  y", "  % inner", String.raw`\end{a}`]);
    expect(drawn(editor)).toEqual([
      String.raw`\begin{a}`,
      "! x",
      "% note",
      "! y",
      "! % inner",
      String.raw`\end{a}`,
    ]);
  });

  it("counts a tab as wide as it is drawn", () => {
    const editor = open(["one", "\ttwo", "\t\tthree", "    \tfour"]);
    caretOn(editor, 1);
    expect(drawn(editor)).toEqual(["one", "!   two", "!   |   three", "!   |   four"]);
    expect(editor.contentDOM.querySelectorAll(".cm-indentTabs")).toHaveLength(3);
  });

  it("marks the block around the caret, also from its first and last line", () => {
    const lines = ["a {", "  b {", "    c", "", "    d", "  }", "  e", "}", "f"];
    const editor = open(lines, "main.js");
    const outer = ["a {", "! b {", "! | c", "! |", "! | d", "! }", "! e", "}", "f"];
    const inner = ["a {", "| b {", "| ! c", "| !", "| ! d", "| }", "| e", "}", "f"];
    const none = ["a {", "| b {", "| | c", "| |", "| | d", "| }", "| e", "}", "f"];
    const expected = [outer, inner, inner, inner, inner, inner, outer, outer, none];
    expected.forEach((picture, index) => {
      caretOn(editor, index + 1);
      expect(drawn(editor), `caret on line ${index + 1}`).toEqual(picture);
    });
  });

  it("does not count text after a block as part of it", () => {
    const editor = open(["one", "  two", "end it here"]);
    caretOn(editor, 3);
    expect(drawn(editor)).toEqual(["one", "| two", "end it here"]);
    caretOn(editor, 1);
    expect(drawn(editor)).toEqual(["one", "! two", "end it here"]);
  });

  it("keeps a wrapped line under its own text", () => {
    const editor = open(["one", "  two", "\tthree"]);
    const indents = [...editor.contentDOM.querySelectorAll<HTMLElement>(".cm-line")].map((line) => [
      line.classList.contains("cm-indented"),
      line.style.getPropertyValue("--cm-indent"),
    ]);
    expect(indents).toEqual([
      [false, ""],
      [true, "2"],
      [true, "4"],
    ]);
  });

  it("starts right when the lines that open the blocks are out of view or folded", () => {
    const editor = open(["a {", "  b {", "    c", "    d", "  }", "  e", "}"], "main.js");
    const { doc } = editor.state;
    editor.dispatch({ effects: foldEffect.of({ from: doc.line(2).to, to: doc.line(5).to }) });
    caretOn(editor, 7);
    expect(drawn(editor).at(-2)).toBe("! e");
  });

  it("draws nothing in Visual mode", () => {
    const editor = open(["one", "  two"], "main.tex", visualModeActive.of(true));
    expect(editor.contentDOM.querySelector(".cm-guides, .cm-indented")).toBeNull();
  });

  it("clears its custom properties when turned off", () => {
    const slot = new Compartment();
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc: "one\n  two", extensions: [slot.of(indentGuides)] }),
    });
    view.scrollDOM.style.setProperty("--cm-space-width", "8px");
    view.scrollDOM.style.setProperty("--cm-hang-limit", "120px");
    view.dispatch({ effects: slot.reconfigure([]) });
    expect(view.scrollDOM.style.getPropertyValue("--cm-space-width")).toBe("");
    expect(view.scrollDOM.style.getPropertyValue("--cm-hang-limit")).toBe("");
  });
});

describe("Indentation", () => {
  const guides = (lines: readonly string[], number: number) => {
    const indentation = new Indentation(EditorState.create({ doc: lines.join("\n") }), 0);
    return indentation.through(number, indentation.above(number));
  };

  it("finds the lines around a block far below them", () => {
    const lines = ["one", "  two", ...Array.from({ length: 4_000 }, () => "    three")];
    expect(guides(lines, 4_000)).toEqual([
      { column: 0, line: 1 },
      { column: 2, line: 2 },
    ]);
  });

  it("stops looking after a while and still draws the outermost guide", () => {
    const lines = ["one", ...Array.from({ length: 6_000 }, () => "  two")];
    expect(guides(lines, 6_000)).toEqual([{ column: 0, line: 0 }]);
  });

  it("does not look for ever for text after blank lines", () => {
    const lines = ["one", "  two", ...Array.from({ length: 1_000 }, () => ""), "  three"];
    expect(guides(lines, 3)).toEqual([]);
    expect(guides(lines, 900)).toEqual([{ column: 0, line: 1 }]);
  });
});
