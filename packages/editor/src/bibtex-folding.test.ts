import { foldable } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { bibtexFolding } from "./bibtex-folding";

function folds(doc: string): Record<number, string> {
  const state = EditorState.create({ doc, extensions: [bibtexFolding()] });
  const found: Record<number, string> = {};
  for (let number = 1; number <= state.doc.lines; number += 1) {
    const line = state.doc.line(number);
    const range = foldable(state, line.from, line.to);
    if (range) found[number] = state.sliceDoc(range.from, range.to);
  }
  return found;
}

describe("BibTeX folding", () => {
  it("folds entries with nested braces up to their closing brace", () => {
    const doc = [
      "@article{sample2024,",
      "  title   = {{Deep Learning} for {{LaTeX} Editors}},",
      "  year    = {2024}",
      "}",
      "",
      "@book{sample2023,",
      "  title     = {The {Art} of {Scientific {Writing}}},",
      "}",
    ].join("\n");
    expect(folds(doc)).toEqual({
      1: "\n  title   = {{Deep Learning} for {{LaTeX} Editors}},\n  year    = {2024}\n",
      6: "\n  title     = {The {Art} of {Scientific {Writing}}},\n",
    });
  });

  it("folds every kind of entry, whatever its delimiters and layout", () => {
    expect(folds('@string{\n  jan = "January"\n}')).toEqual({ 1: '\n  jan = "January"\n' });
    expect(folds('@preamble{\n  "\\newcommand{\\x}{y}"\n}')).toEqual({ 1: '\n  "\\newcommand{\\x}{y}"\n' });
    expect(folds("@misc(k,\n  note = {a ) b}\n)")).toEqual({ 1: "\n  note = {a ) b}\n" });
    expect(folds("  @MyType {k,\n  year = 2024}")).toEqual({ 1: "\n  year = 2024" });
    expect(folds("@Comment{jabref-meta: groups:\n0 All;\n}")).toEqual({ 1: "\n0 All;\n" });
    expect(folds("@comment(see (a)\n and (b))")).toEqual({ 1: "\n and (b)" });
    expect(folds("@comment{\n@article{old2020,\n  title = {Old}\n}\n}")).toEqual({
      1: "\n@article{old2020,\n  title = {Old}\n}\n",
    });
    expect(folds("@comment(\n  unmatched {\n)")).toEqual({ 1: "\n  unmatched {\n" });
  });

  it("ignores escaped braces, comments, and braces and quotes that belong to a value", () => {
    expect(folds("@misc{k,\n  note = {a \\} b},\n  year = 1\n}")).toEqual({ 1: "\n  note = {a \\} b},\n  year = 1\n" });
    expect(folds("@misc{k,\n  % note = {open,\n  year = 1\n}")).toEqual({ 1: "\n  % note = {open,\n  year = 1\n" });
    expect(folds("@misc{k,\n  url = {https://oleafly.edu/a%20b},\n}")).toEqual({
      1: "\n  url = {https://oleafly.edu/a%20b},\n",
    });
    expect(folds('@misc{k,\n  note = "a } b",\n  year = 1\n}')).toEqual({ 1: '\n  note = "a } b",\n  year = 1\n' });
    expect(folds('@misc{k,\n  note = {5" disk},\n  year = 1\n}')).toEqual({ 1: '\n  note = {5" disk},\n  year = 1\n' });
  });

  it("offers nothing for entries on one line or entries that never close", () => {
    expect(folds("@misc{k, year = 2024}\n@misc{l, year = 2025}")).toEqual({});
    expect(folds("@misc{k,\n  year = {2024},")).toEqual({});
    expect(folds("@misc{k,")).toEqual({});
    expect(folds("@misc{k,\n  title = {open,\n@misc{l,\n  year = 1\n}")).toEqual({ 3: "\n  year = 1\n" });
    expect(folds("user@oleafly.edu {\n}")).toEqual({});
  });

  it("offers nothing inside a comment group below a broken entry, and folds again after it", () => {
    const group = "@comment{\n@article{old2020,\n  year = 2020\n}\n}";
    expect(folds(`@misc{k,\n  title = {open,\n${group}\n@book{new2026,\n  year = 2026\n}`)).toEqual({
      3: "\n@article{old2020,\n  year = 2020\n}\n",
      8: "\n  year = 2026\n",
    });
  });

  it("knows the comment groups of a long file, whichever line it is asked about first", () => {
    const group = "@comment{\n@article{old2020,\n  year = 2020\n}\n}\n";
    const doc = [group, group, group].join("@misc{k,\n  year = 2026\n}\n".repeat(6_000));
    const state = EditorState.create({ doc, extensions: [bibtexFolding()] });
    const foldsAt = (at: number) => foldable(state, state.doc.lineAt(at).from, state.doc.lineAt(at).to) !== null;
    const inside = [...doc.matchAll(/@article/g)].map(({ index }) => index);
    expect([...inside].reverse().concat(inside).map(foldsAt)).toEqual(Array(6).fill(false));
    expect(foldsAt(doc.lastIndexOf("@misc"))).toBe(true);
  });

  it("gives up on an entry longer than it is willing to read", () => {
    const entry = (length: number) => `@misc{k,\n${"  x\n".repeat(length)}}`;
    expect(Object.keys(folds(entry(1_000)))).toEqual(["1"]);
    expect(folds(entry(30_000))).toEqual({});
  });
});
