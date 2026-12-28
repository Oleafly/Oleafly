// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { type MathMacroEvent, MathMacros, mathMacroEvents, NO_MATH_PRELUDE } from "./math-macros";
import { renderMathExpression, renderMathSource } from "./math-render";

function macrosOf(source: string): MathMacros {
  return new MathMacros(mathMacroEvents(source).flatMap((event) => (event.kind === "macro" ? [event.macro] : [])));
}

function visible(html: string): string {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content.querySelector(".katex-html")?.textContent?.replace(/[\u200b\s]/gu, "") ?? "";
}

function shown(definitions: string, body: string): string {
  const result = renderMathExpression(body, false, macrosOf(definitions).prelude(body));
  expect(result.message ?? null).toBeNull();
  return visible(result.html);
}

const plain = (body: string) => visible(renderMathExpression(body, false).html);

describe("macros a document defines", () => {
  it.each([
    ["a constant", String.raw`\newcommand{\Expect}{\mathbb{E}}`, String.raw`\Expect X`, String.raw`\mathbb{E} X`],
    ["a name without braces", String.raw`\newcommand\Expect{\mathbb{E}}`, String.raw`\Expect X`, String.raw`\mathbb{E} X`],
    ["the starred form", String.raw`\newcommand*{\norme}[1]{\|#1\|}`, String.raw`\norme{x}`, String.raw`\|x\|`],
    ["an unused argument", String.raw`\newcommand{\first}[2]{#1}`, String.raw`\first{a}{b}c`, "ac"],
    ["a default argument", String.raw`\newcommand{\pow}[2][2]{#2^{#1}}`, String.raw`\pow{x}+\pow[3]{y}`, "x^2+y^3"],
    ["an empty default", String.raw`\newcommand{\sub}[2][]{#2_{#1}}`, String.raw`\sub{x}+\sub[i]{y}`, "x_{}+y_i"],
    ["a macro built on another", String.raw`\newcommand{\E}{\mathbb{E}}\newcommand{\Ex}[1]{\E[#1]}`, String.raw`\Ex{X}`, String.raw`\mathbb{E}[X]`],
    ["a macro defined after the one that uses it", String.raw`\newcommand{\Ex}[1]{\EE[#1]}\newcommand{\EE}{\mathbb{E}}`, String.raw`\Ex{X}`, String.raw`\mathbb{E}[X]`],
    ["a replaced KaTeX command", String.raw`\renewcommand{\epsilon}{\varepsilon}`, String.raw`\epsilon`, String.raw`\varepsilon`],
    ["a robust command", String.raw`\DeclareRobustCommand{\dd}{\mathrm{d}}`, String.raw`\dd x`, String.raw`\mathrm{d}x`],
    ["an operator", String.raw`\DeclareMathOperator{\sgn}{sgn}`, String.raw`\sgn x`, String.raw`\operatorname{sgn} x`],
    ["an operator with limits", String.raw`\DeclareMathOperator*{\argmx}{arg\,max}`, String.raw`\argmx_x f`, String.raw`\operatorname*{arg\,max}_x f`],
    ["a primitive definition", String.raw`\def\half#1{\frac{#1}{2}}`, String.raw`\half{x}`, String.raw`\frac{x}{2}`],
    ["a delimited definition", String.raw`\def\bra#1|{\langle #1|}`, String.raw`\bra x|`, String.raw`\langle x|`],
    ["a macro named with a symbol", String.raw`\def\*{\cdot}\newcommand{\+}[1]{\mathbf{#1}}`, String.raw`a\*\+{b}`, String.raw`a\cdot\mathbf{b}`],
    ["a shorthand made with let", String.raw`\let\eps=\varepsilon \let\vphi\varphi`, String.raw`\eps\vphi`, String.raw`\varepsilon\varphi`],
    ["two commands swapped with let", String.raw`\let\old\phi \let\phi\varphi \let\varphi\old`, String.raw`\phi\varphi`, String.raw`\varphi\phi`],
    ["the old meaning kept with let", String.raw`\let\oldvec\vec \renewcommand{\vec}[1]{\mathbf{\oldvec{#1}}}`, String.raw`\vec{v}`, String.raw`\mathbf{\vec{v}}`],
    ["text helpers around math", String.raw`\newcommand{\Real}{\ensuremath{\mathbb{R}}\xspace}`, String.raw`x\in\Real`, String.raw`x\in\mathbb{R}`],
    ["a text box", String.raw`\newcommand{\st}{\mbox{ s.t. }}`, String.raw`x\st y`, String.raw`x\text{ s.t. }y`],
    ["a comment inside the body", "\\newcommand{\\Expect}{% the expectation }\n  \\mathbb{E}}", String.raw`\Expect`, String.raw`\mathbb{E}`],
  ])("renders %s", (_name, definitions, body, same) => {
    expect(shown(definitions, body)).toBe(plain(same));
  });

  it("renders paired delimiters in their plain, starred and sized forms", () => {
    const definitions = String.raw`\DeclarePairedDelimiter{\abs}{\lvert}{\rvert}\DeclarePairedDelimiter\set{\{}{\}}`;
    expect(shown(definitions, String.raw`\abs{x}`)).toBe(plain(String.raw`\lvert x\rvert`));
    expect(shown(definitions, String.raw`\abs{\abs{x}y}`)).toBe(plain(String.raw`\lvert\lvert x\rvert y\rvert`));
    expect(shown(definitions, String.raw`\set*{\frac12}`)).toBe(plain(String.raw`\left\{\frac12\right\}`));
    const sized = renderMathExpression(String.raw`\abs[\Big]{x}`, false, macrosOf(definitions).prelude(String.raw`\abs`));
    expect(sized.status).toBe("ready");
    expect(sized.html).toContain('minsize="1.8em"');
  });

  it("puts the size of a paired delimiter with a body on its middle bar", () => {
    const definitions = String.raw`\DeclarePairedDelimiterX{\given}[2]{(}{)}{#1\,\delimsize\vert\,#2}`;
    expect(shown(definitions, String.raw`\given{A}{B}`)).toBe(plain(String.raw`(A\,\vert\,B)`));
    expect(shown(definitions, String.raw`\given*{A}{\frac12}`)).toBe(plain(String.raw`\left(A\,\middle\vert\,\frac12\right)`));
    expect(shown(definitions, String.raw`\given[\big]{A}{B}`)).toBe(plain(String.raw`\bigl(A\,\big\vert\,B\bigr)`));
  });

  it("renders document commands with a star, an optional argument and a test for each", () => {
    const definitions = [
      String.raw`\NewDocumentCommand{\pr}{s o m}{\IfBooleanTF{#1}{\mathbf{P}}{P}\IfNoValueF{#2}{_{#2}}(#3)}`,
      String.raw`\NewDocumentCommand\pw{O{2} +m}{#2^{#1}}`,
    ].join("\n");
    expect(shown(definitions, String.raw`\pr{A}+\pr[x]{B}+\pr*[y]{C}`)).toBe(plain(String.raw`P(A)+P_x(B)+\mathbf{P}_y(C)`));
    expect(shown(definitions, String.raw`\pw{x}\pw[k]{y}`)).toBe(plain("x^2y^k"));
  });

  it("carries the macros into environments, numbered or not", () => {
    const body = String.raw`\begin{align}\Expect X &= 1 \label{eq:a}\\ b &= \Expect Y\end{align}`;
    const result = renderMathSource(body, true, macrosOf(String.raw`\newcommand{\Expect}{\mathbb{E}}`).prelude(body));
    expect(result.status).toBe("ready");
    expect(visible(result.html)).toContain("EX");
  });

  it("keeps rendering when a definition uses something KaTeX lacks", () => {
    const definitions = String.raw`\def\sqrt#1{\hrule\kern#1}\newcommand{\Expect}{\mathbb{E}}`;
    expect(shown(definitions, String.raw`\sqrt{x}`)).toBe(plain(String.raw`\sqrt{x}`));
    expect(shown(definitions, String.raw`\sqrt{\Expect}`)).toBe(plain(String.raw`\sqrt{\mathbb{E}}`));
  });

  it("names the command that stops a macro from rendering", () => {
    const body = String.raw`\broken`;
    const result = renderMathExpression(body, false, macrosOf(String.raw`\newcommand{\broken}{\unknownthing}`).prelude(body));
    expect(result.status).toBe("error");
    expect(result.message).toContain("unknownthing");
  });

  it("stops at a macro that calls itself", () => {
    const body = String.raw`\loop`;
    const result = renderMathExpression(body, false, macrosOf(String.raw`\newcommand{\loop}{x\loop}`).prelude(body));
    expect(result.status).toBe("error");
  });

  it("does not let a document replace labels and references in the preview", () => {
    const definitions = String.raw`\def\label#1{LEAK}\renewcommand{\ref}[1]{LEAK}`;
    expect(shown(definitions, String.raw`a \label{eq:a}`)).toBe("a");
    expect(shown(definitions, String.raw`\ref{eq:a}`)).toContain("??");
  });

  it("keeps one document's macros out of another's previews", () => {
    const body = String.raw`\shared`;
    const first = macrosOf(String.raw`\newcommand{\shared}{\alpha}`).prelude(body);
    const second = macrosOf(String.raw`\newcommand{\shared}{\beta}`).prelude(body);
    expect(visible(renderMathExpression(body, false, first).html)).toBe(plain(String.raw`\alpha`));
    expect(visible(renderMathExpression(body, false, second).html)).toBe(plain(String.raw`\beta`));
    expect(renderMathExpression(body, false).status).toBe("error");
  });
});

describe("mathMacroEvents", () => {
  const names = (source: string) =>
    mathMacroEvents(source).map((event) => (event.kind === "macro" ? event.macro.name : `${event.target}|${event.extension}`));

  it("leaves out comments, verbatim text and definitions inside another definition", () => {
    expect(
      names(
        [
          String.raw`% \newcommand{\a}{x}`,
          String.raw`\begin{verbatim}\newcommand{\b}{x}\end{verbatim}`,
          String.raw`\newcommand{\c}{\renewcommand{\d}{y}}`,
          String.raw`\newcommand{\e}{z}`,
        ].join("\n"),
      ),
    ).toEqual(["c", "e"]);
  });

  it("lists the files a document reads, in order", () => {
    expect(
      names(
        String.raw`\documentclass[a4paper]{thesis}\usepackage{amsmath, macros}\input{setup}\newcommand{\a}{x}\include{chapters/one}\import{parts/}{two}`,
      ),
    ).toEqual(["thesis|.cls", "amsmath|.sty", "macros|.sty", "setup|.tex", "a", "chapters/one|.tex", "parts//two|.tex"]);
  });

  it.each([
    String.raw`\newcommand`,
    String.raw`\newcommand{\a}`,
    String.raw`\newcommand{\a}{`,
    String.raw`\newcommand{\a}[12]{x}`,
    String.raw`\newcommand{\a}[x]{y}`,
    String.raw`\newcommand{word}{x}`,
    String.raw`\newcommand{\متن}{x}`,
    String.raw`\def\a`,
    String.raw`\def\a#{x}`,
    String.raw`\let\a`,
    String.raw`\let\a=1`,
    String.raw`\DeclareMathOperator{\a}`,
    String.raw`\DeclarePairedDelimiter{\a}{(}`,
    String.raw`\DeclarePairedDelimiterX{\a}[8]{(}{)}{x}`,
    String.raw`\NewDocumentCommand{\a}{m}`,
    String.raw`\NewDocumentCommand{\a}{e{^}}{x}`,
    String.raw`\NewDocumentCommand{\a}{O}{x}`,
    String.raw`\NewDocumentCommand{x}{m}{x}`,
    String.raw`\input`,
    String.raw`\usepackage{ }`,
    String.raw`\import{a}`,
    "plain text",
  ])("skips the unfinished or unsupported %s", (source) => {
    expect(mathMacroEvents(source)).toEqual([]);
  });

  it("marks a definition that only fills a gap", () => {
    const provided = (event: MathMacroEvent) => event.kind === "macro" && event.provide;
    expect(mathMacroEvents(String.raw`\providecommand{\a}{x}\ProvideDocumentCommand{\b}{}{y}\newcommand{\c}{z}`).map(provided)).toEqual([
      true,
      true,
      false,
    ]);
  });

  it("reads a long class file full of unclosed groups quickly", () => {
    const source = `${String.raw`\newcommand{\a}{`.repeat(20_000)}${String.raw`\newcommand{\ok}{\{x\}}`}`;
    const start = performance.now();
    const events = mathMacroEvents(source);
    expect(performance.now() - start).toBeLessThan(5_000);
    expect(events.map((event) => (event.kind === "macro" ? event.macro.name : event.target))).toEqual(["ok"]);
  });
});

describe("MathMacros.prelude", () => {
  const macros = macrosOf(String.raw`\newcommand{\a}{\b}\newcommand{\b}{x}\newcommand{\c}{y}\renewcommand{\b}{z}`);

  it("holds what a formula uses, directly or through another macro, in the order it was defined", () => {
    expect(macros.prelude(String.raw`\a+1`).macros.map(({ name }) => name)).toEqual(["a", "b", "b"]);
    expect(macros.prelude(String.raw`\c`).macros.map(({ name }) => name)).toEqual(["c"]);
  });

  it("is empty for a formula that uses none", () => {
    expect(macros.prelude(String.raw`\alpha + x`)).toBe(NO_MATH_PRELUDE);
    expect(new MathMacros([]).prelude(String.raw`\a`)).toBe(NO_MATH_PRELUDE);
  });

  it("stays the same when a macro the formula doesn't use changes", () => {
    const edited = macrosOf(String.raw`\newcommand{\a}{\b}\newcommand{\b}{x}\newcommand{\c}{changed}\renewcommand{\b}{z}`);
    expect(edited.prelude(String.raw`\a`).key).toBe(macros.prelude(String.raw`\a`).key);
    expect(edited.prelude(String.raw`\c`).key).not.toBe(macros.prelude(String.raw`\c`).key);
  });
});
