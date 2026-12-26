// @vitest-environment jsdom
import { EditorState, type TransactionSpec } from "@codemirror/state";
import { beforeAll, describe, expect, it } from "vitest";
import { markdownLanguage } from "./markdown";
import { type SectionAction, type SectionLanguage, sectionChange } from "./section-moves";
import { loadTypstParser, typstLanguage } from "./typst";

beforeAll(async () => {
  await loadTypstParser();
});

const EXTENSIONS = { latex: () => [], typst: () => typstLanguage(), markdown: () => markdownLanguage() };

function run(text: string, action: SectionAction, language: SectionLanguage = "latex", chapters = false): string {
  const at = text.indexOf("|");
  const state = EditorState.create({
    doc: text.slice(0, at) + text.slice(at + 1),
    selection: { anchor: at },
    extensions: EXTENSIONS[language](),
  });
  const change = sectionChange(state, { language, chapters }, action);
  if (typeof change === "string") return change;
  const next = state.update(change as TransactionSpec).state;
  const { head } = next.selection.main;
  const doc = next.doc.toString();
  return `${doc.slice(0, head)}|${doc.slice(head)}`;
}

const PAPER = [
  "\\begin{document}",
  "\\section{One}",
  "First.",
  "",
  "% ---- the second part ----",
  "\\section{Two}",
  "Sec|ond.",
  "\\subsection{Inner}",
  "Deep.",
  "",
  "\\section*{Three}",
  "Third.",
  "\\bibliography{refs}",
  "\\end{document}",
].join("\n");

describe("moving sections", () => {
  it("moves a section with its subsections and the comment above it", () => {
    expect(run(PAPER, "up")).toBe(
      [
        "\\begin{document}",
        "% ---- the second part ----",
        "\\section{Two}",
        "Sec|ond.",
        "\\subsection{Inner}",
        "Deep.",
        "",
        "\\section{One}",
        "First.",
        "",
        "\\section*{Three}",
        "Third.",
        "\\bibliography{refs}",
        "\\end{document}",
      ].join("\n"),
    );
  });

  it("never carries the bibliography or the end of the document along", () => {
    const down = run(PAPER, "down");
    expect(down).toContain("\\section*{Three}\nThird.\n\n% ---- the second part ----\n\\section{Two}");
    expect(down.replaceAll("|", "").endsWith("Deep.\n\\bibliography{refs}\n\\end{document}")).toBe(true);
  });

  it("stops at the first and last section, and inside the parent", () => {
    expect(run("\\section{A}|\n\\section{B}\n", "up")).toBe("edge");
    expect(run("\\section{A}\n\\section{B}|\n", "down")).toBe("edge");
    expect(run("\\section{A}\n\\subsection{x}|\n\\section{B}\n\\subsection{y}\n", "down")).toBe("edge");
    expect(run("|text\n\\section{A}\n", "down")).toBe("none");
  });

  it("moves the last section of a file without a final line break", () => {
    expect(run("\\section{A}\na\n\n\\section{B}|\nb", "up")).toBe("\\section{B}|\nb\n\n\\section{A}\na");
  });

  it("ignores headings in comments and verbatim text", () => {
    expect(run("\\section{A}\n% \\section{no}\n\\begin{verbatim}\n\\section{no}\n\\end{verbatim}\n\\section{B}|\n", "up")).toBe(
      "\\section{B}|\n\\section{A}\n% \\section{no}\n\\begin{verbatim}\n\\section{no}\n\\end{verbatim}\n",
    );
  });

  it("works in Typst and Markdown", () => {
    expect(run("= A\na\n\n= B\nb|\n== C\nc\n", "up", "typst")).toBe("= B\nb|\n== C\nc\n\n= A\na\n");
    expect(run("# A\na\n\n# B\nb|\n", "up", "markdown")).toBe("# B\nb|\n\n# A\na\n");
    expect(run("# A\n```\n# not one\n```\n# B|\n", "up", "markdown")).toBe("# B|\n# A\n```\n# not one\n```\n");
  });
});

describe("promoting and demoting", () => {
  it("changes a section and everything under it", () => {
    expect(run("\\section[s]{A}|\n\\subsection*{B}\n\\section{C}\n", "demote")).toBe(
      "\\subsection[s]{A}|\n\\subsubsection*{B}\n\\section{C}\n",
    );
    expect(run("\\subsection{A}|\n\\subsubsection{B}\n", "promote")).toBe("\\section{A}|\n\\subsection{B}\n");
    expect(run("== A|\n=== B\n= C\n", "promote", "typst")).toBe("= A|\n== B\n= C\n");
    expect(run("# A|\n## B\n", "demote", "markdown")).toBe("## A|\n### B\n");
  });

  it("knows the highest and deepest level", () => {
    expect(run("\\section{A}|\n", "promote")).toBe("highest");
    expect(run("\\section{A}|\n", "promote", "latex", true)).toBe("\\chapter{A}|\n");
    expect(run("\\paragraph{A}|\n\\subparagraph{B}\n", "demote")).toBe("deepest");
    expect(run("= A|\n", "promote", "typst")).toBe("highest");
    expect(run("\\part{P}|\n\\section{A}\n", "demote")).toBe("\\section{P}|\n\\subsection{A}\n");
  });
});
