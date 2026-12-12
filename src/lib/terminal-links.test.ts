import { describe, expect, it } from "vitest";
import {
  findTerminalLinks,
  isAbsoluteTerminalPath,
  pathInsideRoot,
  safeTerminalUrl,
  terminalPathResolver,
  type TerminalLinkMatch,
} from "./terminal-links";

function linkText(text: string, match: TerminalLinkMatch): string {
  return text.slice(match.start, match.end);
}

function only(text: string): TerminalLinkMatch {
  const links = findTerminalLinks(text);
  expect(links).toHaveLength(1);
  return links[0];
}

function pathOf(match: TerminalLinkMatch): string | null {
  return match.kind === "file" ? match.path : null;
}

describe("findTerminalLinks: compiler and tool output", () => {
  it("reads pdflatex's file:line: error prefix", () => {
    const text = "./main.tex:3: Undefined control sequence.";
    const link = only(text);
    expect(link).toMatchObject({ kind: "file", path: "./main.tex", line: 3 });
    expect(link).not.toHaveProperty("column");
    expect(linkText(text, link)).toBe("./main.tex:3");
  });

  it("reads Tectonic's error: file:line: prefix without a column", () => {
    const text = "error: main.tex:3: Undefined control sequence";
    const link = only(text);
    expect(link).toMatchObject({ kind: "file", path: "main.tex", line: 3 });
    expect(link).not.toHaveProperty("column");
    expect(linkText(text, link)).toBe("main.tex:3");
  });

  it("reads Typst's ┌─ file:line:column pointer", () => {
    const text = "  ┌─ main.typ:3:1";
    const link = only(text);
    expect(link).toMatchObject({ kind: "file", path: "main.typ", line: 3, column: 1 });
    expect(linkText(text, link)).toBe("main.typ:3:1");
  });

  it("reads gcc-style file:line:column: output", () => {
    const text = "plot.c:12:7: warning: unused variable";
    expect(only(text)).toMatchObject({ path: "plot.c", line: 12, column: 7 });
  });

  it("links the quoted path in a Python traceback frame", () => {
    const text = '  File "scripts/plot.py", line 4, in <module>';
    const link = only(text);
    expect(link).toMatchObject({ kind: "file", path: "scripts/plot.py", line: 4 });
    expect(linkText(text, link)).toBe("scripts/plot.py");
  });

  it("matches an absolute Python frame so the resolver can decide", () => {
    const text = '  File "/private/tmp/proj/scripts/plot.py", line 4, in <module>';
    expect(only(text)).toMatchObject({ path: "/private/tmp/proj/scripts/plot.py", line: 4 });
    expect(terminalPathResolver(["scripts/plot.py"])("/private/tmp/proj/scripts/plot.py")).toBeNull();
  });

  it("links bare paths printed by git and TeX", () => {
    expect(only("?? main.tex")).toMatchObject({ path: "main.tex" });
    expect(only("\tmodified:   chapters/intro.tex")).toMatchObject({ path: "chapters/intro.tex" });
    const tex = "(./chapters/intro.tex";
    const link = only(tex);
    expect(link).toMatchObject({ path: "./chapters/intro.tex" });
    expect(linkText(tex, link)).toBe("./chapters/intro.tex");
    expect(only("Wrote .oleafly/build/main.pdf")).toMatchObject({ path: ".oleafly/build/main.pdf" });
  });

  it("finds several links on one line in order", () => {
    const text = "main.tex figures/fig1.pdf refs.bib";
    expect(findTerminalLinks(text).map((link) => linkText(text, link))).toEqual([
      "main.tex",
      "figures/fig1.pdf",
      "refs.bib",
    ]);
  });

  it("measures offsets in UTF-16 units after wide and astral characters", () => {
    const text = "中文 🎉 main.tex:3:1";
    const link = only(text);
    expect(linkText(text, link)).toBe("main.tex:3:1");
  });

  it("keeps a Typst package path whole instead of linking its last file", () => {
    const text = "  ┌─ @preview/charged-ieee:0.1.0/lib.typ:40:5";
    const link = only(text);
    expect(link).toMatchObject({ path: "@preview/charged-ieee:0.1.0/lib.typ", line: 40, column: 5 });
    expect(linkText(text, link)).toBe("@preview/charged-ieee:0.1.0/lib.typ:40:5");
    expect(terminalPathResolver(["lib.typ", "main.typ"])(pathOf(link) ?? "")).toBeNull();

    const cetz = only("  ┌─ @preview/cetz:0.2.2/src/draw.typ:12:3");
    expect(cetz).toMatchObject({ path: "@preview/cetz:0.2.2/src/draw.typ", line: 12, column: 3 });
    expect(terminalPathResolver(["src/draw.typ"])(pathOf(cetz) ?? "")).toBeNull();
  });

  it("ignores out of range lines and zero columns", () => {
    expect(findTerminalLinks("main.tex:0")).toEqual([]);
    expect(findTerminalLinks("main.tex:123456789")).toEqual([]);
    const link = only("main.tex:3:0");
    expect(link).toMatchObject({ path: "main.tex", line: 3 });
    expect(link).not.toHaveProperty("column");
  });
});

describe("findTerminalLinks: search results", () => {
  it.each([
    ["grep -rn in a folder", "chapters/intro.tex:3:\\section{Intro}", "chapters/intro.tex", 3, undefined],
    ["git grep -n", "main.tex:12:\\begin{document}", "main.tex", 12, undefined],
    ["grep on a comment", "main.tex:7:%TODO", "main.tex", 7, undefined],
    ["grep on a brace", "refs.bib:2:{Smith2020,", "refs.bib", 2, undefined],
    ["rg --vimgrep", "chapters/intro.tex:3:1:\\section{Intro}", "chapters/intro.tex", 3, 1],
    ["findstr /n /s on Windows", "chapters\\intro.tex:3:\\section{Intro}", "chapters\\intro.tex", 3, undefined],
    ["a match that ends in a number", 'src/data.json:4:"count":1', "src/data.json", 4, undefined],
    ["a YAML match", "conf/app.yaml:3:port:8080", "conf/app.yaml", 3, undefined],
  ])("links the file and line of %s", (_tool, text, path, line, column) => {
    const link = only(text);
    expect(link).toMatchObject({ kind: "file", path, line });
    if (column === undefined) expect(link).not.toHaveProperty("column");
    else expect(link).toMatchObject({ column });
    expect(linkText(text, link)).toBe(column === undefined ? `${path}:${line}` : `${path}:${line}:${column}`);
  });

  it("gives an absolute search result no project file", () => {
    const resolve = terminalPathResolver(["main.tex", "thesis/main.tex"]);
    for (const [text, path] of [
      ["/home/me/thesis/main.tex:3:\\input{x}", "/home/me/thesis/main.tex"],
      ["C:\\Users\\me\\thesis\\main.tex:3:\\input{x}", "C:\\Users\\me\\thesis\\main.tex"],
    ]) {
      expect(findTerminalLinks(text).map(pathOf)).toEqual([path]);
      expect(resolve(path)).toBeNull();
    }
  });

  it("keeps the column of a package path with no ┌─ before it", () => {
    const text = "@preview/cetz:0.2.2/src/draw.typ:12:3";
    const link = only(text);
    expect(link).toMatchObject({ path: "@preview/cetz:0.2.2/src/draw.typ", line: 12, column: 3 });
    expect(linkText(text, link)).toBe(text);
  });
});

describe("findTerminalLinks: paths with spaces", () => {
  it.each([
    ["Typst", "  ┌─ figures/old main.typ:3:1", "figures/old main.typ", 3, 1, "main.typ"],
    ["pdflatex", "./chapter 1/main.tex:3: Undefined control sequence.", "./chapter 1/main.tex", 3, undefined, "1/main.tex"],
    ["Tectonic", "error: My Chapter.tex:3: Undefined control sequence", "My Chapter.tex", 3, undefined, "Chapter.tex"],
    ["Tectonic warning", "warning: My Chapter.tex:8: Reference `fig:plot' on page 1 undefined", "My Chapter.tex", 8, undefined, "Chapter.tex"],
  ])("links the whole %s path, never its last piece", (_tool, text, path, line, column, piece) => {
    const link = only(text);
    expect(link).toMatchObject({ kind: "file", path, line });
    if (column === undefined) expect(link).not.toHaveProperty("column");
    else expect(link).toMatchObject({ column });
    expect(linkText(text, link)).toBe(column === undefined ? `${path}:${line}` : `${path}:${line}:${column}`);
    expect(findTerminalLinks(text).map(pathOf)).not.toContain(piece);
  });

  it("keeps the column of a ./ location with spaces", () => {
    const text = "./chapter 1/plot.c:12:7: warning: unused variable";
    const link = only(text);
    expect(link).toMatchObject({ path: "./chapter 1/plot.c", line: 12, column: 7 });
    expect(linkText(text, link)).toBe("./chapter 1/plot.c:12:7");
  });

  it("still links a plain token after a Tectonic message that names no file", () => {
    const text = "error: halted on potentially-recoverable error: see chapters/intro.tex:3:";
    expect(only(text)).toMatchObject({ path: "chapters/intro.tex", line: 3 });
  });
});

describe("findTerminalLinks: prose before a path on an error: line", () => {
  const resolve = terminalPathResolver([
    "src/main.py",
    "chapters/intro.tex",
    "My Chapter.tex",
    "appendix/Chapter.tex",
    "my notes/a b.tex",
  ]);
  const accept = (path: string) => resolve(path) !== null;

  it.each([
    ["ruff's syntax error", "error: Failed to parse src/main.py:3:5: Simple statements must be separated", "src/main.py:3:5"],
    ["a hint", "error: see chapters/intro.tex:3 for details", "chapters/intro.tex:3"],
    ["a warning", "warning: unused thing in chapters/intro.tex:3", "chapters/intro.tex:3"],
  ])("links only the path in %s", (_kind, text, location) => {
    const links = findTerminalLinks(text, accept);
    expect(links).toHaveLength(1);
    expect(linkText(text, links[0])).toBe(location);
    expect(resolve(pathOf(links[0]) ?? "")).not.toBeNull();
  });

  it("prefers the longest spaced path that names a project file", () => {
    const text = "error: My Chapter.tex:3: Undefined control sequence";
    const links = findTerminalLinks(text, accept);
    expect(links.map(pathOf)).toEqual(["My Chapter.tex"]);

    const hint = "error: see my notes/a b.tex:3 for details";
    const [link] = findTerminalLinks(hint, accept);
    expect(link).toMatchObject({ path: "my notes/a b.tex", line: 3 });
    expect(linkText(hint, link)).toBe("my notes/a b.tex:3");
  });

  it("keeps a Typst or ./ spaced path whole even when it names no project file", () => {
    const none = () => false;
    expect(findTerminalLinks("  ┌─ figures/old main.typ:3:1", none).map(pathOf)).toEqual([
      "figures/old main.typ",
    ]);
    expect(findTerminalLinks("./chapter 1/main.tex:3: oops", none).map(pathOf)).toEqual([
      "./chapter 1/main.tex",
    ]);
  });
});

describe("findTerminalLinks: URLs", () => {
  it("drops a sentence's trailing dot", () => {
    const text = "See https://typst.app/docs.";
    const link = only(text);
    expect(link).toMatchObject({ kind: "url", url: "https://typst.app/docs" });
    expect(linkText(text, link)).toBe("https://typst.app/docs");
  });

  it("keeps balanced parentheses and drops the wrapping one", () => {
    const text = "(https://x.org/a_(b))";
    expect(only(text)).toMatchObject({ kind: "url", url: "https://x.org/a_(b)" });
  });

  it("does not also link a path inside a URL", () => {
    const text = "Serving at http://localhost:8888/lab/tree/main.ipynb now";
    expect(only(text)).toMatchObject({
      kind: "url",
      url: "http://localhost:8888/lab/tree/main.ipynb",
    });
  });
});

describe("findTerminalLinks: text that is not a link", () => {
  it.each([
    "v0.4.3",
    "released 0.4.3 today",
    "12:30:45",
    "listening on localhost:8888",
    "bound 127.0.0.1:8080",
    "--output=foo.pdf",
    "id:42:name",
    "at 12:30:45:",
    "Done.",
    "",
  ])("finds nothing in %j", (text) => {
    expect(findTerminalLinks(text)).toEqual([]);
  });
});

describe("terminalPathResolver", () => {
  const files = [
    "main.tex",
    "chapters/intro.tex",
    "cast/a/notes.md",
    "cast/b/notes.md",
    "scripts/plot.py",
    "figures/fig1.pdf",
  ];
  const resolve = terminalPathResolver(files);

  it("resolves exact, ./ and unique suffix paths", () => {
    expect(resolve("main.tex")).toBe("main.tex");
    expect(resolve("./chapters/intro.tex")).toBe("chapters/intro.tex");
    expect(resolve("intro.tex")).toBe("chapters/intro.tex");
    expect(resolve("../figures/fig1.pdf")).toBe("figures/fig1.pdf");
  });

  it("refuses an ambiguous basename", () => {
    expect(resolve("notes.md")).toBeNull();
  });

  it("never links absolute paths", () => {
    for (const path of [
      "/Users/me/other/main.tex",
      "~/thesis/main.tex",
      "C:\\thesis\\main.tex",
      "C:/thesis/main.tex",
      "\\\\server\\share\\main.tex",
      "file:///Users/me/main.tex",
    ]) {
      expect(resolve(path)).toBeNull();
    }
  });

  it("never links paths that lead out of the project", () => {
    for (const path of [
      "../../other-project/main.tex",
      "other-project/main.tex",
      "build/old/chapters/intro.tex",
      "$HOME/proj/main.tex",
      "%USERPROFILE%\\x\\main.tex",
      "@preview/cetz:0.2.2/main.tex",
    ]) {
      expect(resolve(path)).toBeNull();
    }
  });

  it("links a parent path only to the file it names exactly", () => {
    const parent = terminalPathResolver([
      "main.tex",
      "chapters/intro.tex",
      "docs/notes.md",
      "figures/fig1.pdf",
    ]);
    for (const path of ["../intro.tex", "../../notes.md", "../../fig1.pdf", "./../intro.tex", "..\\intro.tex"]) {
      expect(parent(path)).toBeNull();
    }
    expect(parent("../main.tex")).toBe("main.tex");
    expect(parent("../figures/fig1.pdf")).toBe("figures/fig1.pdf");
    expect(parent("./intro.tex")).toBe("chapters/intro.tex");
  });

  it("does not add .tex to a bare name", () => {
    expect(resolve("intro")).toBeNull();
    expect(resolve("chapters/intro")).toBeNull();
  });

  it("does not link a folder", () => {
    expect(resolve("chapters")).toBeNull();
    expect(resolve("chapters/")).toBeNull();
  });
});

describe("terminalPathResolver: letter case", () => {
  // Windows and macOS ignore case, so `\input{Chapters/Intro}` compiles
  // against chapters/intro.tex and the error names `Chapters\Intro.tex`.
  const resolve = terminalPathResolver([
    "main.tex",
    "chapters/intro.tex",
    "chapters/my intro.tex",
    "figures/a.typ",
    "kapitel/\u00fcber.tex",
  ]);
  const accept = (path: string) => resolve(path) !== null;

  it("finds a file spelled in another case", () => {
    expect(resolve("Chapters\\Intro.tex")).toBe("chapters/intro.tex");
    expect(resolve(".\\Chapters\\Intro.tex")).toBe("chapters/intro.tex");
    expect(resolve("CHAPTERS/INTRO.TEX")).toBe("chapters/intro.tex");
    expect(resolve("Intro.tex")).toBe("chapters/intro.tex");
    expect(resolve("Main.tex")).toBe("main.tex");
    expect(resolve("Figures\\A.typ")).toBe("figures/a.typ");
    expect(resolve("Kapitel/\u00dcber.tex")).toBe("kapitel/\u00fcber.tex");
    // Decomposed, the way macOS file names often arrive.
    expect(resolve("KAPITEL/U\u0308BER.TEX")).toBe("kapitel/\u00fcber.tex");
  });

  it.each([
    ["pdflatex", ".\\Chapters\\Intro.tex:5: Undefined control sequence.", "chapters/intro.tex"],
    ["a bare location", "Chapters\\Intro.tex:3: Undefined control sequence.", "chapters/intro.tex"],
    ["Tectonic", "error: Chapters\\Intro.tex:3: Undefined control sequence", "chapters/intro.tex"],
    ["Tectonic with a space", "error: Chapters\\My Intro.tex:3: Undefined control sequence", "chapters/my intro.tex"],
    ["Typst", "  ┌─ Figures\\A.typ:3:1", "figures/a.typ"],
  ])("links %s output on Windows that spells the path in another case", (_tool, text, target) => {
    const links = findTerminalLinks(text, accept);
    expect(links).toHaveLength(1);
    expect(resolve(pathOf(links[0]) ?? "")).toBe(target);
  });

  it("prefers the exact spelling", () => {
    const both = terminalPathResolver(["chapters/Intro.tex", "chapters/intro.tex"]);
    expect(both("chapters/Intro.tex")).toBe("chapters/Intro.tex");
    expect(both("chapters\\intro.tex")).toBe("chapters/intro.tex");
  });

  it("links nothing when the name in another case fits several files, as on Linux", () => {
    const both = terminalPathResolver(["chapters/Intro.tex", "chapters/intro.tex"]);
    expect(both("Chapters\\Intro.tex")).toBeNull();
    expect(both("CHAPTERS/INTRO.TEX")).toBeNull();
    expect(both("INTRO.tex")).toBeNull();
    expect(terminalPathResolver(["a/Notes.md", "b/notes.md"])("NOTES.md")).toBeNull();
  });

  it("keeps an exact spelling that names several files unlinked", () => {
    const tree = terminalPathResolver(["Notes.md", "a/notes.md", "b/notes.md"]);
    expect(tree("notes.md")).toBeNull();
    expect(tree("Notes.md")).toBe("Notes.md");
  });

  it("keeps the parent and outside-project rules", () => {
    expect(resolve("..\\Intro.tex")).toBeNull();
    expect(resolve("../INTRO.tex")).toBeNull();
    expect(resolve("../Main.tex")).toBe("main.tex");
    expect(resolve("Build/Old/Chapters/Intro.tex")).toBeNull();
    expect(resolve("C:\\Thesis\\Chapters\\Intro.tex")).toBeNull();
    expect(resolve("%USERPROFILE%\\Thesis\\Main.tex")).toBeNull();
    expect(resolve("Chapters")).toBeNull();
  });
});

describe("findTerminalLinks: quoted paths and locations in parentheses", () => {
  it("links a quoted path that holds spaces, with the location after the quote", () => {
    const text = 'error in "chapters/my intro.tex":12:4 near here';
    const link = only(text);
    expect(link).toMatchObject({ kind: "file", path: "chapters/my intro.tex", line: 12, column: 4 });
    expect(linkText(text, link)).toBe("chapters/my intro.tex");
    expect(only("can't open 'my notes.md'")).toMatchObject({ path: "my notes.md" });
    expect(findTerminalLinks('he said "hello there" and left')).toEqual([]);
  });

  it.each([
    ["tsc", "src/app.ts(12,5): error TS2322: Type 'x' is not assignable", "src/app.ts", 12, 5, "src/app.ts(12,5)"],
    ["MSBuild", "Program.cs(10,5): error CS1002: ; expected", "Program.cs", 10, 5, "Program.cs(10,5)"],
    ["a line only", "see main.tex(42) for the rest", "main.tex", 42, undefined, "main.tex(42)"],
  ])("links the %s location in parentheses", (_tool, text, path, line, column, shown) => {
    const link = only(text);
    expect(link).toMatchObject({ kind: "file", path, line });
    if (column === undefined) expect(link).not.toHaveProperty("column");
    else expect(link).toMatchObject({ column });
    expect(linkText(text, link)).toBe(shown);
  });

  it("does not take a call or a manual page reference for a location", () => {
    expect(findTerminalLinks("printf(3) and main(0)")).toEqual([]);
  });
});

describe("terminalPathResolver: the project root", () => {
  const resolve = terminalPathResolver(["main.tex", "chapters/intro.tex"]);

  it("links an absolute path inside the project to the file it names exactly", () => {
    expect(resolve("/Users/me/thesis/main.tex", "/Users/me/thesis")).toBe("main.tex");
    expect(resolve("/Users/me/thesis/chapters/intro.tex", "/Users/me/thesis/")).toBe("chapters/intro.tex");
    expect(resolve("file:///Users/me/thesis/chapters/intro.tex", "/Users/me/thesis")).toBe("chapters/intro.tex");
    expect(resolve("C:\\Users\\Me\\Thesis\\Chapters\\Intro.tex", "c:\\users\\me\\thesis")).toBe("chapters/intro.tex");
  });

  it("keeps absolute paths outside the project, or not exactly a project file, plain", () => {
    expect(resolve("/Users/me/thesis/intro.tex", "/Users/me/thesis")).toBeNull();
    expect(resolve("/Users/me/thesis-old/main.tex", "/Users/me/thesis")).toBeNull();
    expect(resolve("/Users/me/other/main.tex", "/Users/me/thesis")).toBeNull();
    expect(resolve("/Users/me/thesis/../thesis/main.tex", "/Users/me/thesis")).toBeNull();
    expect(resolve("/Users/me/thesis/main.tex")).toBeNull();
    expect(resolve("~/thesis/main.tex", "/Users/me/thesis")).toBeNull();
  });

  it("finds the part of a path under the root", () => {
    expect(pathInsideRoot("/a/b/c.tex", "/a")).toBe("b/c.tex");
    expect(pathInsideRoot("/a", "/a")).toBeNull();
    expect(pathInsideRoot("/ab/c.tex", "/a")).toBeNull();
    expect(pathInsideRoot("file:///C:/Work/My%20Thesis/main.tex", "C:\\Work\\My Thesis")).toBe("main.tex");
    expect(pathInsideRoot("/a/b.tex", "")).toBeNull();
  });
});

describe("isAbsoluteTerminalPath", () => {
  it("tells absolute paths from relative ones", () => {
    expect(isAbsoluteTerminalPath("/tmp/a.py")).toBe(true);
    expect(isAbsoluteTerminalPath("~/a.py")).toBe(true);
    expect(isAbsoluteTerminalPath("D:\\a.py")).toBe(true);
    expect(isAbsoluteTerminalPath("file:/a.py")).toBe(true);
    expect(isAbsoluteTerminalPath("./a.py")).toBe(false);
    expect(isAbsoluteTerminalPath("a/b.py")).toBe(false);
  });
});

describe("safeTerminalUrl", () => {
  it("accepts http and https", () => {
    expect(safeTerminalUrl("https://typst.app/docs")).toBe("https://typst.app/docs");
    expect(safeTerminalUrl("http://localhost:8888/lab")).toBe("http://localhost:8888/lab");
  });

  it.each([
    "javascript:alert(1)",
    "file:///etc/passwd",
    "mailto:someone@example.org",
    "https://user:secret@example.org/",
    "https://example.org/\u0007bell",
    "data:text/html,hi",
    "not a url",
  ])("rejects %j", (url) => {
    expect(safeTerminalUrl(url)).toBeNull();
  });
});
