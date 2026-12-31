// @vitest-environment jsdom
import { codeFolding, ensureSyntaxTree, foldEffect } from "@codemirror/language";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { bracketColors, bracketsAround } from "./bracket-colors";
import { editorLanguageForPath, languageForPath } from "./languages";
import { stubRangeGeometry } from "./test-geometry";
import { loadTypstParser } from "./typst";
import { visualModeActive } from "./visual/facets";

let view: EditorView | null = null;

function open(path: string, doc: string, extra: Extension = []): EditorView {
  view?.destroy();
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc, extensions: [languageForPath(path) ?? [], bracketColors, codeFolding(), extra] }),
  });
  ensureSyntaxTree(view.state, doc.length, 5_000);
  view.dispatch({});
  return view;
}

function shown(editor: EditorView): string {
  const lines = [...editor.contentDOM.querySelectorAll<HTMLElement>(".cm-line")];
  return lines
    .map((line) => {
      const copy = line.cloneNode(true) as HTMLElement;
      for (const mark of copy.querySelectorAll("[class*=cm-bracket-]")) {
        mark.textContent = mark.className.replace("cm-bracket-", "");
      }
      return copy.textContent ?? "";
    })
    .join("\n");
}

function colored(path: string, lines: string | readonly string[]): string {
  return shown(open(path, typeof lines === "string" ? lines : lines.join("\n")));
}

beforeAll(async () => {
  stubRangeGeometry();
  await loadTypstParser();
});

afterEach(() => {
  view?.destroy();
  view = null;
});

describe("bracketColors in LaTeX", () => {
  it("colours each pair by its depth and starts over after three", () => {
    expect(colored("main.tex", String.raw`\a{\b[x]{\c{\d{(y)}}}} (z)`)).toBe(String.raw`\a1\b2x22\c3\d12y21321 1z1`);
  });

  it("skips comments, verbatim text and escaped brackets", () => {
    expect(
      colored("main.tex", [
        String.raw`\{ {a} \} % {b}`,
        String.raw`\begin{verbatim}`,
        "{c",
        String.raw`\end{verbatim} \verb|{| {d}`,
        String.raw`\[ (e) \] \url{f%20g}`,
      ]),
    ).toBe(
      [
        String.raw`\{ 1a1 \} % {b}`,
        String.raw`\begin1verbatim1`,
        "{c",
        String.raw`\end1verbatim1 \verb|{| 1d1`,
        String.raw`\[ 1e1 \] \url1f%20g1`,
      ].join("\n"),
    );
  });

  it("pairs the arguments of a listing but nothing in its body", () => {
    expect(
      colored("main.tex", [
        String.raw`\begin{lstlisting}[caption={Loop}, label=(a)]`,
        "for (;;) {",
        String.raw`\end{lstlisting}`,
        String.raw`\begin{minted}{c}`,
        "if (x) {",
        String.raw`\end{minted} {d}`,
      ]),
    ).toBe(
      [
        String.raw`\begin1lstlisting11caption=2Loop2, label=2a21`,
        "for (;;) {",
        String.raw`\end1lstlisting1`,
        String.raw`\begin1minted11c1`,
        "if (x) {",
        String.raw`\end1minted1 1d1`,
      ].join("\n"),
    );
  });

  it("leaves a bracket without a partner alone and keeps the rest in place", () => {
    expect(colored("main.tex", ["[0,1) and [2,3] {(a} b)", "{open (c)", "", "(d", "", "{e)}"])).toBe(
      ["[0,1) and 12,31 1(a1 b)", "{open 1c1", "", "(d", "", "1e)1"].join("\n"),
    );
  });

  it("reads entries in filecontents and pasted entries as BibTeX", () => {
    const entry = ["@misc{key,", "  url = {a%20b},", '  title = "{A} (b",', "  note = {{x}", "@misc{other, title={(c)}}"];
    expect(colored("refs.bib", entry)).toBe(
      ["@misc{key,", "  url = 1a%20b1,", '  title = "1A1 (b",', "  note = {1x1", "@misc1other, title=23c321"].join("\n"),
    );
    expect(
      colored("main.tex", ["{", String.raw`\begin{filecontents}{refs.bib}`, ...entry, String.raw`\end{filecontents}`, "}"]),
    ).toBe(
      [
        "1",
        String.raw`\begin2filecontents22refs.bib2`,
        "@misc{key,",
        "  url = 2a%20b2,",
        '  title = "2A2 (b",',
        "  note = {2x2",
        "@misc2other, title=31c132",
        String.raw`\end2filecontents2`,
        "1",
      ].join("\n"),
    );
    expect(colored("main.tex", ["@misc{key,", "  url = {a%20b}", "}", "{c}"])).toBe(
      ["@misc1key,", "  url = 2a%20b2", "1", "1c1"].join("\n"),
    );
    expect(colored("main.tex", [String.raw`\begin{comment}`, "@misc{key, a = {b}}", String.raw`\end{comment}`])).toBe(
      [String.raw`\begin1comment1`, "@misc{key, a = {b}}", String.raw`\end1comment1`].join("\n"),
    );
    expect(
      colored("refs.bib", ["@comment{ (note {ignored}) }", "@article{a, title={x}}@book{b, title={y}}"]),
    ).toBe(["@comment{ (note {ignored}) }", "@article1a, title=2x21@book1b, title=2y21"].join("\n"));
  });

  it("follows typing and folding", () => {
    const editor = open("main.tex", "{a}\n{b\n{c}}\n{d}");
    editor.dispatch({ changes: { from: 0, insert: "{" } });
    expect(shown(editor)).toBe("{1a1\n1b\n2c21\n1d1");
    editor.dispatch({ changes: { from: editor.state.doc.length, insert: "}" } });
    expect(shown(editor)).toBe("12a2\n2b\n3c32\n2d21");
    editor.dispatch({ effects: foldEffect.of({ from: 7, to: 11 }) });
    expect(shown(editor)).toBe("12a2\n2b…2\n2d21");
  });
});

describe("bracketColors in other files", () => {
  it("reads the brackets of the syntax tree and leaves strings alone", () => {
    expect(colored("data.json", '{"a": [1, {"b": "]"}]}')).toBe('1"a": 21, 3"b": "]"321');
    expect(colored("app.ts", "f(`${a[0]}`) // (x)")).toBe("f1`${a202}`1 // (x)");
    expect(colored("style.css", "a { color: rgb(1, 2) } /* { */")).toBe("a 1 color: rgb21, 22 1 /* { */");
    expect(colored("page.html", "<p>(a)</p><script>f({})</script>")).toBe("<p>(a)</p><script>f1221</script>");
  });

  it("knows how deep it is in the middle of a long file", () => {
    const rows = Array.from({ length: 1_200 }, (_, index) => `[${index}]`);
    const padding = "x".repeat(60);
    const levelsIn = (path: string, doc: string) => {
      const { state } = open(path, doc);
      return (text: string) => {
        const at = doc.indexOf(text);
        const { positions, levels } = bracketsAround(state, { from: at, to: at + text.length });
        return [...text].flatMap((_, index) => {
          const found = positions.indexOf(at + index);
          return found < 0 ? [] : [levels[found]];
        });
      };
    };
    const values = rows.join(`,\n"${padding}",\n`);
    const json = levelsIn("data.json", `{"a": [${values}]}`);
    expect(json("[600]")).toEqual([2, 2]);
    expect(json("]}")).toEqual([1, 0]);
    expect(json("[0]")).toEqual([2, 2]);
    expect(json('{"a": [')).toEqual([0, 1]);
    const groups = rows.map((row) => `#(${row})`).join(`\n${padding}\n`);
    const typst = levelsIn("main.typ", `#figure(caption: [x])[y][${groups}]`);
    expect(typst("([600])")).toEqual([1, 2, 2, 1]);
    expect(typst("[y]")).toEqual([0, 0]);
  });

  it("colours Typst code, not the parentheses of its prose", () => {
    expect(colored("main.typ", '#figure(caption: [A (b)])[(c)] // (d)\n#let f(x) = { "}" }')).toBe(
      '#figure1caption: 2A (b)211(c)1 // (d)\n#let f1x1 = 1 "}" 1',
    );
  });

  it("reads files without a tree from their text", async () => {
    expect(colored("run.yaml", "a: [1, {b: c}] # [")).toBe("a: 11, 2b: c21 # [");
    const editor = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc: 'print(a[0], ")") # (', extensions: [editorLanguageForPath("plot.py"), bracketColors] }),
    });
    await expect.poll(() => shown(editor)).toBe('print1a202, ")"1 # (');
    editor.destroy();
  });

  it("colours the code chunks of a Markdown file and nothing else", async () => {
    const editor = open("notes.qmd", ["[a](b) (c)", "", "```{bash}", "f (x) # (", "((", "```", "", "```{bash}", "(y)", "```"].join("\n"));
    await expect
      .poll(() => shown(editor))
      .toBe(["[a](b) (c)", "", "```{bash}", "f 1x1 # (", "((", "```", "", "```{bash}", "1y1", "```"].join("\n"));
  });

  it("stays out of plain text and Visual mode", () => {
    expect(colored("notes.txt", "(a)")).toBe("(a)");
    const mode = new Compartment();
    const editor = open("main.tex", "{a}", mode.of([]));
    expect(shown(editor)).toBe("1a1");
    editor.dispatch({ effects: mode.reconfigure(visualModeActive.of(true)) });
    expect(shown(editor)).toBe("{a}");
    editor.dispatch({ effects: mode.reconfigure([]) });
    expect(shown(editor)).toBe("1a1");
  });
});
