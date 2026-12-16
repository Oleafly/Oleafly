import { describe, it, expect } from "vitest";
import { parseFile } from "./parse-file";
import type { Sym } from "./types";
import { required } from "../test-utils";

const spanOk = (text: string, s: Sym) => text.slice(s.nameFrom, s.nameTo) === s.name;

function def(text: string, kind: string, name: string, path = "main.tex") {
  const r = parseFile(path, text);
  return r.defs.find((d) => d.kind === kind && d.name === name);
}
function use(text: string, kind: string, name: string, path = "main.tex") {
  const r = parseFile(path, text);
  return r.uses.find((u) => u.kind === kind && u.name === name);
}

describe("parseFile: definitions", () => {
  it("finds a \\label with an exact name span", () => {
    const t = "text \\label{fig:one} more";
    const d = required(def(t, "label", "fig:one"));
    expect(d).toBeDefined();
    expect(spanOk(t, d)).toBe(true);
  });

  it.each(["verbatim", "Verbatim*", "lstlisting", "minted", "comment"])("reads nothing out of a %s block", (name) => {
    const shown = String.raw`\section{Shown}\label{shown}\bibitem{shown}\input{shown}`;
    const text = `\\section{Before}\n\\begin{${name}}\n${shown}\n\\end{${name}}\n\\section{After}`;
    const { defs, uses } = parseFile("main.tex", text);
    expect(defs.map((symbol) => symbol.name)).toEqual(["Before", "After"]);
    expect(defs.every((symbol) => spanOk(text, symbol))).toBe(true);
    expect(uses).toEqual([]);
  });

  it.each([
    ["never closed", ""],
    ["opened above another one", "\n\\begin{verbatim}\n\\section{Shown}\n\\end{verbatim}\n\\section{Last}"],
  ])("keeps the headings below a block that is %s", (_state, rest) => {
    const text = `\\section{Before}\n\\begin{verbatim}\n% \\section{Commented}\n\\section{After}${rest}`;
    const names = parseFile("main.tex", text).defs.map((symbol) => symbol.name);
    expect(names).toEqual(rest ? ["Before", "After", "Last"] : ["Before", "After"]);
  });

  it("reads nothing out of inline verbatim text", () => {
    expect(parseFile("main.tex", String.raw`Type \verb|\section{Shown}| or \lstinline{\label{shown}`).defs).toEqual([]);
  });

  it("finds \\newcommand macros (braced and unbraced) without the backslash", () => {
    expect(def("\\newcommand{\\foo}{x}", "macro", "foo")).toBeDefined();
    expect(def("\\newcommand\\bar{x}", "macro", "bar")).toBeDefined();
    expect(def("\\renewcommand{\\baz}{x}", "macro", "baz")).toBeDefined();
    const d = required(def("\\newcommand{\\foo}{x}", "macro", "foo"));
    expect("\\newcommand{\\foo}{x}".slice(d.nameFrom, d.nameTo)).toBe("foo");
  });

  it("finds \\def and \\DeclareMathOperator macros", () => {
    expect(def("\\def\\R{\\mathbb{R}}", "macro", "R")).toBeDefined();
    expect(def("\\DeclareMathOperator{\\argmax}{arg\\,max}", "macro", "argmax")).toBeDefined();
    expect(def("\\DeclareMathOperator*{\\Argmin}{arg min}", "macro", "Argmin")).toBeDefined();
  });

  it("keeps Unicode letters in XeTeX macro names", () => {
    const t = "\\newcommand{\\výsledek}{42} Dvo\\v{r}\\'ak";
    const d = required(def(t, "macro", "výsledek"));
    expect(t.slice(d.nameFrom, d.nameTo)).toBe("výsledek");
    expect(def(t, "macro", "v")).toBeUndefined();
    expect(def("\\def\\αβ{AB}", "macro", "αβ")).toBeDefined();
  });

  it("finds \\newtheorem, \\newenvironment, and glossary entries", () => {
    expect(def("\\newtheorem{thm}{Theorem}", "theorem", "thm")).toBeDefined();
    expect(def("\\newenvironment{myenv}{a}{b}", "environment", "myenv")).toBeDefined();
    expect(def("\\newglossaryentry{gpu}{name=GPU}", "glossary", "gpu")).toBeDefined();
    expect(def("\\newacronym{ml}{ML}{Machine Learning}", "glossary", "ml")).toBeDefined();
  });

  it("finds sections with a level and title", () => {
    const d = required(def("\\section{Introduction}", "section", "Introduction"));
    expect(d).toBeDefined();
    expect(d.level).toBe(2);
    expect(def("\\subsection{Background}", "section", "Background")?.level).toBe(3);
  });

  it("ignores sectioning commands inside macro and environment definitions", () => {
    const t = String.raw`\newcommand{\nsubsection}[1]{\subsection{\MakeUppercase{#1}}}
\newcommand{\clearpageforsection}{\clearpage}
\let\oldsection\section
\renewcommand\section{\clearpageforsection\oldsection}
\def\mysec#1{\section*{#1}}
\long\def\other{\subsection{Hidden}}
\newenvironment{panel}[1][x]{\begin{center}\subsection{Start}}{\subsection{End}\end{center}}
\NewDocumentCommand{\topic}{m}{\section{#1}}
\NewDocumentEnvironment{wrap}{o}{\chapter{Open}}{\chapter{Close}}
\section{Real}
\nsubsection{Not a heading}
\subsection*{{\color{oiB}Kept}}`;
    const sections = parseFile("main.tex", t)
      .defs.filter((d) => d.kind === "section")
      .map((d) => d.name);
    expect(sections).toEqual(["Real", String.raw`{\color{oiB}Kept}`]);
  });

  it("captures a section title with nested braces whole (exact name span)", () => {
    const t = "\\section{Intro to \\texttt{foo}} body";
    const d = required(def(t, "section", "Intro to \\texttt{foo}"));
    expect(d).toBeDefined();
    expect(spanOk(t, d)).toBe(true);
    const t2 = "\\section{A \\texttt{x}}\n\\label{sec:a}";
    expect(def(t2, "section", "A \\texttt{x}")).toBeDefined();
    expect(def(t2, "label", "sec:a")).toBeDefined();
  });

  it("finds a section with a short title and keeps the full title", () => {
    const t = "\\subsection[Short]\n  {Full title} body";
    const d = required(def(t, "section", "Full title"));
    expect(d.level).toBe(3);
    expect(spanOk(t, d)).toBe(true);
    expect(t.slice(d.from, d.to)).toBe("\\subsection[Short]\n  {Full title}");
  });

  it("ends a short title at the first bracket outside braces", () => {
    const t = String.raw`\section[{$[0,1]$} bound]{Bounds on $[0,1]$}`;
    expect(def(t, "section", "Bounds on $[0,1]$")).toBeDefined();
    const sections = parseFile("main.tex", "\\section[Short]\n\\section[A {B}\n\\section{Next}")
      .defs.filter((d) => d.kind === "section")
      .map((d) => d.name);
    expect(sections).toEqual(["Next"]);
  });

  it("keeps an unclosed short title inside its paragraph", () => {
    const t = "\\section[{Intro}\n\nWe follow \\cite[p.~3]{knuth}.\n\n\\section{Two}\n\n\\section[3]{Three}";
    const sections = parseFile("main.tex", t)
      .defs.filter((d) => d.kind === "section")
      .map((d) => d.name);
    expect(sections).toEqual(["Two", "Three"]);
  });

  it("parses only bib entries from a .bib file", () => {
    const t = "@article{smith21,\n title={X}\n}\n@book{jones19, title={Y}}";
    const r = parseFile("refs.bib", t);
    expect(r.defs.filter((d) => d.kind === "bibentry").map((d) => d.name).sort()).toEqual(["jones19", "smith21"]);
    expect(r.defs.some((d) => d.kind === "label")).toBe(false);
  });

  it("skips @comment/@string in .bib", () => {
    const r = parseFile("r.bib", "@string{x = {y}}\n@article{real, title={Z}}");
    expect(r.defs.filter((d) => d.kind === "bibentry").map((d) => d.name)).toEqual(["real"]);
  });

  it("treats \\bibitem as a bib entry (inline bibliographies)", () => {
    expect(def("\\bibitem{knuth84}", "bibentry", "knuth84")).toBeDefined();
    expect(def("\\bibitem[KL]{lamport86}", "bibentry", "lamport86")).toBeDefined();
  });
});

describe("parseFile: uses", () => {
  it("finds \\ref and \\eqref uses", () => {
    expect(use("see \\ref{fig:one}", "ref", "fig:one")).toBeDefined();
    expect(use("\\eqref{eq:2}", "ref", "eq:2")).toBeDefined();
  });

  it("splits multi-label \\cref into one use per label with correct spans", () => {
    const t = "\\cref{a,b}";
    const r = parseFile("m.tex", t);
    const refs = r.uses.filter((u) => u.kind === "ref");
    expect(refs.map((u) => u.name).sort()).toEqual(["a", "b"]);
    for (const u of refs) expect(spanOk(t, u)).toBe(true);
  });

  it("finds \\cite uses and splits multiple keys, ignoring the optional arg", () => {
    const t = "\\citep[p.~5]{smith21,jones19}";
    const r = parseFile("m.tex", t);
    expect(r.uses.filter((u) => u.kind === "cite").map((u) => u.name).sort()).toEqual(["jones19", "smith21"]);
  });

  it("finds glossary uses, \\begin environments, and \\input edges", () => {
    expect(use("\\gls{gpu}", "glossaryuse", "gpu")).toBeDefined();
    expect(use("\\begin{thm}", "envuse", "thm")).toBeDefined();
    const e = required(use("\\input{sections/intro}", "inputedge", "sections/intro", "main.tex"));
    expect(e).toBeDefined();
    expect(e.target).toBe("sections/intro.tex");
  });
});

describe("parseFile: comments", () => {
  it("stops looking for a theorem's counter at the next command", () => {
    const uses = parseFile("a.tex", "\\newtheorem{a}[\n\\newtheorem{b}[thm]{B}").uses;
    expect(uses.map((sym) => sym.name)).toEqual(["thm"]);
    expect(parseFile("a.tex", "\\newtheorem{a}[\n".repeat(100_000)).uses).toEqual([]);
  });

  it("ignores commands inside comments", () => {
    expect(def("% \\label{ignored}\n\\label{real}", "label", "ignored")).toBeUndefined();
    expect(def("% \\label{ignored}\n\\label{real}", "label", "real")).toBeDefined();
  });
  it("does not treat an escaped \\% as a comment", () => {
    expect(use("50\\% done \\ref{r}", "ref", "r")).toBeDefined();
  });
});

describe("parseFile: input targets", () => {
  const target = (text: string, name: string, path = "main.tex") =>
    use(text, "inputedge", name, path)?.target;

  it("adds .tex when the last segment has no extension", () => {
    expect(target("\\input{sections/intro}", "sections/intro")).toBe(
      "sections/intro.tex",
    );
  });
  it("keeps an existing extension", () => {
    expect(target("\\input{sections/intro.tex}", "sections/intro.tex")).toBe(
      "sections/intro.tex",
    );
  });
  it("keeps every extension after the first dot in the last segment", () => {
    expect(target("\\input{a.b.c}", "a.b.c")).toBe("a.b.c");
  });
  it("treats a dotted directory with a bare file name as extensionless", () => {
    expect(target("\\input{v1.0/intro}", "v1.0/intro")).toBe(
      "v1.0/intro.tex",
    );
  });
  it("treats a trailing dot as no extension", () => {
    expect(target("\\input{intro.}", "intro.")).toBe("intro..tex");
  });
});

describe("parseFile: unusual inputs", () => {
  it("skips a section whose title never closes", () => {
    const parsed = parseFile("main.tex", "\\section{Intro\n\\label{a}");
    expect(parsed.defs.filter((d) => d.kind === "section")).toEqual([]);
    expect(parsed.defs.some((d) => d.kind === "label" && d.name === "a")).toBe(true);
  });

  it("resolves absolute-looking includes against the including folder", () => {
    const nested = parseFile("chapters/main.tex", "\\input{/parts/intro}");
    expect(nested.uses.find((u) => u.kind === "inputedge")?.target).toBe("chapters/parts/intro.tex");
    const root = parseFile("main.tex", "\\include{./data.v2.tex}");
    expect(root.uses.find((u) => u.kind === "inputedge")?.target).toBe("data.v2.tex");
  });

  it("ignores empty and starred keys in a multi-key citation", () => {
    const parsed = parseFile("main.tex", "\\cite{a,, *,b}");
    expect(parsed.uses.filter((u) => u.kind === "cite").map((u) => u.name)).toEqual(["a", "b"]);
  });
});

describe("parseFile: Quarto sources", () => {
  it("reads headings from .qmd and .Rmd files and skips code chunk comments", () => {
    const text = "---\ntitle: Paper\n---\n\n# Introduction\n\n```{r}\n#| label: fig-a\n# not a heading\nplot(1)\n```\n\n## Methods {#sec-methods}\n";
    for (const path of ["paper.qmd", "analysis.Rmd"]) {
      const sections = parseFile(path, text).defs.filter((d) => d.kind === "section");
      expect(sections.map((d) => [d.name, d.level])).toEqual([
        ["Introduction", 0],
        ["Methods", 1],
      ]);
    }
  });
});
