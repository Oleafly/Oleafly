import { describe, expect, it } from "vitest";
import { latexMathMacros } from "./analyze-file";

describe("latexMathMacros", () => {
  it("reads the replacement text of every macro a preamble defines, in order", () => {
    const preamble = String.raw`\documentclass{article}
\newcommand{\etasq}{\ensuremath{\eta_p^2}}
\newcommand\cohensd{\ensuremath{d}}
\renewcommand{\vec}[1]{\mathbf{#1}}
\providecommand{\R}{\mathbb{R}}
% \newcommand{\hidden}{x}
\def\half{\frac{1}{2}}
\DeclareMathOperator{\Var}{Var}
\DeclareMathOperator*{\argmax}{arg\,max}
\newcommand{\opt}[1][x]{#1}`;
    expect(latexMathMacros(preamble)).toEqual({
      "\\etasq": String.raw`\ensuremath{\eta_p^2}`,
      "\\cohensd": String.raw`\ensuremath{d}`,
      "\\vec": String.raw`\mathbf{#1}`,
      "\\R": String.raw`\mathbb{R}`,
      "\\half": String.raw`\frac{1}{2}`,
      "\\Var": String.raw`\operatorname{Var}`,
      "\\argmax": String.raw`\operatorname*{arg\,max}`,
    });
  });

  it("finds nothing in a file without definitions", () => {
    expect(latexMathMacros("Text with $x$ only.")).toEqual({});
  });
});
