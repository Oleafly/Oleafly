// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { enclosingEnvironment, previewRange, previewSource, wrappedSelection } from "./selection-preview";

function state(text: string): EditorState {
  const parts = text.split("¦");
  const [anchor, head] = [parts[0].length, parts.length > 2 ? parts[0].length + parts[1].length : parts[0].length];
  return EditorState.create({ doc: parts.join(""), selection: { anchor, head } });
}

const chosen = (text: string) => {
  const current = state(text);
  const range = previewRange(current);
  return range && current.sliceDoc(range.from, range.to);
};

describe("what gets previewed", () => {
  it("uses the selection, else the whole environment, else the paragraph", () => {
    expect(chosen("a ¦b c¦ d")).toBe("b c");
    expect(chosen("x\n\\begin{table}\n\\begin{tabular}{l}\na¦\n\\end{tabular}\n\\end{table}\ny")).toBe(
      "\\begin{table}\n\\begin{tabular}{l}\na\n\\end{tabular}\n\\end{table}",
    );
    expect(chosen("one\n\ntwo¦\nthree\n\nfour")).toBe("two\nthree");
    expect(chosen("one\n¦\ntwo")).toBeNull();
  });

  it("does not treat the whole document or a comment as an environment", () => {
    const text = "\\begin{document}\n% \\begin{figure}\nhere¦\n\\end{document}";
    expect(enclosingEnvironment(state(text), text.indexOf("here"))).toBeNull();
  });
});

describe("the document that is compiled", () => {
  it("wraps a piece of math so that it stands on its own", () => {
    expect(wrappedSelection("a^2", "inline-math")).toBe("\\(a^2\\)");
    expect(wrappedSelection("a &= b \\\\\nc &= d \\label{eq:x} \\\\", "display-math")).toBe(
      "\\[\\begin{aligned}\na &= b \\\\\nc &= d\n\\end{aligned}\\]",
    );
    expect(wrappedSelection("\\textbf{x}", "text")).toBe("\\textbf{x}");
  });

  it.each([
    ["a \\\\[2pt]", "a"],
    ["a \\\\ \\\\[1em]\n", "a"],
    ["[a, b]", "[a, b]"],
    ["x_{[1]} \\\\[2pt] y]", null],
    ["\\\\", ""],
  ])("drops only the line breaks at the end of %j", (text, left) => {
    if (left === null) expect(wrappedSelection(text, "inline-math")).toBe(`\\(${text}\\)`);
    else expect(wrappedSelection(text, "inline-math")).toBe(`\\(${left}\\)`);
  });

  it("leaves the R code of the main document out", () => {
    const root = "\\documentclass{article}\n<<setup>>=\nx$y % z\n@\n\\newcommand{\\R}{x}\n\\begin{document}\nbody\n\\end{document}";
    const { source } = previewSource(root, "report.Rnw", "Mean \\Sexpr{mean(x$y)}");
    expect(source).toContain("\\newcommand{\\R}{x}");
    expect(source).toContain("Mean ??");
    expect(source).not.toMatch(/setup|x\$y/u);
  });

  it("keeps the project's preamble and knows where the selection starts", () => {
    const root = "\\documentclass{article}\n\\newcommand{\\R}{x}\n\\begin{document}\nbody\n\\end{document}";
    const { source, firstLine } = previewSource(root, "paper/main.tex", "\\R");
    expect(source).toContain("\\def\\input@path{{paper/}}");
    expect(source).toContain("\\newcommand{\\R}{x}");
    expect(source).not.toContain("body");
    expect(source.split("\n")[firstLine - 1]).toBe("\\R");
  });

  it("puts loose content of a talk on a slide, and copes without a preamble", () => {
    const talk = previewSource("\\documentclass[t]{beamer}\n\\begin{document}", "main.tex", "x");
    expect(talk.source).toContain("\\begin{frame}[fragile]\nx\n\\end{frame}");
    expect(talk.source.split("\n")[talk.firstLine - 1]).toBe("x");
    expect(previewSource("no preamble", "main.tex", "x").source).toContain("\\documentclass{article}");
  });
});
