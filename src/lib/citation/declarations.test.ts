import { describe, expect, it } from "vitest";
import { ensureMarkdownBibliography, ensureTypstBibliography, markdownBibliographyPaths } from "./declarations";

describe("ensureTypstBibliography", () => {
  it("adds the official bibliography declaration exactly once", () => {
    const once = ensureTypstBibliography("= Paper\n", "references.bib");
    expect(once).toContain('#bibliography("references.bib")');
    expect(ensureTypstBibliography(once, "other.bib")).toBe(once);
  });

  it.each([
    '#bibliography(("a.bib", "b.yml"))\n',
    '#bibliography(\n  "refs.yml",\n  title: [References],\n  style: "apa",\n)\n',
    '#bibliography("refs.bib", full: true)\n',
    '#show: paper.with(bibliography: bibliography("refs.bib"))\n',
  ])("does not add a second call next to %j", (source) => {
    expect(ensureTypstBibliography(`= Paper\n\n${source}`, "other.bib")).toBe(`= Paper\n\n${source}`);
  });

  it("adds a declaration when the only call is commented out or a set rule", () => {
    for (const source of ['// #bibliography("old.bib")\n', '#set bibliography(style: "apa")\n']) {
      expect(ensureTypstBibliography(source, "refs.yml")).toBe(`${source.trimEnd()}\n\n#bibliography("refs.yml")\n`);
    }
  });
});

describe("ensureMarkdownBibliography", () => {
  it("creates YAML metadata exactly once", () => {
    const once = ensureMarkdownBibliography("# Paper\n", "references.bib");
    expect(once).toBe('---\nbibliography: "references.bib"\n---\n\n# Paper\n');
    expect(ensureMarkdownBibliography(once, "other.bib")).toBe(once);
  });

  it("adds bibliography to existing front matter without replacing metadata", () => {
    const source = "---\ntitle: Paper\n---\n\nText\n";
    expect(ensureMarkdownBibliography(source, "refs/library.bib")).toBe(
      '---\ntitle: Paper\nbibliography: "refs/library.bib"\n---\n\nText\n',
    );
  });
});

describe("markdownBibliographyPaths", () => {
  const markdown = (front: string) => `---\n${front}\n---\n\nBody\n`;

  it("reads a single quoted path", () => {
    expect(markdownBibliographyPaths(markdown('title: Paper\nbibliography: "refs/library.bib"'))).toEqual(["refs/library.bib"]);
  });

  it("reads a block list, indented or not", () => {
    const lists = ["bibliography:\n  - 'refs/a.bib'\n  - b.bib", "bibliography:\n- refs/a.bib\n- b.bib"];
    for (const list of lists) expect(markdownBibliographyPaths(markdown(list))).toEqual(["refs/a.bib", "b.bib"]);
  });

  it("reads an inline YAML list", () => {
    expect(markdownBibliographyPaths(markdown('bibliography: [a.bib, "refs/b.bib"]'))).toEqual([
      "a.bib",
      "refs/b.bib",
    ]);
  });

  it("drops entries the inline list cannot quote", () => {
    expect(markdownBibliographyPaths(markdown("bibliography: [ , a.bib]"))).toEqual(["a.bib"]);
  });

  it("stops a block list at the next unindented key", () => {
    const source = markdown("bibliography:\n  - first.bib\ntitle: Paper\n  - never.bib");
    expect(markdownBibliographyPaths(source)).toEqual(["first.bib"]);
  });

  it("ignores a double-quoted scalar that is not valid JSON", () => {
    expect(markdownBibliographyPaths(markdown('bibliography: "refs\\qbroken.bib"'))).toEqual([]);
  });

  it("strips a trailing comment from a scalar", () => {
    expect(markdownBibliographyPaths(markdown("bibliography: refs.bib # the library"))).toEqual([
      "refs.bib",
    ]);
  });

  it("trims a block list item and keeps its inner spacing", () => {
    const source = markdown(
      "bibliography:\n  -   refs/my library.bib   \n  -\t'quoted one.bib'\t\n  -   \n  - last.bib",
    );
    expect(markdownBibliographyPaths(source)).toEqual([
      "refs/my library.bib",
      "quoted one.bib",
      "last.bib",
    ]);
  });

  it("returns nothing without front matter or a bibliography key", () => {
    expect(markdownBibliographyPaths("# Paper\n")).toEqual([]);
    expect(markdownBibliographyPaths(markdown("title: Paper"))).toEqual([]);
  });

  it("reads a block list from a file saved with CRLF endings", () => {
    const source = "---\r\nbibliography:\r\n  - refs/a.bib\r\n  -   b.bib  \r\n---\r\n\r\nBody\r\n";
    expect(markdownBibliographyPaths(source)).toEqual(["refs/a.bib", "b.bib"]);
  });

  it("skips a block list item that carries a stray carriage return", () => {
    const source = markdown("bibliography:\n  - good.bib\n  - bro\rken.bib\n  - after.bib");
    expect(markdownBibliographyPaths(source)).toEqual(["good.bib", "after.bib"]);
  });
});
