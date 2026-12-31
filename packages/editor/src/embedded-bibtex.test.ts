import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { highlightTree } from "@lezer/highlight";
import { describe, expect, it } from "vitest";
import { embeddedBibtexAt, embeddedBibtexIn } from "./embedded-bibtex";
import { latexLanguage } from "./latex";
import { latexTreeSupport } from "./latex-tree";
import { syntaxRoleHighlighter } from "./syntax-colors";

function createState(doc: string): EditorState {
  return EditorState.create({ doc, extensions: [latexLanguage()] });
}

function bodies(state: EditorState): string[] {
  return embeddedBibtexIn(state).map(({ from, to }) => state.sliceDoc(from, to));
}

function roles(doc: string, language = latexLanguage()): Array<[string, string]> {
  const state = EditorState.create({ doc, extensions: [language] });
  const tree = ensureSyntaxTree(state, doc.length, 1_000);
  if (!tree) throw new Error("The LaTeX tree did not finish parsing");
  const found: Array<[string, string]> = [];
  highlightTree(tree, syntaxRoleHighlighter, (from, to, role) => {
    found.push([doc.slice(from, to), role]);
  });
  return found;
}

describe("BibTeX files written from a LaTeX document", () => {
  it("follows edits around and inside the body", () => {
    const doc = "one\n\\begin{filecontents}{a.bib}\n@misc{a}\n\\end{filecontents}\ntwo";
    let state = createState(doc);
    state = state.update({ changes: { from: 0, insert: "zero\n" } }).state;
    expect(bodies(state)).toEqual(["@misc{a}\n"]);
    const body = state.doc.toString().indexOf("@misc");
    state = state.update({ changes: { from: body, insert: "@misc{b}\n" } }).state;
    expect(bodies(state)).toEqual(["@misc{b}\n@misc{a}\n"]);
    const end = state.doc.toString().indexOf("\\end{");
    state = state.update({ changes: { from: end, insert: "@misc{c}\n" } }).state;
    expect(bodies(state)).toEqual(["@misc{b}\n@misc{a}\n@misc{c}\n"]);
    state = state.update({ selection: { anchor: 1 } }).state;
    expect(bodies(state)).toHaveLength(1);
    const name = state.doc.toString().indexOf("a.bib");
    state = state.update({ changes: { from: name, to: name + 5, insert: "a.txt" } }).state;
    expect(bodies(state)).toEqual([]);
    state = state.update({ changes: { from: name, to: name + 5, insert: "a.bib" } }).state;
    expect(bodies(state)).toHaveLength(1);
    const header = state.doc.toString().indexOf("\\begin");
    state = state.update({ changes: { from: header, insert: "% " } }).state;
    expect(bodies(state)).toEqual([]);
  });

  it("tells whether a position is inside a body", () => {
    const doc = "\\begin{filecontents}{a.bib}\n@misc{a}\n\\end{filecontents}";
    const state = createState(doc);
    expect(embeddedBibtexAt(state, 0)).toBeNull();
    expect(embeddedBibtexAt(state, doc.indexOf("@misc"))).not.toBeNull();
    expect(embeddedBibtexAt(state, doc.indexOf("\\end"))).toBeNull();
    expect(embeddedBibtexAt(EditorState.create({ doc }), doc.indexOf("@misc"))).not.toBeNull();
  });
});

describe("highlighting BibTeX in a LaTeX file", () => {
  it("gives entry types, keys, fields and values their own colours in filecontents", () => {
    const found = roles(
      "\\begin{filecontents}[overwrite]{refs.bib}\n@article{sample2024,\n  title = {{Deep} Learning},\n\n  year = 2024\n}\n\\end{filecontents}\n\\section{Next}",
    );
    expect(found).toEqual(
      expect.arrayContaining([
        ["@article", "command"],
        ["sample2024", "reference"],
        ["title", "name"],
        ["{{Deep} Learning}", "value"],
        ["year", "name"],
        ["2024", "value"],
        ["\\end", "environment"],
        ["\\section", "heading"],
        ["Next", "heading"],
      ]),
    );
  });

  it("shows the same colours in Visual mode and leaves other files alone", () => {
    const entry = "@article{sample2024,\n  title = {{Deep} Learning},\n}\n";
    const wrapped = (name: string) => `\\begin{filecontents}{${name}}\n${entry}\\end{filecontents}\n`;
    const source = (language = latexLanguage()) =>
      roles(wrapped("refs.bib"), language).filter(([text]) => entry.includes(text) && /\w/.test(text));
    expect(source(latexTreeSupport())).toEqual(source());
    expect(source()).toContainEqual(["sample2024", "reference"]);
    expect(roles(wrapped("refs.txt"), latexTreeSupport())).not.toContainEqual(["sample2024", "reference"]);
  });

  it("returns to LaTeX right at the end of the body", () => {
    const found = roles("\\begin{filecontents}{a.bib}\n@misc{a, note = {open \\end{filecontents} \\textbf{x}");
    expect(found.slice(-7)).toEqual([
      ["\\end", "environment"],
      ["{", "symbol"],
      ["filecontents", "environment"],
      ["}", "symbol"],
      ["\\textbf", "formatting"],
      ["{", "symbol"],
      ["}", "symbol"],
    ]);
    expect(found).toContainEqual(["{open ", "value"]);
  });

  it("leaves other written files as LaTeX", () => {
    const found = roles("\\begin{filecontents}{a.sty}\n\\newcommand{\\x}{y}\n\\end{filecontents}");
    expect(found).toContainEqual(["\\newcommand", "command"]);
  });

  it("colours a pasted entry and goes back to LaTeX after its closing brace", () => {
    const found = roles("Text\n@book{key,\n  title = {A},\n\n  year = 2024\n} \\textbf{x}\n\\section{Next}");
    expect(found).toEqual(
      expect.arrayContaining([
        ["@book", "command"],
        ["key", "reference"],
        ["title", "name"],
        ["{A}", "value"],
        ["\\textbf", "formatting"],
        ["\\section", "heading"],
      ]),
    );
  });

  it("does not take other text with an at sign for an entry", () => {
    expect(roles("@unknown{key, title = x}")).not.toContainEqual(["key", "reference"]);
    expect(roles("me@article{key, title = x}")).not.toContainEqual(["key", "reference"]);
    expect(roles("\\makeatletter\n@for\\x:=a{b}")).not.toContainEqual(["@for", "command"]);
  });

  it("stops colouring an unfinished pasted entry where the document goes on", () => {
    expect(roles("@article{key,\n\\textbf{x}")).toContainEqual(["\\textbf", "formatting"]);
    expect(roles("@article{key,\n  title = {open\n\\section{Next}")).toContainEqual(["\\section", "heading"]);
    expect(roles("@article{key,\n  title = {open\n\\emph{word} and more}\n}")).toContainEqual(["\\emph{word} and more}", "value"]);
  });

  it("colours indented pasted entries and closes one-line filecontents blocks", () => {
    const indented = roles("Text\n  @article{key,\n    title = {A}\n  }\n\\section{Next}");
    expect(indented).toEqual(
      expect.arrayContaining([
        ["@article", "command"],
        ["key", "reference"],
        ["title", "name"],
        ["{A}", "value"],
        ["\\section", "heading"],
      ]),
    );
    const singleLine = roles("\\begin{filecontents}{a.bib}\\end{filecontents}\n\\section{Intro}");
    expect(singleLine).toContainEqual(["\\section", "heading"]);
  });

  it("does not enter BibTeX inside opaque environments or math mode", () => {
    const verbatimExample = roles(
      "\\begin{verbatim}\n\\begin{filecontents}{refs.bib}\n@article{key, title = {A}}\n\\end{verbatim}\n\\section{After}",
    );
    expect(verbatimExample).toContainEqual(["\\section", "heading"]);
    expect(verbatimExample).not.toContainEqual(["key", "reference"]);
  });
});
