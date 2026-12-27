import { beforeAll, describe, expect, it } from "vitest";
import { EditorState, Text } from "@codemirror/state";
import { STICKY_MAX_LINES, scopesAtLine, stickyScopes } from "./sticky-structure";
import { typstStickyScopes } from "./typst-structure";
import { loadTypstParser, typstLanguage } from "./typst";
import { parsedState } from "./visual/test-document";

const doc = (...lines: string[]) => Text.of(lines);

describe("stickyScopes", () => {
  it("pairs an environment with its end line", () => {
    const scopes = stickyScopes(doc("\\begin{figure}", "body", "\\end{figure}"));

    expect(scopes).toEqual([{ line: 1, endLine: 3 }]);
  });

  it("nests environments inside one another", () => {
    const scopes = stickyScopes(
      doc(
        "\\begin{center}",
        "\\begin{minipage}{0.5\\linewidth}",
        "body",
        "\\end{minipage}",
        "\\end{center}",
      ),
    );

    expect(scopes).toEqual([
      { line: 1, endLine: 5 },
      { line: 2, endLine: 4 },
    ]);
  });

  it("closes a section at the next same-or-higher-level heading", () => {
    const scopes = stickyScopes(
      doc("\\section{A}", "body", "\\subsection{A1}", "body", "\\section{B}", "body"),
    );

    expect(scopes).toEqual([
      { line: 1, endLine: 4 },
      { line: 3, endLine: 4 },
      { line: 5, endLine: 6 },
    ]);
  });

  it("does not let a section boundary close an open environment", () => {
    const scopes = stickyScopes(
      doc("\\begin{figure}", "\\section{A}", "body", "\\end{figure}", "tail"),
    );

    expect(scopes).toContainEqual({ line: 1, endLine: 4 });
  });

  it("skips the document environment", () => {
    const scopes = stickyScopes(
      doc("\\begin{document}", "\\section{A}", "body", "\\end{document}"),
    );

    expect(scopes).toEqual([{ line: 2, endLine: 4 }]);
  });

  it("drops a scope that opens and closes on one line", () => {
    expect(stickyScopes(doc("\\begin{center}x\\end{center}"))).toEqual([]);
    expect(stickyScopes(doc("\\begin{center}x\\end{center}", "more"))).toEqual([]);
  });

  it("handles single-line inline environments in paragraph text without leaking across sections", () => {
    const lines = [
      "\\section{Platform Motion Estimation and Prediction}",
      "\\subsection{Extended Kalman Filter}",
      "\\subsubsection{Process Noise}",
      "The covariance is $Q = \\begin{bmatrix} q_1 & 0 \\\\ 0 & q_2 \\end{bmatrix}$.",
      "\\section{Controller Design}",
      "\\subsection{Proportional-Derivative Control}",
      "The gain matrix is $K = \\begin{bmatrix} k_p & k_d \\end{bmatrix}$ for tuning.",
      "\\section{Monte Carlo Evaluation}",
      "\\begin{equation}",
      "  e = x - x_{\\text{ref}}",
      "\\end{equation}",
    ];
    const scopes = stickyScopes(doc(...lines));

    expect(scopesAtLine(scopes, 7, 6).map((s) => s.line)).toEqual([5, 6]);
    expect(scopesAtLine(scopes, 10, 6).map((s) => s.line)).toEqual([8, 9]);
  });

  it("scans multiple begin and end edges on one line left to right", () => {
    const scopes = stickyScopes(
      doc(
        "\\begin{equation}",
        "  a = 1",
        "\\end{equation}\\begin{equation}",
        "  b = 2",
        "\\end{equation}",
        "Let $A = \\begin{pmatrix}1\\end{pmatrix}$ and $B = \\begin{pmatrix}2\\end{pmatrix}$.",
        "tail",
      ),
    );

    expect(scopes).toEqual([
      { line: 1, endLine: 3 },
      { line: 3, endLine: 5 },
    ]);
  });

  it("handles nested environments opening and closing on the same lines without duplicating pinned lines", () => {
    const scopes = stickyScopes(
      doc(
        "\\begin{figure}\\begin{center}",
        "  body",
        "\\end{center}",
        "  caption",
        "\\end{figure}",
      ),
    );

    expect(scopesAtLine(scopes, 2, 6).map((s) => s.line)).toEqual([1]);
    expect(scopesAtLine(scopes, 4, 6).map((s) => s.line)).toEqual([1]);
  });

  it("handles a section heading and an environment starting on the same line", () => {
    const scopes = stickyScopes(
      doc(
        "\\section{Intro}",
        "text",
        "\\section{Math} \\begin{equation}",
        "  x = 1",
        "\\end{equation}",
        "after",
      ),
    );

    expect(scopesAtLine(scopes, 4, 6).map((s) => s.line)).toEqual([3]);
    expect(scopesAtLine(scopes, 6, 6).map((s) => s.line)).toEqual([3]);
  });

  it("ignores commented-out structure", () => {
    expect(stickyScopes(doc("% \\begin{figure}", "body", "more"))).toEqual([]);
  });

  it("treats a percent after a line break backslash pair as a comment", () => {
    expect(
      stickyScopes(doc("a = 1 \\\\% \\begin{equation}", "body", "more")),
    ).toEqual([]);
    expect(
      stickyScopes(doc("a = 1 \\\\\\\\% \\begin{equation}", "body", "more")),
    ).toEqual([]);
    expect(
      stickyScopes(doc("a = 40\\\\\\% \\begin{equation}", "body", "\\end{equation}")),
    ).toEqual([{ line: 1, endLine: 3 }]);
  });

  it("ignores backslash-escaped begin and end text while keeping line-break followed by command", () => {
    expect(stickyScopes(doc("row \\\\begin{equation}", "body", "more"))).toEqual([]);
    expect(
      stickyScopes(doc("row \\\\\\begin{equation}", "body", "\\end{equation}")),
    ).toEqual([{ line: 1, endLine: 3 }]);
  });

  it("ignores inline verbatim commands and verbatim environment interiors", () => {
    const scopes = stickyScopes(
      doc(
        "\\section{Guide}",
        "Use \\verb|\\begin{equation}| and \\lstinline|\\section{Fake}| and \\mintinline{tex}{\\begin{align}}.",
        "\\begin{lstlisting}[language=TeX]",
        "\\section{Code Example}",
        "\\begin{equation}",
        "\\end{lstlisting}",
        "\\begin{comment}",
        "\\section{Hidden}",
        "\\begin{figure}",
        "\\end{comment}",
        "after",
      ),
    );

    expect(scopes).toEqual([
      { line: 1, endLine: 11 },
      { line: 3, endLine: 6 },
    ]);
  });

  it("does not let an unclosed verbatim environment hide subsequent sections", () => {
    const scopes = stickyScopes(
      doc(
        "\\section{A}",
        "\\begin{verbatim}",
        "unfinished",
        "\\section{B}",
        "body",
      ),
    );

    expect(scopesAtLine(scopes, 5, 6).map((s) => s.line)).toEqual([4]);
  });

  it("closes prior sections even when an unclosed or mismatched environment sits between them", () => {
    const scopes = stickyScopes(
      doc(
        "\\section{A}",
        "\\subsection{A1}",
        "\\begin{align}",
        "  x &= 1",
        "\\end{align*}",
        "\\section{B}",
        "\\begin{align}",
        "  y &= 2",
        "\\end{align}",
        "after",
      ),
    );

    expect(scopesAtLine(scopes, 4, 6).map((s) => s.line)).toEqual([1, 2, 3]);
    expect(scopesAtLine(scopes, 8, 6).map((s) => s.line)).toEqual([6, 7]);
    expect(scopesAtLine(scopes, 10, 6).map((s) => s.line)).toEqual([6]);
  });

  it("keeps a matched environment spanning sections while closing earlier sections properly", () => {
    const scopes = stickyScopes(
      doc(
        "\\section{Intro}",
        "text",
        "\\begin{multicols}{2}",
        "\\section{Methods}",
        "body",
        "\\end{multicols}",
        "after",
      ),
    );

    expect(scopesAtLine(scopes, 5, 6).map((s) => s.line)).toEqual([3, 4]);
    expect(scopesAtLine(scopes, 7, 6).map((s) => s.line)).toEqual([4]);
  });

  it("discards unclosed preamble environments at begin document and closes scopes at end document", () => {
    const scopes = stickyScopes(
      doc(
        "\\documentclass{article}",
        "\\newcommand{\\beq}{\\begin{equation}}",
        "\\begin{document}",
        "\\section{Intro}",
        "body",
        "\\end{document}",
        "scratch notes",
      ),
    );

    expect(scopes).toEqual([{ line: 4, endLine: 6 }]);
    expect(scopesAtLine(scopes, 7, 6)).toEqual([]);
  });

  it("recognizes section commands after leading layout commands while ignoring braced macro bodies", () => {
    const scopes = stickyScopes(
      doc(
        "\\newcommand{\\mysec}[1]{\\section{#1}}",
        "\\newcommand{\\beq}{\\begin{equation}}",
        "\\section{Intro}",
        "\\noindent\\paragraph{Setup}",
        "detail",
        "\\clearpage\\section{Results}",
        "\\begin{figure}",
        "  img",
        "\\end{figure} \\section{Discussion}",
        "\\resizebox{\\linewidth}{!}{\\begin{tabular}{ll}",
        "  a & b",
        "\\end{tabular}}",
        "tail",
      ),
    );

    expect(scopesAtLine(scopes, 5, 6).map((s) => s.line)).toEqual([3, 4]);
    expect(scopesAtLine(scopes, 8, 6).map((s) => s.line)).toEqual([6, 7]);
    expect(scopesAtLine(scopes, 11, 6).map((s) => s.line)).toEqual([9, 10]);
    expect(scopesAtLine(scopes, 13, 6).map((s) => s.line)).toEqual([9]);
  });

  it("does not treat an escaped percent as a comment", () => {
    const scopes = stickyScopes(doc("\\section{Up 40\\% here}", "body"));

    expect(scopes).toEqual([{ line: 1, endLine: 2 }]);
  });

  it("closes scopes left open at the end of the document", () => {
    const scopes = stickyScopes(doc("\\begin{figure}", "body", "more"));

    expect(scopes).toEqual([{ line: 1, endLine: 3 }]);
  });

  it("turns itself off past the line budget", () => {
    const huge = Text.of(new Array(STICKY_MAX_LINES + 2).fill("\\section{A}"));

    expect(stickyScopes(huge)).toEqual([]);
  });
});

describe("scopesAtLine", () => {
  const scopes = [
    { line: 1, endLine: 100 },
    { line: 10, endLine: 60 },
    { line: 20, endLine: 30 },
    { line: 70, endLine: 90 },
  ];

  it("returns the containing scopes outermost first", () => {
    expect(scopesAtLine(scopes, 25, 6)).toEqual([
      { line: 1, endLine: 100 },
      { line: 10, endLine: 60 },
      { line: 20, endLine: 30 },
    ]);
  });

  it("drops a scope once the reader has scrolled past its end", () => {
    expect(scopesAtLine(scopes, 65, 6)).toEqual([{ line: 1, endLine: 100 }]);
  });

  it("does not pin a scope whose own line is on screen", () => {
    expect(scopesAtLine(scopes, 20, 6)).toEqual([
      { line: 1, endLine: 100 },
      { line: 10, endLine: 60 },
    ]);
  });

  it("keeps the outermost scopes when the nesting exceeds the cap", () => {
    expect(scopesAtLine(scopes, 25, 2)).toEqual([
      { line: 1, endLine: 100 },
      { line: 10, endLine: 60 },
    ]);
  });

  it("returns nothing at the top of the document", () => {
    expect(scopesAtLine(scopes, 1, 6)).toEqual([]);
  });

  it("deduplicates scopes that start on the same line", () => {
    const duplicated = [
      { line: 1, endLine: 20 },
      { line: 1, endLine: 10 },
      { line: 5, endLine: 15 },
    ];
    expect(scopesAtLine(duplicated, 8, 6)).toEqual([
      { line: 1, endLine: 20 },
      { line: 5, endLine: 15 },
    ]);
  });
});

describe("typstStickyScopes", () => {
  beforeAll(async () => {
    await loadTypstParser();
  });

  const scopes = (...lines: string[]) =>
    typstStickyScopes(
      parsedState(EditorState.create({ doc: lines.join("\n"), extensions: [typstLanguage()] })),
    );

  it("closes a heading at the next same-or-higher-level heading", () => {
    expect(scopes("= A", "body", "== A1", "body", "= B", "body")).toEqual([
      { line: 1, endLine: 4 },
      { line: 3, endLine: 4 },
      { line: 5, endLine: 6 },
    ]);
  });

  it("pins a multi-line embedded call through its closing line", () => {
    expect(scopes("#figure(", '  image("a.png"),', ")", "after")).toEqual([{ line: 1, endLine: 3 }]);
  });

  it("closes headings inside a content block before the block's closing line", () => {
    expect(scopes("#block[", "= Inner", "text", "]", "= Outer", "x")).toEqual([
      { line: 1, endLine: 4 },
      { line: 2, endLine: 3 },
      { line: 5, endLine: 6 },
    ]);
  });

  it("ignores heading markers in raw blocks and comments", () => {
    expect(scopes("```", "= not a heading", "```", "/* = not either */", "x")).toEqual([]);
  });

  it("drops calls that fit on one line and calls that do not start a line", () => {
    expect(scopes("#f(a)", "text #g(", "  b", ")")).toEqual([]);
  });

  it("turns itself off past the line budget", () => {
    const huge = new Array(STICKY_MAX_LINES + 2).fill("= A").join("\n");
    expect(typstStickyScopes(EditorState.create({ doc: huge }))).toEqual([]);
  });
});
