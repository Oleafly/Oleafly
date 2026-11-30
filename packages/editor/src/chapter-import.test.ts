import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type ChapterImportInput, type ChapterSourceFile, planChapterImport } from "./chapter-import";
import { applyTextEdits } from "./file-references";

const THESIS_MAIN = String.raw`\documentclass{report}
\usepackage{amsmath}
\usepackage{graphicx}
\newcommand{\R}{\mathbb{R}}
\newcommand{\vect}[1]{\boldsymbol{#1}}
\begin{document}
\tableofcontents
\include{chapters/intro}
\appendix
\include{chapters/extra}
\bibliographystyle{plain}
\bibliography{refs}
\end{document}
`;

const THESIS_INTRO = String.raw`\chapter{Introduction}\label{sec:intro}
See \cref{sec:intro}.
`;

const PAPER_MAIN = String.raw`\documentclass{article}
\usepackage{amsmath,booktabs}
\usepackage[capitalise]{cleveref}
\usepackage{graphicx}
\graphicspath{{figures/}}
\newcommand{\R}{\mathbb{R}}
\newcommand{\method}{PS-FCN}
\newcommand{\vect}[1]{\mathbf{#1}}
\DeclareMathOperator*{\argmin}{arg\,min}
\title{PS-FCN: A Flexible Network\thanks{Code online.} for Photometric Stereo}
\author{A. Author}
\begin{document}
\maketitle
\begin{abstract}
We present \method{}.
\end{abstract}
\section{Introduction}
\label{sec:intro}
We estimate $\vect{n} \in \R^3$ and refer to \cref{sec:method,fig:pipeline}.
\input{sections/method}
\bibliographystyle{plain}
\bibliography{refs}
\end{document}
`;

const PAPER_METHOD = String.raw`\section{Method}\label{sec:method}
\begin{figure}
\includegraphics[width=\linewidth]{pipeline}
\caption{The \method{} pipeline.}\label{fig:pipeline}
\end{figure}
The normal $\vect{n}$ minimises $\argmin_x f$, as in \eqref{eq:loss} and \vector.
% \vect{commented}
\begin{equation}\label{eq:loss} L = \|\vect{n}\| \end{equation}
`;

function files(texts: Record<string, string>): ChapterSourceFile[] {
  return Object.entries(texts).map(([path, content]) => ({ path, content }));
}

function input(overrides: Partial<ChapterImportInput> = {}, paper: Record<string, string> = {}): ChapterImportInput {
  return {
    thesis: {
      main: "main.tex",
      files: files({ "main.tex": THESIS_MAIN, "chapters/intro.tex": THESIS_INTRO, "chapters/extra.tex": "" }),
      paths: ["main.tex", "chapters", "chapters/intro.tex", "chapters/extra.tex", "refs.bib"],
    },
    paper: {
      name: "PS-FCN paper",
      main: "main.tex",
      files: files({ "main.tex": PAPER_MAIN, "sections/method.tex": PAPER_METHOD, ...paper }),
      assets: ["figures/pipeline.pdf", "figures/unused.png", "refs.bib"],
    },
    slug: "ps-fcn",
    ...overrides,
  };
}

function written(plan: ReturnType<typeof planChapterImport>, path: string): string | undefined {
  return plan.files.find((file) => file.path === path)?.content;
}

describe("planChapterImport", () => {
  it("turns a paper into a chapter folder and wires it into the thesis", () => {
    const plan = planChapterImport(input());
    expect(plan.blockers).toEqual([]);
    expect(plan.root).toBe("chapters/ps-fcn");
    expect(plan.files.map((file) => file.path)).toEqual([
      "chapters/ps-fcn/chapter.tex",
      "chapters/ps-fcn/macros.tex",
      "chapters/ps-fcn/sections/method.tex",
    ]);
    expect(written(plan, "chapters/ps-fcn/chapter.tex")).toBe(String.raw`\chapter{PS-FCN: A Flexible Network for Photometric Stereo}

\section*{Abstract}
We present \method{}.
\section{Introduction}
\label{ps-fcn:sec:intro}
We estimate $\vectPsFcn{n} \in \R^3$ and refer to \cref{ps-fcn:sec:method,ps-fcn:fig:pipeline}.
\input{chapters/ps-fcn/sections/method}
`);
    expect(written(plan, "chapters/ps-fcn/macros.tex")).toBe(String.raw`\newcommand{\method}{PS-FCN}
\newcommand{\vectPsFcn}[1]{\mathbf{#1}}
\DeclareMathOperator*{\argmin}{arg\,min}
`);
    expect(written(plan, "chapters/ps-fcn/sections/method.tex")).toBe(String.raw`\section{Method}\label{ps-fcn:sec:method}
\begin{figure}
\includegraphics[width=\linewidth]{chapters/ps-fcn/figures/pipeline}
\caption{The \method{} pipeline.}\label{ps-fcn:fig:pipeline}
\end{figure}
The normal $\vectPsFcn{n}$ minimises $\argmin_x f$, as in \eqref{ps-fcn:eq:loss} and \vector.
% \vect{commented}
\begin{equation}\label{ps-fcn:eq:loss} L = \|\vectPsFcn{n}\| \end{equation}
`);
    expect(plan.assets).toEqual([
      { from: "refs.bib", to: "chapters/ps-fcn/refs.bib" },
      { from: "figures/pipeline.pdf", to: "chapters/ps-fcn/figures/pipeline.pdf" },
    ]);
    expect(plan.definitions).toBe(3);
    expect(plan.clashes).toEqual([
      {
        name: String.raw`\vect`,
        kind: "command",
        paper: String.raw`\newcommand{\vect}[1]{\mathbf{#1}}`,
        thesis: String.raw`\newcommand{\vect}[1]{\boldsymbol{#1}}`,
        renamed: String.raw`\vectPsFcn`,
        choice: "rename",
      },
    ]);
    expect(plan.labels).toEqual({ count: 4, duplicates: ["sec:intro"], prefix: true });
    expect(plan.packages).toEqual([
      { name: "booktabs", line: String.raw`\usepackage{booktabs}` },
      { name: "cleveref", line: String.raw`\usepackage[capitalise]{cleveref}` },
    ]);
    expect(plan.bibliographies).toEqual(["chapters/ps-fcn/refs.bib"]);
    expect(plan.unresolved).toEqual([]);
    expect(plan.lines).toEqual([String.raw`\input{chapters/ps-fcn/macros}`, String.raw`\include{chapters/ps-fcn/chapter}`]);
    expect(applyTextEdits(THESIS_MAIN, plan.mainEdits)).toBe(String.raw`\documentclass{report}
\usepackage{amsmath}
\usepackage{graphicx}
\newcommand{\R}{\mathbb{R}}
\newcommand{\vect}[1]{\boldsymbol{#1}}
\input{chapters/ps-fcn/macros}

\begin{document}
\tableofcontents
\include{chapters/intro}
\include{chapters/ps-fcn/chapter}

\appendix
\include{chapters/extra}
\bibliographystyle{plain}
\bibliography{refs}
\end{document}
`);
  });

  it("reuses the name an earlier import of the same paper gave a clashing macro", () => {
    const earlier = String.raw`\newcommand{\method}{PS-FCN}
\newcommand{\vectPsFcn}[1]{\mathbf{#1}}
`;
    const base = input();
    const plan = planChapterImport({
      ...base,
      slug: "ps-fcn2",
      thesis: {
        ...base.thesis,
        files: [...base.thesis.files, { path: "chapters/ps-fcn/macros.tex", content: earlier }],
        paths: [...base.thesis.paths, "chapters/ps-fcn", "chapters/ps-fcn/macros.tex"],
      },
    });
    expect(plan.clashes.map((clash) => clash.renamed)).toEqual([String.raw`\vectPsFcn`]);
    expect(written(plan, "chapters/ps-fcn2/macros.tex")).toBe(String.raw`\DeclareMathOperator*{\argmin}{arg\,min}
`);
    expect(written(plan, "chapters/ps-fcn2/sections/method.tex")).toContain(String.raw`$\vectPsFcn{n}$`);
  });

  it("gives a clashing macro a free name when the thesis already uses the usual one", () => {
    const other = String.raw`\newcommand{\vectPsFcn}[1]{\vec{#1}}
\newcommand{\vectPsFcnB}[1]{\hat{#1}}
`;
    const base = input();
    const plan = planChapterImport({
      ...base,
      thesis: {
        ...base.thesis,
        files: [...base.thesis.files, { path: "chapters/other/macros.tex", content: other }],
        paths: [...base.thesis.paths, "chapters/other", "chapters/other/macros.tex"],
      },
    });
    expect(plan.clashes.map((clash) => clash.renamed)).toEqual([String.raw`\vectPsFcnC`]);
    expect(written(plan, "chapters/ps-fcn/macros.tex")).toContain(String.raw`\newcommand{\vectPsFcnC}[1]{\mathbf{#1}}`);
    expect(written(plan, "chapters/ps-fcn/sections/method.tex")).toContain(String.raw`$\vectPsFcnC{n}$`);
  });

  it("keeps the thesis version of a clashing macro and leaves labels alone when asked", () => {
    const plan = planChapterImport(input({ clashes: { [String.raw`\vect`]: "keep" }, prefixLabels: false }));
    expect(plan.clashes.map((clash) => clash.choice)).toEqual(["keep"]);
    expect(written(plan, "chapters/ps-fcn/macros.tex")).not.toContain(String.raw`\vect`);
    const method = written(plan, "chapters/ps-fcn/sections/method.tex");
    expect(method).toContain(String.raw`$\vect{n}$`);
    expect(method).toContain(String.raw`\label{fig:pipeline}`);
    expect(written(plan, "chapters/ps-fcn/chapter.tex")).toContain(String.raw`\cref{sec:method,fig:pipeline}`);
    expect(plan.labels.prefix).toBe(false);
  });

  it("leaves labels unprefixed by default when none of them is taken", () => {
    const thesis = input().thesis;
    const plan = planChapterImport(
      input({ thesis: { ...thesis, files: thesis.files.filter((file) => file.path !== "chapters/intro.tex") } }),
    );
    expect(plan.labels).toEqual({ count: 4, duplicates: [], prefix: false });
    expect(written(plan, "chapters/ps-fcn/chapter.tex")).toContain(String.raw`\label{sec:intro}`);
  });

  it("never writes over an existing chapter folder and checks the slug", () => {
    const thesis = input().thesis;
    expect(planChapterImport(input({ thesis: { ...thesis, paths: [...thesis.paths, "Chapters/PS-FCN/old.tex"] } })).blockers).toEqual([
      "exists",
    ]);
    expect(planChapterImport(input({ slug: "ps fcn" })).blockers).toEqual(["slug"]);
    expect(planChapterImport(input({ slug: "../escape" })).blockers).toEqual(["slug"]);
  });

  it("does not add the chapter line twice", () => {
    const thesis = input().thesis;
    const main = THESIS_MAIN.replace(String.raw`\appendix`, String.raw`\include{chapters/ps-fcn/chapter}` + "\n" + String.raw`\appendix`);
    const plan = planChapterImport(
      input({
        thesis: {
          ...thesis,
          files: thesis.files.map((file) => (file.path === "main.tex" ? { ...file, content: main } : file)),
        },
      }),
    );
    expect(plan.lines).toEqual([String.raw`\input{chapters/ps-fcn/macros}`]);
    expect(plan.mainEdits).toHaveLength(1);
  });

  it("places the chapter under a thesis main that lives in a folder", () => {
    const plan = planChapterImport(
      input({
        thesis: {
          main: "src/thesis.tex",
          files: files({ "src/thesis.tex": THESIS_MAIN }),
          paths: ["src", "src/thesis.tex"],
        },
      }),
    );
    expect(plan.root).toBe("src/chapters/ps-fcn");
    expect(plan.assets[0]).toEqual({ from: "refs.bib", to: "src/chapters/ps-fcn/refs.bib" });
    expect(written(plan, "src/chapters/ps-fcn/chapter.tex")).toContain(String.raw`\input{chapters/ps-fcn/sections/method}`);
    expect(plan.lines).toEqual([String.raw`\input{chapters/ps-fcn/macros}`, String.raw`\include{chapters/ps-fcn/chapter}`]);
  });

  it("reports a paper or thesis without a document body", () => {
    const plan = planChapterImport(input({}, { "main.tex": String.raw`\newcommand{\x}{y}` }));
    expect(plan.blockers).toEqual(["paperDocument"]);
    expect(plan.files).toEqual([]);
    expect(plan.title).toBe("PS-FCN paper");
    const thesis = input().thesis;
    expect(
      planChapterImport(input({ thesis: { ...thesis, files: files({ "main.tex": "\\chapter{Loose}" }) } })).blockers,
    ).toEqual(["thesisDocument"]);
  });

  it("merges preamble inputs, renames clashing theorems and guards built-in overrides", () => {
    const thesis = input().thesis;
    const thesisMain = THESIS_MAIN.replace(
      String.raw`\begin{document}`,
      String.raw`\newtheorem{theorem}{Theorem}[chapter]` + "\n" + String.raw`\begin{document}`,
    );
    const paperMain = String.raw`\documentclass{article}
\input{math_commands}
\renewcommand{\figurename}{Fig.}
\title{}
\begin{document}
\begin{theorem}\label{thm:main}Holds.\end{theorem}
\begin{lemma}A lemma.\end{lemma}
\include{chapter}
\input{missing/file}
\end{document}
`;
    const plan = planChapterImport(
      input(
        {
          thesis: {
            ...thesis,
            files: thesis.files.map((file) => (file.path === "main.tex" ? { ...file, content: thesisMain } : file)),
          },
        },
        {
          "main.tex": paperMain,
          "math_commands.tex": String.raw`\newtheorem{theorem}{Theorem}
\newtheorem{lemma}[theorem]{Lemma}
`,
          "chapter.tex": String.raw`\section{Old chapter file}\input{sections/method}`,
        },
      ),
    );
    expect(plan.blockers).toEqual([]);
    expect(plan.title).toBe("PS-FCN paper");
    expect(plan.clashes.map((clash) => [clash.name, clash.thesis, clash.renamed])).toEqual([
      ["theorem", String.raw`\newtheorem{theorem}{Theorem}[chapter]`, "theoremPsFcn"],
      [String.raw`\figurename`, null, String.raw`\figurenamePsFcn`],
    ]);
    expect(written(plan, "chapters/ps-fcn/macros.tex")).toBe(String.raw`\newtheorem{theoremPsFcn}{Theorem}
\newtheorem{lemma}[theoremPsFcn]{Lemma}
\newcommand{\figurenamePsFcn}{Fig.}
`);
    expect(plan.files.map((file) => file.path)).toEqual([
      "chapters/ps-fcn/chapter.tex",
      "chapters/ps-fcn/macros.tex",
      "chapters/ps-fcn/chapter-2.tex",
      "chapters/ps-fcn/sections/method.tex",
    ]);
    expect(written(plan, "chapters/ps-fcn/chapter.tex")).toBe(String.raw`\chapter{PS-FCN paper}

\begin{theoremPsFcn}\label{thm:main}Holds.\end{theoremPsFcn}
\begin{lemma}A lemma.\end{lemma}
\input{chapters/ps-fcn/chapter-2}
\input{missing/file}
`);
    expect(plan.unresolved).toEqual(["missing/file", "pipeline"]);
  });
});

const pandocPaper = readFileSync(new URL("./__fixtures__/pandoc-word-paper.tex", import.meta.url), "utf8").replace(
  /\r\n?/gu,
  "\n",
);

function fromWord(
  thesis: ChapterImportInput["thesis"] = input().thesis,
  main = pandocPaper,
  slug = "chapter-from-word",
): ReturnType<typeof planChapterImport> {
  return planChapterImport({
    thesis,
    paper: {
      name: "chapter-from-word",
      main: "main.tex",
      files: files({ "main.tex": main }),
      assets: ["assets/media/rId10.png"],
    },
    slug,
  });
}

describe("planChapterImport with a pandoc paper from Word", () => {
  it("carries the paper's counter and box and wraps only its @ names", () => {
    expect(written(fromWord(), "chapters/chapter-from-word/macros.tex")).toBe(String.raw`\newcounter{none}
\makeatletter
\newsavebox\pandoc@box
\newcommand*\pandocbounded[1]{% scales image to fit in text height/width
  \sbox\pandoc@box{#1}%
  \Gscale@div\@tempa{\textheight}{\dimexpr\ht\pandoc@box+\dp\pandoc@box\relax}%
  \Gscale@div\@tempb{\linewidth}{\wd\pandoc@box}%
  \ifdim\@tempb\p@<\@tempa\p@\let\@tempa\@tempb\fi% select the smaller of both
  \ifdim\@tempa\p@<\p@\scalebox{\@tempa}{\usebox\pandoc@box}%
  \else\usebox{\pandoc@box}%
  \fi%
}
\makeatother
\providecommand{\tightlist}{%
  \setlength{\itemsep}{0pt}\setlength{\parskip}{0pt}}
`);
  });

  it("titles the chapter with the paper's only top heading and lifts the headings under it", () => {
    const plan = fromWord();
    const chapter = written(plan, "chapters/chapter-from-word/chapter.tex") ?? "";
    expect(plan.title).toBe("Fieldwork in the Western Ghats");
    expect(chapter).toMatch(
      /^\\chapter\{Fieldwork in the Western\nGhats\}\\label\{fieldwork-in-the-western-ghats\}\n\nThis chapter/u,
    );
    expect(chapter).toContain(String.raw`\section{Sites and methods}\label{sites-and-methods}`);
    expect(chapter).not.toContain(String.raw`\subsection`);
  });

  it("keeps an unnumbered heading unnumbered and moves its contents line with it", () => {
    const unnumbered = pandocPaper
      .replace(String.raw`\section{Fieldwork`, String.raw`\section*{Fieldwork`)
      .replace(
        String.raw`\label{fieldwork-in-the-western-ghats}`,
        String.raw`\label{fieldwork-in-the-western-ghats}
\addcontentsline{toc}{section}{Fieldwork in the Western Ghats}`,
      )
      .replace(
        String.raw`\subsection{Sites and methods}\label{sites-and-methods}`,
        String.raw`\subsection*{Sites and methods}\label{sites-and-methods}
\addcontentsline{toc}{subsection}{Sites and methods}`,
      );
    const chapter = written(fromWord(input().thesis, unnumbered), "chapters/chapter-from-word/chapter.tex") ?? "";
    expect(chapter).toMatch(/^\\chapter\*\{Fieldwork/u);
    expect(chapter).toContain(String.raw`\addcontentsline{toc}{chapter}{Fieldwork in the Western Ghats}`);
    expect(chapter).toContain(String.raw`\section*{Sites and methods}`);
    expect(chapter).toContain(String.raw`\addcontentsline{toc}{section}{Sites and methods}`);
  });

  it("keeps the project name as the title when the paper has more than one top heading", () => {
    const flat = pandocPaper.replace(String.raw`\subsection{Sites`, String.raw`\section{Sites`);
    expect(written(fromWord(input().thesis, flat, "flat"), "chapters/flat/chapter.tex")).toMatch(
      /^\\chapter\{chapter-from-word\}\n\n\\section\{Fieldwork/u,
    );
  });

  it("adds the table packages the chapter uses and leaves out the paper's engine and optional branches", () => {
    const plan = fromWord();
    expect(plan.lines).toEqual([
      String.raw`\usepackage{longtable}`,
      String.raw`\usepackage{booktabs}`,
      String.raw`\usepackage{array}`,
      String.raw`\usepackage{calc}`,
      String.raw`\input{chapters/chapter-from-word/macros}`,
      String.raw`\include{chapters/chapter-from-word/chapter}`,
    ]);
    expect(applyTextEdits(THESIS_MAIN, plan.mainEdits)).toContain(String.raw`\usepackage{longtable}
\usepackage{booktabs}
\usepackage{array}
\usepackage{calc}
\input{chapters/chapter-from-word/macros}

\begin{document}`);
    expect(plan.packages.map((entry) => entry.name)).toEqual([
      "xcolor",
      "amssymb",
      "iftex",
      "lmodern",
      "etoolbox",
      "bookmark",
    ]);
  });

  it("reuses the counter and packages an earlier Word chapter brought in", () => {
    const first = fromWord();
    const thesis = {
      main: "main.tex",
      files: [
        { path: "main.tex", content: applyTextEdits(THESIS_MAIN, first.mainEdits) },
        ...first.files.filter((file) => file.path.endsWith("macros.tex")),
      ],
      paths: ["main.tex", "chapters", ...first.files.map((file) => file.path)],
    };
    const second = fromWord(thesis, pandocPaper, "second");
    expect(written(second, "chapters/second/macros.tex")).toBeUndefined();
    expect(second.lines).toEqual([String.raw`\include{chapters/second/chapter}`]);
  });
});

describe("planChapterImport with an ordinary paper", () => {
  it("carries registers with their values and @ helpers the chapter calls, and leaves branch-only packages out", () => {
    const paperMain = String.raw`\documentclass{article}
\usepackage{ifthen}
\ifthenelse{\equal{a}{a}}{}{}
\usepackage{siunitx,tabularx,multirow}
\newif\ifdraft
\drafttrue
\newlength{\figw}
\setlength{\figw}{2cm}
\newcommand{\eg}{e.g.\@ }
\makeatletter
\newcommand{\eqnum}{\@ifstar{a}{b}}
\def\@maketitle{X}
\renewcommand\@seccntformat[1]{}
\makeatother
\ifpdf
  \usepackage{graphicx}
\else
  \usepackage[dvips]{graphicx}
\fi
\IfFileExists{x.sty}{\usepackage{x}}{}
\iffalse\usepackage{dead}\fi
\begin{document}
\section{One}
\ifdraft draft\fi \eg\eqnum \includegraphics[width=\figw]{a}
\begin{tabularx}{\linewidth}{X} \multirow{2}{*}{a} \end{tabularx}
\section{Two}
\end{document}
`;
    const thesis = {
      main: "main.tex",
      files: files({
        "main.tex": String.raw`\documentclass{report}
\usepackage{graphicx}
\begin{document}
\end{document}
`,
      }),
      paths: ["main.tex"],
    };
    const plan = planChapterImport({
      thesis,
      paper: { name: "Plain paper", main: "main.tex", files: files({ "main.tex": paperMain }), assets: [] },
      slug: "plain",
    });
    expect(written(plan, "chapters/plain/macros.tex")).toBe(String.raw`\newif\ifdraft
\drafttrue
\newlength{\figw}
\setlength{\figw}{2cm}
\newcommand{\eg}{e.g.\@ }
\makeatletter
\newcommand{\eqnum}{\@ifstar{a}{b}}
\makeatother
`);
    expect(plan.clashes).toEqual([]);
    expect(plan.lines.slice(0, 2)).toEqual([String.raw`\usepackage{tabularx}`, String.raw`\usepackage{multirow}`]);
    expect(plan.packages.map((entry) => entry.name)).toEqual(["ifthen", "siunitx"]);
    expect(written(plan, "chapters/plain/chapter.tex")).toMatch(/^\\chapter\{Plain paper\}\n\n\\section\{One\}/u);
  });

  function plain(preamble: string, body: string, thesisPreamble = "", extra: Record<string, string> = {}) {
    return planChapterImport({
      thesis: {
        main: "main.tex",
        files: files({ "main.tex": `\\documentclass{report}\n${thesisPreamble}\\begin{document}\n\\end{document}\n` }),
        paths: ["main.tex"],
      },
      paper: {
        name: "Plain paper",
        main: "main.tex",
        files: files({ "main.tex": `\\documentclass{article}\n${preamble}\\begin{document}\n${body}\n\\end{document}\n`, ...extra }),
        assets: [],
      },
      slug: "plain",
    });
  }

  it("lists a package the paper loads in every branch and hides one loaded in a single branch", () => {
    const plan = plain(
      String.raw`\ifpdf\usepackage[pdftex]{hyperref}\else\usepackage{hyperref}\fi
\IfFileExists{xurl.sty}{\usepackage{xurl}}{\usepackage{xurl}}
\iftoggle{draft}{\usepackage{lineno}}{}
\IfFileExists{bookmark.sty}{\usepackage{bookmark}}{\usepackage{footnote}}
\ifx\a\b\usepackage{one}\fi
`,
      String.raw`\section{One}\href{a}{b}`,
    );
    expect(plan.packages.map((entry) => entry.name)).toEqual(["hyperref", "xurl"]);
  });

  it("carries @ counters, page styles and csname lookups the chapter reaches", () => {
    const plan = plain(
      String.raw`\makeatletter
\newcounter{my@step}
\newcommand{\step}{\stepcounter{my@step}Step \arabic{my@step}}
\def\ps@firstpage{\let\@oddhead\@empty}
\def\th@note{\normalfont}
\newcommand{\my@hidden}{hidden}
\newcommand{\my@unused}{unused}
\makeatother
`,
      String.raw`\section{One}\thispagestyle{firstpage}\theoremstyle{note}\step\csname my@hidden\endcsname`,
    );
    expect(written(plan, "chapters/plain/macros.tex")).toBe(String.raw`\newcounter{my@step}
\newcommand{\step}{\stepcounter{my@step}Step \arabic{my@step}}
\makeatletter
\def\ps@firstpage{\let\@oddhead\@empty}
\def\th@note{\normalfont}
\newcommand{\my@hidden}{hidden}
\makeatother
`);
  });

  it("keeps a register's value set in another preamble file, and boxes filled with sbox", () => {
    const plan = plain(
      String.raw`\input{defs}
\setlength{\figw}{0.45\linewidth}
\sbox{\logo}{\textbf{L}}
\savebox{\mark}[1cm][c]{M}
`,
      String.raw`\section{One}\includegraphics[width=\figw]{a}\usebox{\logo}\usebox{\mark}`,
      "",
      { "defs.tex": String.raw`\newlength{\figw}
\newsavebox{\logo}
\newbox\mark
` },
    );
    expect(written(plan, "chapters/plain/macros.tex")).toBe(String.raw`\newlength{\figw}
\newsavebox{\logo}
\newbox\mark
\setlength{\figw}{0.45\linewidth}
\sbox{\logo}{\textbf{L}}
\savebox{\mark}[1cm][c]{M}
`);
  });

  it("writes each register value where it stood, after what it reads", () => {
    const plan = plain(
      String.raw`\input{defs}
\newcommand{\colfrac}{0.45}
\setlength{\figw}{\colfrac\linewidth}
\newlength{\colw}
\setlength{\colw}{0.48\linewidth}
\setlength{\gap}{0.9\colw}
`,
      String.raw`\section{One}\rule{\figw}{1pt}\rule{\gap}{1pt}`,
      "",
      { "defs.tex": String.raw`\newlength{\figw}
\newlength{\gap}
` },
    );
    expect(written(plan, "chapters/plain/macros.tex")).toBe(String.raw`\newlength{\figw}
\newlength{\gap}
\newcommand{\colfrac}{0.45}
\setlength{\figw}{\colfrac\linewidth}
\newlength{\colw}
\setlength{\colw}{0.48\linewidth}
\setlength{\gap}{0.9\colw}
`);
  });

  it("lists a package the paper makes sure of, without branch-only options, and skips switch declarations", () => {
    const plan = plain(
      String.raw`\newif\ifdraft
\let\ifhyper\iffalse
\ifpdf\usepackage{lineno}\newif\ifanon\else\fi
\usepackage{xcolor}
\@ifpackageloaded{tcolorbox}{}{\usepackage[skins,breakable]{tcolorbox}}
\@ifpackageloaded{caption}{}{\usepackage{subcaption}}
\ifpdf\usepackage[pdftex]{hyperref}\else\usepackage{hyperref}\fi
`,
      String.raw`\section{One}\href{a}{b}`,
    );
    expect(plan.packages).toEqual([
      { name: "xcolor", line: String.raw`\usepackage{xcolor}` },
      { name: "tcolorbox", line: String.raw`\usepackage[skins,breakable]{tcolorbox}` },
      { name: "hyperref", line: String.raw`\usepackage{hyperref}` },
    ]);
  });


  it("keeps a lone top heading as a section when a wrapper or contents line sits above it", () => {
    const wrapped = plain(
      String.raw`\newcommand{\mysec}[1]{\section{#1}}
`,
      String.raw`\section{Intro} text \subsection{Detail} \mysec{Method}`,
    );
    expect(written(wrapped, "chapters/plain/chapter.tex")).toMatch(/^\\chapter\{Plain paper\}\n\n\\section\{Intro\}/u);
    for (const level of ["part", "section"]) {
      const listed = plain("", String.raw`\section{Intro} \subsection{Detail} \addcontentsline{toc}{${level}}{Appendix}`);
      expect(written(listed, "chapters/plain/chapter.tex")).toContain(String.raw`\addcontentsline{toc}{${level}}{Appendix}`);
      expect(listed.title).toBe("Plain paper");
    }
  });

  it("wraps a macro that only uses a double-@ name", () => {
    const plan = plain(String.raw`\makeatletter
\newcommand{\para}{\@@par}
\makeatother
`, String.raw`\section{One}\para`);
    expect(written(plan, "chapters/plain/macros.tex")).toBe(String.raw`\makeatletter
\newcommand{\para}{\@@par}
\makeatother
`);
  });

  it("writes values from an input file after the allocations that run before it", () => {
    const flat = plain(
      String.raw`\newlength{\figw}
\newif\ifanon
\input{settings}
`,
      String.raw`\section{One}\rule{\figw}{1pt}\ifanon x\fi`,
      "",
      { "settings.tex": String.raw`\setlength{\figw}{2cm}
\anontrue
` },
    );
    expect(written(flat, "chapters/plain/macros.tex")).toBe(String.raw`\newlength{\figw}
\newif\ifanon
\setlength{\figw}{2cm}
\anontrue
`);
    const nested = plain(
      String.raw`\input{a}
`,
      String.raw`\section{One}\rule{\figw}{1pt}`,
      "",
      { "a.tex": String.raw`\input{b}
\setlength{\figw}{2cm}
`, "b.tex": String.raw`\newlength{\figw}
` },
    );
    expect(written(nested, "chapters/plain/macros.tex")).toBe(String.raw`\newlength{\figw}
\setlength{\figw}{2cm}
`);
  });

  it("lists packages loaded through IfPackageLoadedTF and IfPackageLoadedF", () => {
    const plan = plain(
      String.raw`\IfPackageLoadedTF{aaa}{}{\usepackage{aaa}}
\IfPackageLoadedF{bbb}{\usepackage[x]{bbb}}
\IfPackageLoadedT{ddd}{\usepackage{ddd}}
`,
      String.raw`\section{One}`,
    );
    expect(plan.packages.map((entry) => entry.line)).toEqual([String.raw`\usepackage{aaa}`, String.raw`\usepackage[x]{bbb}`]);
  });

  it("renames a register or switch the paper sets whenever the thesis allocates it, and never reuses one", () => {
    const preamble = String.raw`\newlength{\figw}
\setlength{\figw}{2cm}
\newif\ifanon
\anontrue
`;
    const body = String.raw`\section{One}\rule{\figw}{1pt}\ifanon hidden\fi`;
    const thesisPreamble = String.raw`\newlength{\figw}
\setlength{\figw}{2cm}
\newif\ifanon
`;
    const first = plain(preamble, body, thesisPreamble);
    expect(first.clashes.map((clash) => [clash.name, clash.renamed])).toEqual([
      [String.raw`\figw`, String.raw`\figwPlain`],
      [String.raw`\ifanon`, String.raw`\ifanonPlain`],
    ]);
    expect(written(first, "chapters/plain/macros.tex")).toBe(String.raw`\newlength{\figwPlain}
\setlength{\figwPlain}{2cm}
\newif\ifanonPlain
\anonPlaintrue
`);
    expect(written(first, "chapters/plain/chapter.tex")).toContain(String.raw`\rule{\figwPlain}{1pt}\ifanonPlain hidden\fi`);
    const thesisMain = `\\documentclass{report}\n${thesisPreamble}\\begin{document}\n\\end{document}\n`;
    const again = planChapterImport({
      thesis: {
        main: "main.tex",
        files: [
          { path: "main.tex", content: applyTextEdits(thesisMain, first.mainEdits) },
          ...first.files.filter((file) => file.path.endsWith("macros.tex")),
        ],
        paths: ["main.tex", ...first.files.map((file) => file.path)],
      },
      paper: {
        name: "Plain paper",
        main: "main.tex",
        files: files({ "main.tex": `\\documentclass{article}\n${preamble}\\begin{document}\n${body}\n\\end{document}\n` }),
        assets: [],
      },
      slug: "plain2",
    });
    expect(again.clashes.map((clash) => clash.renamed)).toEqual([String.raw`\figwPlainB`, String.raw`\ifanonPlainB`]);
  });

  it("shares a switch the paper never sets and renames one it sets", () => {
    const shared = planChapterImport({
      thesis: {
        main: "main.tex",
        files: files({
          "main.tex": String.raw`\documentclass{mythesis}
\begin{document}
\end{document}
`,
          "mythesis.cls": String.raw`\LoadClass{report}
\newif\ifanon
\anontrue
`,
        }),
        paths: ["main.tex", "mythesis.cls"],
      },
      paper: {
        name: "Plain paper",
        main: "main.tex",
        files: files({ "main.tex": String.raw`\documentclass{article}
\newif\ifanon
\begin{document}
\section{One}\ifanon x\fi
\end{document}
` }),
        assets: [],
      },
      slug: "plain",
    });
    expect(shared.clashes).toEqual([]);
    expect(written(shared, "chapters/plain/macros.tex")).toBeUndefined();
    const flipped = plain(String.raw`\newif\ifanon
\anontrue
`, String.raw`\section{One}\ifanon x\fi`, String.raw`\newif\ifanon
\anonfalse
`);
    expect(flipped.clashes.map((clash) => clash.renamed)).toEqual([String.raw`\ifanonPlain`]);
  });

  it("renames a command that reads a renamed register, in whichever order they come", () => {
    const plan = plain(
      String.raw`\newcommand{\gapline}{\rule{\gap}{1pt}}
\newlength{\colw}
\setlength{\colw}{0.48\linewidth}
\newlength{\gap}
\setlength{\gap}{0.9\colw}
`,
      String.raw`\section{One}\gapline`,
      String.raw`\newcommand{\gapline}{\rule{\gap}{1pt}}
\newlength{\colw}
\setlength{\colw}{3cm}
\newlength{\gap}
\setlength{\gap}{0.9\colw}
`,
    );
    expect(plan.clashes.map((clash) => clash.renamed)).toEqual([
      String.raw`\gaplinePlain`,
      String.raw`\colwPlain`,
      String.raw`\gapPlain`,
    ]);
    expect(written(plan, "chapters/plain/macros.tex")).toBe(String.raw`\newcommand{\gaplinePlain}{\rule{\gapPlain}{1pt}}
\newlength{\colwPlain}
\setlength{\colwPlain}{0.48\linewidth}
\newlength{\gapPlain}
\setlength{\gapPlain}{0.9\colwPlain}
`);
    expect(written(plan, "chapters/plain/chapter.tex")).toContain(String.raw`\gaplinePlain`);
  });

  it("renames a counter the paper sets, in every command that names it", () => {
    const plan = plain(
      String.raw`\newcounter{step}
\setcounter{step}{4}
\newcounter{none}
`,
      String.raw`\section{One}\stepcounter{step}\thestep{} \arabic{step} \value{step}\stepcounter{none}`,
      String.raw`\newcounter{step}
\newcounter{none}
`,
    );
    expect(plan.clashes.map((clash) => clash.renamed)).toEqual(["stepPlain"]);
    expect(written(plan, "chapters/plain/macros.tex")).toBe(String.raw`\newcounter{stepPlain}
\setcounter{stepPlain}{4}
`);
    expect(written(plan, "chapters/plain/chapter.tex")).toContain(
      String.raw`\stepcounter{stepPlain}\thestepPlain{} \arabic{stepPlain} \value{stepPlain}\stepcounter{none}`,
    );
  });

  it("orders an input by its first run when a later input loads it again", () => {
    const plan = plain(
      String.raw`\input{x}
\input{a}
`,
      String.raw`\section{One}\ifdraft D\fi`,
      "",
      { "x.tex": String.raw`\input{a}
\drafttrue
`, "a.tex": String.raw`\newif\ifdraft
` },
    );
    expect(written(plan, "chapters/plain/macros.tex")).toBe(String.raw`\newif\ifdraft
\drafttrue
`);
  });
});
