import { beforeEach, describe, expect, it } from "vitest";
import type { LatexUnits } from "@/lib/project-intelligence/types";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import { mathMacrosForPath } from "./math-macros";

let project = 0;

function open(texts: Record<string, string>, options: { mainDoc?: string; units?: LatexUnits } = {}) {
  useFilesStore.setState({ projectId: `math-${project}`, mainDoc: options.mainDoc ?? "main.tex" } as never);
  useIndexStore.setState({
    texts,
    intelligenceState: { status: "success", identity: null, stale: false, data: { identity: { projectId: `math-${project}` }, latexUnits: options.units } },
  } as never);
}

const define = (name: string, body: string) => String.raw`\newcommand{\NAME}{BODY}`.replace("NAME", name).replace("BODY", body);
const used = (path: string | null, name: string) => mathMacrosForPath(path).prelude(`\\${name}`).macros.flatMap(({ tex }) => tex);

beforeEach(() => {
  project += 1;
});

describe("mathMacrosForPath", () => {
  it("gives a chapter the macros of the preamble, the files it reads and local packages", () => {
    open({
      "main.tex": String.raw`\documentclass{style/thesis}\usepackage{amsmath,macros}\input{setup/math}${define("pre", "p")}\include{chapters/one}`,
      "style/thesis.cls": define("cls", "c"),
      "macros.sty": String.raw`\RequirePackage{setup/more}${define("sty", "s")}`,
      "setup/more.sty": define("more", "m"),
      "setup/math.tex": define("inp", "i"),
      "chapters/one.tex": define("own", "o"),
      "unused.tex": define("far", "f"),
    });
    for (const name of ["pre", "cls", "sty", "more", "inp", "own"]) {
      expect(used("chapters/one.tex", name), name).toHaveLength(1);
    }
    expect(used("chapters/one.tex", "far")).toEqual([]);
  });

  it("finds files beside the main document before those in the project folder", () => {
    open(
      {
        "v2/main.tex": String.raw`\input{math}\input{./sections/a.tex}`,
        "v2/math.tex": define("E", "new"),
        "math.tex": define("E", "old"),
        "v2/sections/a.tex": String.raw`\input{b}`,
        "v2/sections/b.tex": define("B", "b"),
      },
      { mainDoc: "v2/main.tex" },
    );
    expect(used("v2/main.tex", "E")).toEqual([String.raw`\gdef\E{new}`]);
    expect(used("v2/main.tex", "B")).toHaveLength(1);
  });

  it("keeps the order of the document, so a later definition wins and a provided one only fills a gap", () => {
    open({
      "main.tex": String.raw`${define("a", "1")}\input{redo}\providecommand{\a}{3}\providecommand{\b}{4}`,
      "redo.tex": String.raw`\renewcommand{\a}{2}`,
    });
    expect(used("main.tex", "a")).toEqual([String.raw`\gdef\a{1}`, String.raw`\gdef\a{2}`]);
    expect(used("main.tex", "b")).toEqual([String.raw`\gdef\b{4}`]);
  });

  it("uses the document a file is compiled with when a project holds several", () => {
    const units: LatexUnits = {
      roots: ["paper.tex", "slides.tex"],
      groups: [[0], [1], [0, 1]],
      fileGroups: { "paper.tex": 0, "slides.tex": 1, "talk.tex": 1, "shared.tex": 2 },
      openUnits: [],
    };
    open(
      {
        "paper.tex": define("E", "paper"),
        "slides.tex": String.raw`${define("E", "slides")}\input{talk}`,
        "talk.tex": "$\\E$",
        "shared.tex": "$\\E$",
        "loose.tex": "$\\E$",
      },
      { mainDoc: "paper.tex", units },
    );
    expect(used("talk.tex", "E")).toEqual([String.raw`\gdef\E{slides}`]);
    expect(used("shared.tex", "E")).toEqual([String.raw`\gdef\E{paper}`]);
    expect(used("loose.tex", "E")).toEqual([String.raw`\gdef\E{paper}`]);
  });

  it("reads a file that includes itself once", () => {
    open({ "main.tex": String.raw`\input{main}\input{b}${define("a", "x")}`, "b.tex": String.raw`\input{main}` });
    expect(used("main.tex", "a")).toHaveLength(1);
  });

  it("gives Markdown the macros written in the file itself", () => {
    open({ "main.md": `${define("E", "e")}\n\n$\\E$`, "main.tex": define("F", "f") }, { mainDoc: "main.md" });
    expect(used("main.md", "E")).toHaveLength(1);
    expect(used("main.md", "F")).toEqual([]);
  });

  it("has nothing for other files", () => {
    open({ "main.typ": define("E", "e"), "refs.bib": define("E", "e") });
    for (const path of [null, "main.typ", "refs.bib", "notes.txt"]) expect(used(path, "E"), String(path)).toEqual([]);
  });

  it("keeps the same macros while other text changes, and new ones when a definition does", () => {
    const main = String.raw`${define("E", "e")}\input{one}`;
    open({ "main.tex": main, "one.tex": "a" });
    const first = mathMacrosForPath("one.tex");
    expect(mathMacrosForPath("one.tex")).toBe(first);
    open({ "main.tex": main, "one.tex": "ab" });
    expect(mathMacrosForPath("one.tex")).toBe(first);
    open({ "main.tex": main.replace("{e}", "{f}"), "one.tex": "ab" });
    expect(mathMacrosForPath("one.tex")).not.toBe(first);
    expect(used("one.tex", "E")).toEqual([String.raw`\gdef\E{f}`]);
  });

  it("starts over in another project with the same file names", () => {
    open({ "main.tex": define("E", "first") });
    expect(used("main.tex", "E")).toEqual([String.raw`\gdef\E{first}`]);
    project += 1;
    open({ "main.tex": define("E", "second") });
    expect(used("main.tex", "E")).toEqual([String.raw`\gdef\E{second}`]);
  });
});
