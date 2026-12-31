import { EditorState, type ChangeSpec } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { embeddedBibtexIn } from "./embedded-bibtex";
import {
  inLatexIgnoredRegion,
  latexIgnoredRanges,
  latexIgnoredRangesField,
  latexIgnoredRangesIn,
  latexInlineVerbatimSpan,
  latexMaskedSlice,
  maskClosedLatexRegions,
  maskLatexIgnoredRegions,
  mathContextAt,
} from "./latex-lexical";

const stateWith = (doc: string): EditorState =>
  EditorState.create({ doc, extensions: [latexIgnoredRangesField] });

const apply = (state: EditorState, changes: ChangeSpec): EditorState =>
  state.update({ changes }).state;

function expectMatchesFullScan(state: EditorState): void {
  const scanned = EditorState.create({ doc: state.doc });
  expect(latexIgnoredRangesIn(state)).toEqual(latexIgnoredRangesIn(scanned));
  expect(embeddedBibtexIn(state)).toEqual(embeddedBibtexIn(scanned));
}

const SAMPLE = [
  "\\documentclass{article}",
  "% preamble note",
  "\\begin{document}",
  "First paragraph. % first note",
  "Second uses \\verb|raw code| inline. % second note",
  "\\begin{verbatim}",
  "raw % not a comment",
  "\\end{verbatim}",
  "Third paragraph. % third note",
  "Fourth paragraph. % fourth note",
  "\\end{document}",
].join("\n");

const BIBLIOGRAPHY = [
  String.raw`\begin{filecontents}[overwrite]{refs.bib} % the entries`,
  "@article{a,",
  "  title = {100% sure},",
  "  url = {https://oleafly.edu/a%20b},",
  "}",
  String.raw`\end{filecontents}`,
].join("\n");

describe("latexIgnoredRangesField incremental rescans", () => {
  it("rewrites only the edited comment and shifts the ranges below it", () => {
    const state = stateWith(SAMPLE);
    const before = latexIgnoredRangesIn(state);
    const at = SAMPLE.indexOf("% first note") + "% first".length;

    const next = apply(state, { from: at, insert: " drafted" });
    const after = latexIgnoredRangesIn(next);

    expect(after).toHaveLength(before.length);
    expect(after[0]).toBe(before[0]);
    expect(after[1].from).toBe(before[1].from);
    expect(after[1].to).toBe(before[1].to + " drafted".length);
    for (let index = 2; index < before.length; index += 1) {
      expect(after[index]).toEqual({
        ...before[index],
        from: before[index].from + " drafted".length,
        to: before[index].to + " drafted".length,
      });
    }
    expectMatchesFullScan(next);
  });

  it("extends the ignored range to the closing end when an opener is typed near the top", () => {
    const doc = [
      "Intro line. % intro note",
      "",
      "Body with % body note",
      "\\end{verbatim}",
      "Tail line. % tail note",
    ].join("\n");
    const state = stateWith(doc);
    expect(latexIgnoredRangesIn(state).map((range) => range.kind)).toEqual([
      "comment",
      "comment",
      "comment",
    ]);

    const openerAt = doc.indexOf("\n") + 1;
    const next = apply(state, {
      from: openerAt,
      insert: "\\begin{verbatim}",
    });
    const after = latexIgnoredRangesIn(next);

    expect(after).toHaveLength(3);
    expect(after[0]).toEqual(latexIgnoredRangesIn(state)[0]);
    expect(after[1]).toEqual({
      from: openerAt,
      to:
        next.doc.toString().indexOf("\\end{verbatim}") +
        "\\end{verbatim}".length,
      kind: "verbatim-environment",
      complete: true,
      openingLength: "\\begin{verbatim}".length,
    });
    expect(after[2].kind).toBe("comment");
    expectMatchesFullScan(next);
  });

  it("reads the name in \\begin{verbatim} as LaTeX and only the body as verbatim", () => {
    const doc = "\\begin{verbatim}\n\\x\n\\end{verbatim}";
    const state = stateWith(doc);
    expect(inLatexIgnoredRegion(state, "\\begin{verb".length)).toBe(false);
    expect(inLatexIgnoredRegion(state, "\\begin{verbatim".length)).toBe(false);
    expect(inLatexIgnoredRegion(state, doc.indexOf("\\x") + 2)).toBe(true);
    expect(inLatexIgnoredRegion(stateWith("\\begin{lstlisting"), "\\begin{lstlisting".length)).toBe(false);
  });

  it("restores the ranges below when the environment is closed again", () => {
    const doc = [
      "Intro line. % intro note",
      "\\begin{verbatim}",
      "Body with % body note",
      "Tail line. % tail note",
    ].join("\n");
    const state = stateWith(doc);
    const opened = latexIgnoredRangesIn(state);
    expect(opened).toHaveLength(2);
    expect(opened[1].complete).toBe(false);
    expect(opened[1].to).toBe(doc.length);

    const closerAt = doc.indexOf("Body with");
    const next = apply(state, {
      from: closerAt,
      insert: "\\end{verbatim}\n",
    });
    const after = latexIgnoredRangesIn(next);

    expect(after.map((range) => range.kind)).toEqual([
      "comment",
      "verbatim-environment",
      "comment",
      "comment",
    ]);
    expect(after[1].complete).toBe(true);
    expectMatchesFullScan(next);
  });

  it("keeps every earlier range untouched for an edit at the end of the document", () => {
    const state = stateWith(SAMPLE);
    const before = latexIgnoredRangesIn(state);

    const next = apply(state, {
      from: SAMPLE.length,
      insert: "\n% trailing note",
    });
    const after = latexIgnoredRangesIn(next);

    expect(after).toHaveLength(before.length + 1);
    for (let index = 0; index < before.length; index += 1) {
      expect(after[index]).toBe(before[index]);
    }
    expect(after[after.length - 1].kind).toBe("comment");
    expectMatchesFullScan(next);
  });

  it("maps the ranges below a converged point through insertions and deletions above them", () => {
    const state = stateWith(SAMPLE);
    const before = latexIgnoredRangesIn(state);
    const headLineEnd = SAMPLE.indexOf("\n");

    const inserted = apply(state, {
      from: headLineEnd,
      insert: "\n\\usepackage{amsmath}\n\\usepackage{graphicx}",
    });
    const grown = "\n\\usepackage{amsmath}\n\\usepackage{graphicx}".length;
    const afterInsert = latexIgnoredRangesIn(inserted);
    expect(afterInsert).toHaveLength(before.length);
    for (let index = 0; index < before.length; index += 1) {
      expect(afterInsert[index]).toEqual({
        ...before[index],
        from: before[index].from + grown,
        to: before[index].to + grown,
      });
    }
    expectMatchesFullScan(inserted);

    const shrunk = apply(inserted, { from: headLineEnd, to: headLineEnd + grown });
    expect(latexIgnoredRangesIn(shrunk)).toEqual(before);
    expectMatchesFullScan(shrunk);
  });

  it("does not resume early when a group opened above the rescan window stays unclosed inside it", () => {
    const filler = Array.from(
      { length: 260 },
      (_, index) => `prose line ${index} carries no group delimiters`,
    ).join("\n");
    const doc = ["start of file", filler, "closing text } here", "% tail note"]
      .join("\n");
    expect(doc.indexOf("}")).toBeGreaterThan(6 * 1024);

    const state = stateWith(doc);
    expect(latexIgnoredRangesIn(state)).toHaveLength(1);

    const next = apply(state, {
      from: "start of file\n".length,
      insert: "\\mintinline{py}{",
    });
    const after = latexIgnoredRangesIn(next);

    expect(after[0].kind).toBe("inline-verbatim");
    expect(after[0].to).toBe(
      next.doc.toString().indexOf("closing text } here") +
        "closing text }".length,
    );
    expectMatchesFullScan(next);
  });

  it("keeps a chunk with an indented header while its code is edited", () => {
    const doc = "Text.\n  <<plot>>=\nx <- 1\n@\nEnd. % note";
    const edited = apply(stateWith(doc), { from: doc.indexOf("1"), insert: "2" });
    expect(latexIgnoredRangesIn(edited).map((range) => range.kind)).toEqual(["code-chunk", "comment"]);
    expectMatchesFullScan(edited);
  });

  it.each([
    ["a letter typed in an entry", "sure", "xsure"],
    ["a comment sign typed in an entry", "@article{a,", "@article{a, % note"],
    ["the opening line taken away", "\\begin{filecontents}[overwrite]{refs.bib} % the entries\n", ""],
    ["the opening line broken", "{refs.bib}", "x{refs.bib}"],
    ["the opening line in a comment", "\\begin{filecontents}", "% \\begin{filecontents}"],
    ["the closing line taken away", "\\end{filecontents}\n", ""],
    ["the closing line moved up", "% the entries", "\\end{filecontents}"],
    ["a line above the block", "Intro. % one", "Intro."],
  ])("agrees with a full rescan around an embedded bibliography: %s", (_, text, replacement) => {
    const doc = ["Intro. % one", BIBLIOGRAPHY, "Text. % two", BIBLIOGRAPHY, "End. % three"].join("\n");
    const from = doc.indexOf(text);
    const edited = apply(stateWith(doc), { from, to: from + text.length, insert: replacement });
    expectMatchesFullScan(edited);
    const restored = apply(edited, { from, to: from + replacement.length, insert: text });
    expect(restored.doc.toString()).toBe(doc);
    expectMatchesFullScan(restored);
  });

  it("agrees with a full rescan across a long sequence of scattered edits", () => {
    const blocks: string[] = [];
    for (let index = 0; index < 220; index += 1) {
      blocks.push(`Paragraph ${index} of prose. % note ${index}`);
      if (index % 5 === 0) {
        blocks.push("\\begin{lstlisting}");
        blocks.push(`sample % ${index} not a comment`);
        blocks.push("\\end{lstlisting}");
      }
      if (index % 7 === 0) {
        blocks.push(
          String.raw`Inline \verb!raw ${index}! and \% escaped.`,
          String.raw`See \href{https://oleafly.edu/a%20${index}}{page % ${index}}.`,
        );
      }
      if (index % 11 === 0) blocks.push(BIBLIOGRAPHY);
    }
    const source = blocks.join("\n");
    expect(source.length).toBeGreaterThan(8 * 1024);
    let state = stateWith(source);

    let seed = 20260911;
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const inserts = [
      "x",
      "%",
      "\\",
      "\n",
      "}",
      "{",
      "\\begin{verbatim}",
      "\\end{verbatim}",
      "\\begin{filecontents}{a.bib}\n",
      "\\end{filecontents}",
      " word ",
    ];

    for (let step = 0; step < 240; step += 1) {
      const at = Math.floor(random() * state.doc.length);
      if (random() < 0.35 && at < state.doc.length) {
        const width = 1 + Math.floor(random() * 12);
        state = apply(state, {
          from: at,
          to: Math.min(state.doc.length, at + width),
        });
      } else {
        state = apply(state, {
          from: at,
          insert: inserts[Math.floor(random() * inserts.length)],
        });
      }
      expectMatchesFullScan(state);
    }
  });
});

describe("a bibliography written from the document", () => {
  const COMMENTED = BIBLIOGRAPHY.replace("}\n\\end", "}\n% @misc{old, note = {\\cite{gone}}}\n\\end");
  const OPEN = "\\begin{filecontents}{refs.bib}\n@misc{a}\n";
  const PAPER = [
    "% \\section{Old}",
    "\\section{New}",
    "\\begin{verbatim}",
    "\\label{shown}",
    "\\end{verbatim}",
    "\\label{new} % \\cite{gone}",
  ].join("\n");

  const ignoredText = (text: string, ranges: readonly { from: number; to: number }[]) =>
    ranges.map(({ from, to }) => text.slice(from, to));

  it("keeps its percent signs in the editor, and the comments around it stay comments", () => {
    const text = `a % one\n${BIBLIOGRAPHY} % two`;
    expect(ignoredText(text, latexIgnoredRangesIn(stateWith(text)))).toEqual(["% one", "% two"]);
  });

  it("keeps its comments out of the paper", () => {
    const text = `a % one\n${COMMENTED} % two`;
    expect(ignoredText(text, latexIgnoredRanges(text))).toEqual([
      "% one",
      "% the entries",
      "% sure},",
      "%20b},",
      "% @misc{old, note = {\\cite{gone}}}",
      "% two",
    ]);
  });

  it("changes nothing below it while its last line is missing", () => {
    expect(maskLatexIgnoredRegions(OPEN + PAPER)).toBe(OPEN + maskLatexIgnoredRegions(PAPER));
    expect(maskClosedLatexRegions(OPEN + PAPER)).toBe(OPEN + maskClosedLatexRegions(PAPER));
    const unfinished = `${PAPER}\n\\begin{verbatim}\n% \\section{Older}\n\\section{Newer}`;
    expect(maskClosedLatexRegions(OPEN + unfinished)).toBe(OPEN + maskClosedLatexRegions(unfinished));
  });

  it("ends where its last line begins, whatever stands before that", () => {
    const text = "\\begin{filecontents}{refs.bib}\n@misc{a, note = {5% \\end{filecontents}\n\\section{New}";
    expect(maskLatexIgnoredRegions(text)).toBe(text.replace("% \\end", "  \\end"));
  });

  it.each([
    ["closed", `${PAPER}\n${COMMENTED}\n${PAPER}`],
    ["still open", `${PAPER}\n${OPEN}${PAPER}`],
  ])("reads the same in a slice as in the whole text when it is %s", (_state, text) => {
    const state = stateWith(text);
    const masked = maskLatexIgnoredRegions(text);
    for (let from = 0; from < text.length; from += 3) {
      for (let to = from; to <= text.length; to += 17) {
        expect(latexMaskedSlice(state, from, to)).toBe(masked.slice(from, to));
      }
    }
  });
});

describe("a star after an inline verbatim command", () => {
  const spans = (text: string) => {
    const span = latexInlineVerbatimSpan(text, 0);
    return span ? text.slice(span.from, span.to) : null;
  };

  it("is the delimiter for \\lstinline", () => {
    expect(spans("\\lstinline*a*b")).toBe("\\lstinline*a*");
  });

  it("is part of \\verb*", () => {
    expect(spans("\\verb*|a|b")).toBe("\\verb*|a|");
  });

  it("is skipped for \\mintinline", () => {
    expect(spans("\\mintinline*{py}|a|b")).toBe("\\mintinline*{py}|a|");
  });
});

describe("a braced \\lstinline body", () => {
  const spans = (doc: string) =>
    latexIgnoredRanges(doc).map((range) => doc.slice(range.from, range.to));

  it("ends at the first closing brace, as listings does", () => {
    expect(spans("\\lstinline{a{b}c} x")).toEqual(["\\lstinline{a{b}"]);
    expect(spans("\\lstinline{C:\\} x")).toEqual(["\\lstinline{C:\\}"]);
    expect(spans("\\lstinline{{} x")).toEqual(["\\lstinline{{}"]);
    expect(spans("\\lstinline[x]{y} z")).toEqual(["\\lstinline[x]{y}"]);
  });

  it("stops at the end of its line and says it is unfinished", () => {
    const doc = "\\lstinline{a\n\\label{x} }";
    expect(latexIgnoredRanges(doc)).toEqual([
      { from: 0, to: 12, kind: "inline-verbatim", complete: false },
    ]);
  });

  it("leaves \\mintinline balanced across lines", () => {
    expect(spans("\\mintinline{py}{a{b}\nc} x")).toEqual(["\\mintinline{py}{a{b}\nc}"]);
  });

  it("stays right when a later line gains a brace", () => {
    const doc = "Use \\lstinline{a\n\nb \\label{x} c\n";
    const state = stateWith(doc);
    expectMatchesFullScan(apply(state, { from: doc.length - 1, insert: "}" }));
  });
});

describe("a web address", () => {
  const spans = (doc: string) =>
    latexIgnoredRanges(doc).map((range) => doc.slice(range.from, range.to));

  it("keeps its percent signs", () => {
    expect(spans("\\url{a%20b} \\nolinkurl{a%20b} \\path {a%{2}0b} % c")).toEqual(["% c"]);
    expect(spans("\\href[pdf]{a%20b}{text % c}")).toEqual(["% c}"]);
    expect(spans("\\url{a%20b} \\verb|%| x")).toEqual(["\\verb|%|"]);
  });

  it("ends with its line, and only the commands that take one read it", () => {
    expect(spans("\\url{a%\n20b} \\urlstyle{a%20b}")).toEqual(["%", "%20b}"]);
  });

  it("does not slow down on options that never close", () => {
    const start = performance.now();
    expect(spans("\\url[".repeat(20_000))).toEqual([]);
    expect(performance.now() - start).toBeLessThan(1_000);
  });

  it("becomes a comment again when its brace goes", () => {
    const doc = "See \\url{a%20b} now\nand % later";
    const state = apply(stateWith(doc), { from: doc.indexOf("}"), to: doc.indexOf("}") + 1 });
    expect(latexIgnoredRangesIn(state)).toHaveLength(2);
    expectMatchesFullScan(state);
  });
});

describe("\\verb delimiters", () => {
  it("compares a whole character, so two emoji with one high surrogate differ", () => {
    const doc = "\\verb\u{1F600}a\u{1F601} b";
    expect(latexIgnoredRanges(doc)).toEqual([
      { from: 0, to: doc.length, kind: "inline-verbatim", complete: false },
    ]);
  });

  it("takes both halves of the closing character", () => {
    const doc = "\\verb\u{1F600}a\u{1F600} b";
    expect(doc.slice(latexIgnoredRanges(doc)[0].to)).toBe(" b");
  });
});

describe("opaque environment names", () => {
  it("are read exactly", () => {
    expect(latexIgnoredRanges("\\begin{ verbatim }x")).toEqual([]);
  });
});

describe("math environment names", () => {
  const contextAtEnd = (doc: string) => mathContextAt(stateWith(doc), doc.length);

  it("still tolerate spaces inside the braces", () => {
    expect(contextAtEnd("\\begin{ equation } x").inMath).toBe(true);
    expect(contextAtEnd("\\begin{equation} x \\end{ equation } y").inMath).toBe(false);
  });
});
