import { foldable } from "@codemirror/language";
import { EditorState, type Extension } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { latexFolding } from "./latex-folding";
import { visualModeActive } from "./visual/facets";

function folds(doc: string): Record<number, string> {
  const found: Record<number, string> = {};
  for (let number = 1; number <= doc.split("\n").length; number += 1) {
    const text = foldAt(doc, number);
    if (text !== null) found[number] = text;
  }
  return found;
}

function foldAt(doc: string, lineNumber: number, extensions: Extension = []): string | null {
  const state = EditorState.create({ doc, extensions: [latexFolding(), extensions] });
  const line = state.doc.line(lineNumber);
  const range = foldable(state, line.from, line.to);
  return range ? state.sliceDoc(range.from, range.to) : null;
}

describe("LaTeX source folding", () => {
  it("folds an environment to its matching end across nested environments of the same name", () => {
    const doc = "\\begin{itemize}\n\\begin{itemize}\nx\n\\end{itemize}\n\\end{itemize}\nafter";
    expect(foldAt(doc, 1)).toBe("\n\\begin{itemize}\nx\n\\end{itemize}\n\\end{itemize}");
    expect(foldAt(doc, 2)).toBe("\nx\n\\end{itemize}");
  });

  it("does not fold single-line or unclosed environments", () => {
    expect(foldAt("\\begin{center}x\\end{center}\nmore\n\\begin{center}\ny\n\\end{center}", 1)).toBeNull();
    expect(foldAt("\\begin{center}\nnever closed", 1)).toBeNull();
  });

  it("does not fold an environment that ends on its own line, even inside one of the same name", () => {
    const doc = "\\begin{tabular}{ll}\n\\begin{tabular}{l}a\\end{tabular} & b\n\\end{tabular}";
    expect(foldAt(doc, 1)).toBe("\n\\begin{tabular}{l}a\\end{tabular} & b\n\\end{tabular}");
    expect(foldAt(doc, 2)).toBeNull();
    expect(foldAt("\\begin{a}x\\end{a} \\begin{b}\ny\n\\end{b}", 1)).toBe("\ny\n\\end{b}");
  });

  it.each([
    ["environment", "\\begin{proof}\nx\n\\end{proof}", "\nafter\nmore\nand more"],
    ["section", "\\section{A}\nx", "\n\\section{B}\ny"],
  ])("finds nothing to fold after a closed %s", (_, block, rest) => {
    const state = EditorState.create({ doc: block + rest, extensions: [latexFolding()] });
    expect(foldable(state, 0, block.length)).toBeNull();
  });

  it("folds a section until the next section of the same or a higher level", () => {
    const doc = "\\section{One}\ntext\n\\subsection{Inner}\nmore\n\\section*{Two}\nlast";
    expect(foldAt(doc, 1)).toBe("\ntext\n\\subsection{Inner}\nmore");
    expect(foldAt(doc, 3)).toBe("\nmore");
    expect(foldAt(doc, 5)).toBe("\nlast");
  });

  it("folds sections that have a short title", () => {
    const doc = "\\section[One]{First}\ntext\n\\subsection [In]\n{Inner}\nmore\n\\section*[Two]{Second}\nlast";
    expect(foldAt(doc, 1)).toBe("\ntext\n\\subsection [In]\n{Inner}\nmore");
    expect(foldAt(doc, 3)).toBe("\n{Inner}\nmore");
    expect(foldAt(doc, 6)).toBe("\nlast");
  });

  it("does not fold a section with nothing after it or plain lines", () => {
    expect(foldAt("\\section{Only}", 1)).toBeNull();
    expect(foldAt("\\section{A}\n\\section{B}", 1)).toBeNull();
    expect(foldAt("plain text\nmore", 1)).toBeNull();
  });
});

describe("LaTeX brace group folding", () => {
  it("folds nested groups, each from its own line", () => {
    const doc = [
      "\\newcommand{\\important}[1]{%",
      "  \\textbf{%",
      "    \\textcolor{red}{#1}%",
      "  }%",
      "}",
    ].join("\n");
    expect(folds(doc)).toEqual({
      1: "%\n  \\textbf{%\n    \\textcolor{red}{#1}%\n  }%\n",
      2: "%\n    \\textcolor{red}{#1}%\n  ",
    });
  });

  it("starts after the opening brace when the line ends there, and at the line end otherwise", () => {
    expect(foldAt("\\hypersetup{\n  colorlinks=true,\n}", 1)).toBe("\n  colorlinks=true,\n");
    expect(foldAt("\\hypersetup{colorlinks=true,\n  linkcolor=blue}", 1)).toBe("\n  linkcolor=blue");
    expect(foldAt("\\author{Anna Smith\\\\\n  Oleafly \\and\n  David Brown}", 1)).toBe("\n  Oleafly \\and\n  David Brown");
    expect(foldAt("\\title{\\textbf{A long\n  title}}", 1)).toBe("\n  title}");
  });

  it("folds each part of a definition with several long arguments", () => {
    const doc = "\\newenvironment{note}{%\n  \\bfseries\n}{%\n  \\par\n}";
    expect(folds(doc)).toEqual({ 1: "%\n  \\bfseries\n", 3: "%\n  \\par\n" });
  });

  it("folds long options, but not brackets in text or maths", () => {
    expect(foldAt("\\usepackage[\n  style=apa,\n]{biblatex}", 1)).toBe("\n  style=apa,\n");
    expect(foldAt("\\documentclass[a4paper,\n  12pt]{article}", 1)).toBe("\n  12pt");
    expect(foldAt("\\foo{a}[\n  x\n]", 1)).toBe("\n  x\n");
    expect(foldAt("the range [0,\n 1] is closed", 1)).toBeNull();
    expect(foldAt("$[0,\n 1)$ and ]", 1)).toBeNull();
    expect(foldAt("\\item[a long\n label] text", 1)).toBeNull();
    expect(foldAt("\\left[\n x\n\\right]", 1)).toBeNull();
    expect(foldAt("\\usepackage[\n\nstyle=apa]{biblatex}", 1)).toBeNull();
  });

  it("ignores escaped braces, comments, verbatim text and percent signs in links", () => {
    expect(foldAt("a set \\{1,\n2\\}", 1)).toBeNull();
    expect(foldAt("text % {\nmore }", 1)).toBeNull();
    expect(foldAt("\\foo{% }\n  a \\} b\n  % }\n}", 1)).toBe("% }\n  a \\} b\n  % }\n");
    expect(foldAt("\\verb|{| text\nmore }", 1)).toBeNull();
    expect(foldAt("\\begin{verbatim}\n{\n}\n\\end{verbatim}", 2)).toBeNull();
    expect(foldAt("\\foo{\n\\begin{verbatim}\n}\n\\end{verbatim}\n}", 1)).toBe("\n\\begin{verbatim}\n}\n\\end{verbatim}\n");
    expect(foldAt("\\url{https://oleafly.edu/a%20b}\nmore }", 1)).toBeNull();
    expect(foldAt("\\href[pdf]{https://oleafly.edu/a%20b}{a\n long link}", 1)).toBe("\n long link");
  });

  it("offers nothing for groups that close on their line or never close", () => {
    expect(foldAt("\\textbf{one} and \\emph{two}\nmore", 1)).toBeNull();
    expect(foldAt("} closes an older group\nmore", 1)).toBeNull();
    expect(foldAt("\\textbf{never closed\nmore", 1)).toBeNull();
    expect(foldAt("\\textbf{open\n\\begin{document}\nlater }", 1)).toBeNull();
    expect(foldAt(`\\textbf{open\n${"filler text\n".repeat(20_000)}}`, 1)).toBeNull();
  });

  it("folds the outermost group that does close", () => {
    expect(foldAt("\\outer{\\inner{a\n b}\nmore", 1)).toBe("\n b");
  });

  it("finds a closing brace far below", () => {
    const body = "  \\command{x} filler\n".repeat(2_000);
    expect(foldAt(`\\newcommand{\\x}{%\n${body}}`, 1)).toBe(`%\n${body}`);
  });

  it("falls back to a group when an environment on the line does not close", () => {
    expect(foldAt("\\newcommand{\\be}{%\n  \\begin{equation}}", 1)).toBe("%\n  \\begin{equation}");
    expect(foldAt("\\newcommand{\\be}{\\begin{equation}\n}", 1)).toBe("\n");
  });

  it("leaves groups alone in Visual mode, where braces are not drawn", () => {
    expect(foldAt("\\hypersetup{\n  colorlinks=true,\n}", 1, visualModeActive.of(true))).toBeNull();
    expect(foldAt("\\begin{center}\nx\n\\end{center}", 1, visualModeActive.of(true))).toBe("\nx\n\\end{center}");
  });
});

describe("folding BibTeX entries in a LaTeX file", () => {
  const entry = "@article{sample2024,\n  title = {{Deep} Learning},\n  url = {https://oleafly.edu/a%20b},\n}";

  it("folds entries in a filecontents environment, next to the environment itself", () => {
    const doc = `\\begin{filecontents}[overwrite]{refs.bib}\n${entry}\n\n@custom{b,\n  year = 1\n}\n\\end{filecontents}`;
    expect(folds(doc)).toEqual({
      1: doc.slice(doc.indexOf("\n")),
      2: "\n  title = {{Deep} Learning},\n  url = {https://oleafly.edu/a%20b},\n",
      7: "\n  year = 1\n",
    });
  });

  it("does not run an entry past the end of the file it is written to", () => {
    const doc = "\\begin{filecontents*}{\\jobname.bib}\n@article{a,\n  year = 1\n\\end{filecontents*}\n}";
    expect(foldAt(doc, 2)).toBeNull();
    expect(foldAt("\\begin{filecontents}{a.bib}\n@misc{a,\n  year = 1\n}\\end{filecontents}", 2)).toBe("\n  year = 1\n");
  });

  it("folds entries pasted into the text, when their type is a known one", () => {
    expect(foldAt(`Text\n${entry}\nMore`, 2)).toBe("\n  title = {{Deep} Learning},\n  url = {https://oleafly.edu/a%20b},\n");
    expect(foldAt("@article{a,\n  year = 1\n\\section{Next}\n}", 1)).toBeNull();
    expect(foldAt("@custom{a,\n  x\n}", 1)).toBe("\n  x\n");
  });

  it("does not offer folds for single values of an entry", () => {
    const doc = "\\begin{filecontents}{a.bib}\n@misc{a,\n  note = {one\n    two}\n}\n\\end{filecontents}";
    expect(Object.keys(folds(doc))).toEqual(["1", "2"]);
  });

  it("ignores commented document edges, verbatim BibTeX, and sections inside filecontents", () => {
    expect(
      foldAt("\\newcommand{\\setup}{\n  % before \\begin{document}\n  \\hypersetup{colorlinks=true}\n}", 1),
    ).toBe("\n  % before \\begin{document}\n  \\hypersetup{colorlinks=true}\n");
    expect(foldAt("\\begin{verbatim}\n@article{a,\n  year = 1\n}\n\\end{verbatim}", 2)).toBeNull();
    const doc = "\\begin{filecontents}{refs.bib}\n@article{a,\n  note = {\n  \\section{Not a section}\n  }\n}\n\\end{filecontents}\n\\section{Real}\nBody";
    expect(foldAt(doc, 4)).toBeNull();
    expect(foldAt("\\begin{filecontents}{a.bib}\\end{filecontents}\n\\newcommand{\\foo}{\n  bar\n}", 2)).toBe("\n  bar\n");
  });
});

describe("LaTeX folding over a long chapter", () => {
  const LEVELS: Record<string, number> = { chapter: 1, section: 2, subsection: 3 };
  const HEADING = /^\s*\\(chapter|section|subsection)\*?\s*\{/;

  function referenceFold(state: EditorState, lineNumber: number): string | null {
    const line = state.doc.line(lineNumber);
    const begin = /\\begin\{([^}]*)\}/.exec(line.text);
    if (begin) {
      const rest = state.doc.sliceString(line.to, Math.min(state.doc.length, line.to + 200_000));
      const name = begin[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`\\\\(begin|end)\\{${name}\\}`, "g");
      let depth = 1;
      for (let match = re.exec(rest); match; match = re.exec(rest)) {
        depth += match[1] === "begin" ? 1 : -1;
        if (depth === 0) {
          const end = state.doc.lineAt(line.to + match.index);
          return state.sliceDoc(line.to, end.to);
        }
      }
      return null;
    }
    const heading = HEADING.exec(line.text);
    if (!heading) return null;
    let to = state.doc.length;
    for (let number = lineNumber + 1; number <= state.doc.lines; number++) {
      const next = HEADING.exec(state.doc.line(number).text);
      if (next && LEVELS[next[1]] <= LEVELS[heading[1]]) {
        to = state.doc.line(number - 1).to;
        break;
      }
    }
    return state.doc.lineAt(to).number > lineNumber ? state.sliceDoc(line.to, to) : null;
  }

  it("finds the same ranges as a whole-window scan", () => {
    const lines: string[] = ["\\chapter{Probability}"];
    for (let section = 0; section < 6; section++) {
      lines.push(`\\section{Part ${section}}`, "Some prose here.");
      lines.push("\\begin{example}", "\\begin{example}", "inner", "\\end{example}", "\\end{example}");
      lines.push("\\subsection{Detail}", "\\begin{itemize}", "\\item one", "\\end{itemize}");
      lines.push("\\begin{center}x\\end{center}", "\\begin{figure}", "never closed in this part");
    }
    lines.push("\\begin{verbatim}");
    for (let filler = 0; filler < 4_000; filler++) lines.push("x".repeat(60));
    lines.push("\\end{verbatim}", "\\section{Last}", "end");
    const doc = lines.join("\n");
    const folding = EditorState.create({ doc, extensions: [latexFolding()] });
    const reference = EditorState.create({ doc });
    const filler = "x".repeat(60);
    const firstFiller = lines.indexOf(filler) + 1;
    const lastFiller = lines.lastIndexOf(filler) + 1;

    for (let number = 1; number <= lines.length; number++) {
      const isFiller = lines[number - 1] === filler;
      if (isFiller && number % 250 !== 0 && number !== firstFiller && number !== lastFiller) continue;
      const line = folding.doc.line(number);
      const range = foldable(folding, line.from, line.to);
      const found = range ? folding.sliceDoc(range.from, range.to) : null;
      expect(found, `line ${number}`).toBe(referenceFold(reference, number));
    }
  });
});
