import { describe, expect, it } from "vitest";
import { editsOf, patternProblem, planReplace, type ReplaceQuery, undoOf } from "./project-replace";

const query = (find: string, replace: string, rest: Partial<ReplaceQuery> = {}): ReplaceQuery => ({
  find,
  replace,
  matchCase: true,
  wholeWord: false,
  regex: false,
  files: "",
  ...rest,
});

const TEXTS = {
  "main.tex": "One colour.\nTwo colours, one Colour.\n",
  "chapters/a.tex": "No match\ncolour $x^2$ (a+b)\n",
  "refs.bib": "title = {Colour}\n",
};

function applied(texts: Record<string, string>, edits: readonly { file: string; from: number; to: number; newText: string }[]) {
  const next = { ...texts };
  for (const edit of [...edits].sort((a, b) => b.from - a.from)) {
    next[edit.file] = next[edit.file].slice(0, edit.from) + edit.newText + next[edit.file].slice(edit.to);
  }
  return next;
}

describe("replacing across a project", () => {
  it("finds every match with its line and the text around it", () => {
    const { matches } = planReplace(TEXTS, query("colour", "color"));
    expect(matches.map((match) => [match.file, match.line, match.before, match.after])).toEqual([
      ["chapters/a.tex", 2, "", " $x^2$ (a+b)"],
      ["main.tex", 1, "One ", "."],
      ["main.tex", 2, "Two ", "s, one Colour."],
    ]);
  });

  it("can ignore case, keep to whole words and to some files", () => {
    const count = (rest: Partial<ReplaceQuery>) => planReplace(TEXTS, query("colour", "x", rest)).matches.length;
    expect(count({ matchCase: false })).toBe(5);
    expect(count({ matchCase: false, wholeWord: true })).toBe(4);
    expect(count({ matchCase: false, files: "*.bib" })).toBe(1);
    expect(count({ files: "chapters/**, refs" })).toBe(1);
    expect(planReplace({ a: "Größe Größen" }, query("Größe", "x", { wholeWord: true })).matches).toHaveLength(1);
  });

  it("takes plain text literally, and groups only from a regular expression", () => {
    const { matches: plain } = planReplace(TEXTS, query("(a+b)", "$1"));
    expect(plain.map((match) => match.insert)).toEqual(["$1"]);
    const { matches } = planReplace(TEXTS, query(String.raw`(\w)\^(\d)`, String.raw`$2^$1$$\n$&`, { regex: true }));
    expect(matches.map((match) => match.insert)).toEqual(["2^x$\nx^2"]);
  });

  it("finds plain text with hyphens and other marks, also in file names", () => {
    const texts = { "state-of-the-art.tex": "A state-of-the-art e-mail.", "notes.tex": "state-of-the-art" };
    const { matches } = planReplace(texts, query("state-of-the-art", "modern"));
    expect(matches.map((match) => match.file)).toEqual(["notes.tex", "state-of-the-art.tex"]);
    expect(patternProblem(query("e-mail", "email", { wholeWord: true }))).toBeNull();
    expect(planReplace(texts, query("state", "x", { files: "state-of-*.te?" })).matches).toHaveLength(1);
    for (const mark of "\\^$.*+?()[]{}|/-#&~,:;<>=!'\"%@`") {
      expect(planReplace({ a: `x${mark}y xy` }, query(`x${mark}y`, "z")).matches, mark).toHaveLength(1);
    }
  });

  it("explains a broken expression instead of failing", () => {
    expect(patternProblem(query("(", "x", { regex: true }))).toMatch(/group|parenthes/iu);
    expect(patternProblem(query("(", "x"))).toBeNull();
  });

  it("can be undone exactly", () => {
    const { matches } = planReplace(TEXTS, query("colour", "a much longer word", { matchCase: false }));
    const changed = applied(TEXTS, editsOf(matches));
    expect(changed["main.tex"]).toContain("One a much longer word.");
    const undo = undoOf(matches, TEXTS);
    expect(undo.texts).toEqual(changed);
    expect(applied(changed, undo.edits)).toEqual(TEXTS);
  });

  it("does not hang on matches without any text", () => {
    expect(planReplace(TEXTS, query("x*", "y", { regex: true })).matches).toHaveLength(1);
  });
});
