import { EditorState } from "@codemirror/state";
import { ensureSyntaxTree } from "@codemirror/language";
import { describe, expect, it } from "vitest";
import { inLatexIgnoredRegion, latexIgnoredRanges, latexIgnoredRangesField, mathContextAt } from "./latex-lexical";
import { lintLatexText } from "./latex-linter";
import { maskLatexForProse } from "./latex-mask";
import { languageForPath } from "./languages";

const SOURCE = `\\section{Data}
<<load, echo=FALSE>>=
x <- df$price # a "note
if (x > 5) y <- '\\begin{verbatim}'
@
Wrote \\Sexpr{nrow(df$a)} rowz and $a+b$.
`;

const at = (text: string) => SOURCE.indexOf(text);

function editor(doc: string, path = "paper.Rnw") {
  const language = languageForPath(path);
  if (!language) throw new Error("no language");
  return EditorState.create({ doc, extensions: [language] });
}

function tokenAt(state: EditorState, position: number) {
  const tree = ensureSyntaxTree(state, state.doc.length, 5000);
  return tree?.resolveInner(position, 1).name ?? "";
}

describe("R code inside a LaTeX document", () => {
  it("is one opaque range that ends at the @ line", () => {
    const ranges = latexIgnoredRanges(SOURCE);
    expect(ranges.map((range) => range.kind)).toEqual(["code-chunk", "inline-verbatim"]);
    expect(ranges[0]).toMatchObject({ kind: "code-chunk", complete: true, from: at("<<load") });
    expect(SOURCE.slice(ranges[0].from, ranges[0].to).endsWith("\n@")).toBe(true);
  });

  it("does not open math or a verbatim block for the text after it", () => {
    const state = editor(SOURCE);
    expect(inLatexIgnoredRegion(state, at("price"))).toBe(true);
    expect(mathContextAt(state, at("rowz")).inMath).toBe(false);
    expect(mathContextAt(state, at("+b$")).inMath).toBe(true);
  });

  it("follows edits that open and close a chunk", () => {
    let state = editor("a\nx <- 1$2\n@\n$b$\n");
    expect(state.field(latexIgnoredRangesField)).toHaveLength(0);
    state = state.update({ changes: { from: 2, insert: "<<>>=\n" } }).state;
    expect(state.field(latexIgnoredRangesField)).toEqual(latexIgnoredRanges(state.doc.toString()));
    const closing = state.doc.toString().indexOf("@");
    state = state.update({ changes: { from: closing, to: closing + 1 } }).state;
    expect(state.field(latexIgnoredRangesField)).toEqual(latexIgnoredRanges(state.doc.toString()));
    expect(state.field(latexIgnoredRangesField)[0]).toMatchObject({ complete: false, to: state.doc.length });
    state = state.update({ changes: { from: closing, insert: "@" } }).state;
    expect(state.field(latexIgnoredRangesField)).toEqual(latexIgnoredRanges(state.doc.toString()));
    expect(mathContextAt(state, state.doc.toString().indexOf("b$")).inMath).toBe(true);
  });

  it("is coloured as code, and the LaTeX around it stays LaTeX", () => {
    const state = editor(SOURCE);
    expect(tokenAt(state, at("<<load"))).toBe("meta");
    expect(tokenAt(state, at("# a"))).toBe("comment");
    expect(tokenAt(state, at("if (x"))).toBe("keyword");
    expect(tokenAt(state, at("a+b"))).toBe("math");
    expect(tokenAt(state, at("Wrote"))).not.toBe("string");
    expect(tokenAt(state, at("nrow"))).toBe("meta");
    expect(tokenAt(state, at("rowz"))).not.toBe("math");
  });

  it("is not spelling text, and neither is code in the line", () => {
    const prose = maskLatexForProse(SOURCE);
    expect(prose).toHaveLength(SOURCE.length);
    expect(prose).toContain("rowz");
    expect(prose).not.toContain("price");
    expect(prose).not.toContain("nrow");
  });

  it("does not trip the syntax check, which still reads the LaTeX around it", () => {
    expect(lintLatexText(SOURCE)).toEqual([]);
    const broken = lintLatexText(`${SOURCE}\\textbf{open\n`);
    expect(broken).toHaveLength(1);
    expect(broken[0].from).toBeGreaterThanOrEqual(SOURCE.length);
  });

  it("leaves << >> in ordinary text alone", () => {
    expect(latexIgnoredRanges("a <<b>>= c\n@\n")).toHaveLength(0);
    expect(latexIgnoredRanges("<<b>> c\n@\n")).toHaveLength(0);
  });
});
