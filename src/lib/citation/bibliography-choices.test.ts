// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import {
  type BibliographyFiles,
  citationTargets,
  declaredBibliographyFiles,
  keptBibliography,
  latexBibliographyName,
  preferredBibliography,
  rememberBibliography,
  rememberedBibliography,
} from "./bibliography-choices";

afterEach(() => localStorage.clear());

describe("declaredBibliographyFiles", () => {
  it("lists every Typst bibliography file in declaration order", () => {
    const main = [
      '#bibliography("primary.bib", target: selector(cite).before(<part2>))',
      "= Part two <part2>",
      '#bibliography(("secondary.bib", "data/extra.yml"), group: none)',
      '#bibliography("primary.bib")',
    ].join("\n");
    expect(
      declaredBibliographyFiles(
        "typst",
        [{ file: "main.typ", content: main }],
        ["primary.bib", "secondary.bib", "unused.bib"],
        ["data/extra.yml"],
      ),
    ).toEqual(["primary.bib", "secondary.bib", "data/extra.yml"]);
  });

  it("resolves Typst paths against the declaring file and skips missing files", () => {
    const chapter = '#bibliography("../refs/chapter.bib")\n#bibliography("missing.bib")';
    expect(
      declaredBibliographyFiles(
        "typst",
        [
          { file: "main.typ", content: '#bibliography("refs/main.bib")' },
          { file: "chapters/one.typ", content: chapter },
        ],
        ["refs/main.bib", "refs/chapter.bib"],
      ),
    ).toEqual(["refs/main.bib", "refs/chapter.bib"]);
  });

  it("ignores Typst declarations in comments", () => {
    const main = '// #bibliography("old.bib")\n#bibliography("new.bib")';
    expect(declaredBibliographyFiles("typst", [{ file: "main.typ", content: main }], ["old.bib", "new.bib"])).toEqual([
      "new.bib",
    ]);
  });

  it("lists LaTeX bibliography resources", () => {
    const main = [
      String.raw`\addbibresource{papers.bib}`,
      String.raw`% \addbibresource{commented.bib}`,
      String.raw`\bibliography{books,papers}`,
    ].join("\n");
    expect(
      declaredBibliographyFiles("latex", [{ file: "main.tex", content: main }], ["papers.bib", "books.bib", "commented.bib"]),
    ).toEqual(["papers.bib", "books.bib"]);
  });

  it("lists the files a Markdown document names", () => {
    const content = "---\nbibliography: [refs/a.bib, gone.bib, refs/b.bib]\n---\n";
    const files = ["b.bib", "paper/refs/a.bib", "paper/refs/b.bib"];
    expect(declaredBibliographyFiles("markdown", [{ file: "paper/main.md", content }], files)).toEqual([
      "paper/refs/a.bib",
      "paper/refs/b.bib",
    ]);
  });

  it("has nothing to offer for other profiles", () => {
    expect(declaredBibliographyFiles("none", [{ file: "main.txt", content: "a.bib" }], ["a.bib"])).toEqual([]);
  });
});

describe("citationTargets", () => {
  type Sources = Record<string, string>;
  const texts = (sources: Sources) => Object.entries(sources).map(([file, content]) => ({ file, content }));
  const targets = (profile: string, own: Sources, files: Partial<BibliographyFiles> = {}, others: Sources = {}) =>
    citationTargets(profile, { own: texts(own), others: texts(others) }, { bibPaths: [], ...files });
  const target = (...input: Parameters<typeof targets>) => targets(...input)[0].path;

  it.each([
    [String.raw`\bibliography{refs}`, "refs.bib"],
    [String.raw`\bibliography*{refs}`, "refs.bib"],
    [String.raw`\addbibresource{lib/refs.bib}`, "lib/refs.bib"],
    [String.raw`\addbibresource[location=local]{refs.bib}`, "refs.bib"],
    [String.raw`% \bibliography{refs}`, "other.bib"],
    ["no declaration", "other.bib"],
  ])("follows the LaTeX source %j to %s", (content, expected) => {
    expect(target("latex", { "main.tex": content }, { bibPaths: ["other.bib", "lib/refs.bib", "refs.bib"] })).toBe(expected);
  });

  it.each([
    ['#bibliography("lib/refs.bib")', "lib/refs.bib"],
    ['#bibliography("/lib/refs.bib")', "lib/refs.bib"],
    ['#bibliography(("a.yml", "main/b.bib"))', "main/b.bib"],
    ['#bibliography(title: "other", "refs.bib", style: "ieee")', "refs.bib"],
    ['#bibliography(\n  (\n    "lib/refs.bib",\n    "refs.bib",\n  ),\n)', "lib/refs.bib"],
    ['#bibliography(("one.yaml", "a.yml"), style: "apa")', "one.yaml"],
  ])("follows the Typst source %j to %s", (content, expected) => {
    const bibPaths = ["other.bib", "refs.bib", "lib/refs.bib", "main/b.bib"];
    expect(target("typst", { "main.typ": content }, { bibPaths, hayagrivaPaths: ["a.yml", "one.yaml"] })).toBe(expected);
  });

  it("follows Markdown front matter from the document's folder", () => {
    const sources = { "paper/main.md": "---\nbibliography:\n  - refs/a.bib\n  - refs/b.bib\n---\n" };
    const bibPaths = ["other.bib", "refs/a.bib", "paper/refs/a.bib", "paper/refs/b.bib"];
    expect(target("markdown", sources, { bibPaths })).toBe("paper/refs/a.bib");
  });

  it("takes the first file of a list that exists", () => {
    const sources = { "main.tex": String.raw`\bibliography{gone,first, second}` };
    expect(target("latex", sources, { bibPaths: ["second.bib", "first.bib"] })).toBe("first.bib");
  });

  it("finds a declared file that sits in another folder when only one has its name", () => {
    const sources = { "main.typ": '#bibliography("a/refs.bib")' };
    expect(target("typst", sources, { bibPaths: ["b/a/refs.bib", "deep/refs.bib"] })).toBe("b/a/refs.bib");
    expect(target("typst", sources, { bibPaths: ["deep/refs.bib"] })).toBe("deep/refs.bib");
    expect(target("typst", sources, { bibPaths: ["deep/refs.bib", "other/refs.bib"] })).toBe("a/refs.bib");
  });

  it("looks for LaTeX files in the folders the compiler searches", () => {
    const sources = { "paper/main.tex": String.raw`\bibliography{refs}` };
    const bibPaths = ["refs.bib", "paper/refs.bib"];
    expect(target("latex", sources, { bibPaths, folders: () => ["paper", ""] })).toBe("paper/refs.bib");
    expect(target("latex", sources, { bibPaths, folders: () => ["", "paper"] })).toBe("refs.bib");
    expect(target("latex", sources, { folders: () => ["paper", ""] })).toBe("paper/refs.bib");
  });

  describe("when the declared file does not exist yet", () => {
    const missing = { "main.tex": String.raw`\bibliography{refs}` };

    it.each([
      ["latex", missing, "refs.bib"],
      ["latex", { "main.tex": String.raw`\addbibresource{lib/refs.bib}` }, "lib/refs.bib"],
      ["typst", { "chapters/main.typ": '#bibliography("refs.bib")' }, "chapters/refs.bib"],
      ["typst", { "chapters/main.typ": '#bibliography("/refs.bib")' }, "refs.bib"],
      ["markdown", { "paper/main.md": "---\nbibliography: refs.bib\n---\n" }, "paper/refs.bib"],
    ])("plans it for %s %j", (profile, own, expected) => {
      expect(target(profile, own)).toBe(expected);
      expect(target(profile, own, { bibPaths: ["old.bib"] })).toBe(expected);
    });

    it("plans a Typst YAML file only for callers that write one", () => {
      const own = { "chapters/main.typ": '#bibliography("refs.yml")' };
      expect(target("typst", own, { bibPaths: ["old.bib"], hayagrivaPaths: [] })).toBe("chapters/refs.yml");
      expect(target("typst", own, { bibPaths: ["old.bib"] })).toBe("old.bib");
      expect(target("typst", own)).toBe("references.bib");
    });

    it("plans the last name of a list, where abbreviation files come first", () => {
      expect(targets("latex", { "main.tex": String.raw`\bibliography{IEEEabrv,refs}` })).toEqual([
        { path: "refs.bib", missing: "refs.bib" },
        { path: "IEEEabrv.bib", missing: "IEEEabrv.bib" },
        { path: "references.bib" },
      ]);
    });

    it.each([
      ["latex", String.raw`\bibliography{~/library}`],
      ["latex", String.raw`\addbibresource{$HOME/library.bib}`],
      ["latex", String.raw`\bibliography{\bibfolder/refs}`],
      ["latex", String.raw`\bibliography{/etc/refs}`],
      ["typst", '#bibliography("../outside/refs.bib")'],
    ])("never creates %s %j in the project", (profile, content) => {
      expect(target(profile, { main: content })).toBe("references.bib");
      expect(target(profile, { main: content }, { bibPaths: ["safe.bib"] })).toBe("safe.bib");
    });

    it("prefers a file that an included source names and that exists", () => {
      const own = { ...missing, "preamble.tex": String.raw`\addbibresource{library.bib}` };
      expect(target("latex", own, { bibPaths: ["other.bib", "library.bib"] })).toBe("library.bib");
    });
  });

  describe("beside a source no document includes", () => {
    const own = { "main.tex": String.raw`\bibliography{refs}` };
    const draft = { "draft.tex": String.raw`\bibliography{draft}` };

    it("keeps the name the document gives", () => {
      expect(target("latex", own, { bibPaths: ["draft.bib"] }, draft)).toBe("refs.bib");
      expect(target("latex", own, {}, draft)).toBe("refs.bib");
    });

    it("uses its file only when the document names none", () => {
      const plain = { "main.tex": "Text" };
      expect(target("latex", plain, { bibPaths: ["other.bib", "draft.bib"] }, draft)).toBe("draft.bib");
      expect(target("latex", plain, { bibPaths: ["other.bib"] }, draft)).toBe("other.bib");
      expect(target("latex", plain, {}, draft)).toBe("draft.bib");
    });
  });

  it("leaves the files of other documents alone", () => {
    const elsewhere = (path: string) => path.startsWith("letter");
    const files = { bibPaths: ["letter.bib"], elsewhere };
    expect(target("latex", { "main.tex": "Text" }, files)).toBe("references.bib");
    expect(target("latex", { "main.tex": String.raw`\bibliography{x/letter}` }, files)).toBe("x/letter.bib");
    expect(target("latex", { "main.tex": String.raw`\bibliography{letter}` }, files)).toBe("letter.bib");
  });

  describe("with a library linked from outside the folder", () => {
    const files = { bibPaths: ["old.bib"], linkedPaths: ["zotero.bib"] };

    it("points to the library when the document names nothing else", () => {
      const sources = { "main.tex": String.raw`\bibliography{IEEEabrv,zotero}` };
      expect(targets("latex", sources, files)).toEqual([{ path: "zotero.bib" }]);
    });

    it("writes to the file named after it", () => {
      expect(target("latex", { "main.tex": String.raw`\bibliography{zotero,own}` }, files)).toBe("own.bib");
      const biblatex = String.raw`\addbibresource{own.bib}` + String.raw`\addbibresource{zotero.bib}`;
      expect(target("latex", { "main.tex": biblatex }, files)).toBe("own.bib");
    });

    it("never creates a file beside it when the document names none", () => {
      expect(target("latex", { "main.tex": "Text" }, { bibPaths: [], linkedPaths: ["zotero.bib"] })).toBe("zotero.bib");
    });
  });
});

describe("latexBibliographyName", () => {
  const name = (target: string, bibPaths: string[], folders?: string[]) =>
    latexBibliographyName("paper/main.tex", target, { bibPaths, folders: folders && (() => folders) });

  it("names a file in the project folder without climbing out of the document's folder", () => {
    expect(name("references.bib", ["references.bib"], ["paper", ""])).toBe("references.bib");
    expect(name("lib/refs.bib", ["lib/refs.bib"], ["paper", ""])).toBe("lib/refs.bib");
  });

  it("shortens a name beside the document when the compiler reads that file", () => {
    expect(name("paper/refs.bib", ["paper/refs.bib"], ["paper", ""])).toBe("refs.bib");
    expect(name("paper/refs.bib", ["refs.bib", "paper/refs.bib"], ["paper", ""])).toBe("refs.bib");
    expect(name("paper/refs.bib", ["refs.bib", "paper/refs.bib"], ["", "paper"])).toBe("paper/refs.bib");
  });
});

describe("keptBibliography", () => {
  const NAMED = String.raw`\bibliography{refs}`;
  const block = (name: string, entries = "@misc{a,}\n") =>
    [String.raw`\begin{filecontents}{`, name, "}\n", entries, String.raw`\end{filecontents}`, "\n"].join("");
  const kept = (content: string, files: string[] = []) => keptBibliography({ file: "main.tex", content }, files);

  it("finds the block the document cites from", () => {
    const named = String.raw`\addbibresource{papers.bib}`;
    const found = kept(`${block("other.bib")}${block("papers.bib")}${named}`);
    expect(found?.entries).toBe("@misc{a,}\n");
    expect(found?.withEntries("@misc{b,}\n")).toBe(`${block("other.bib")}${block("papers.bib", "@misc{b,}\n")}${named}`);
  });

  it("keeps text that shares the closing line", () => {
    const main = block("refs.bib", "@misc{a,\n} ") + NAMED;
    expect(kept(main)?.withEntries("@misc{b,}\n")).toBe(block("refs.bib", "@misc{b,}\n") + NAMED);
  });

  it.each([
    ["the document keeps none", NAMED],
    ["the document never names it", block("refs.bib")],
    ["its name is commented out", `${block("refs.bib")}% ${NAMED}`],
    ["it is only shown", [String.raw`\begin{verbatim}`, block("refs.bib"), String.raw`\end{verbatim}`, NAMED].join("\n")],
  ])("finds nothing when %s", (_reason, content) => {
    expect(kept(content)).toBeNull();
  });

  it("leaves new entries to a declared file that is on disk", () => {
    const main = block("refs.bib") + String.raw`\bibliography{refs,more}`;
    expect(kept(main)).not.toBeNull();
    expect(kept(main, ["more.bib"])).toBeNull();
  });

  it("finds a filecontents block kept in an included source file", () => {
    const found = keptBibliography(
      [
        { file: "main.tex", content: `${String.raw`\input{preamble}`}\n${NAMED}` },
        { file: "preamble.tex", content: block("refs.bib") },
      ],
      [],
    );
    expect(found?.file).toBe("preamble.tex");
    expect(found?.entries).toBe("@misc{a,}\n");
    expect(found?.withEntries("@misc{b,}\n")).toBe(block("refs.bib", "@misc{b,}\n"));
  });
});

describe("remembered bibliography", () => {
  it("is stored per project", () => {
    expect(rememberedBibliography("p1")).toBeNull();
    rememberBibliography("p1", "secondary.bib");
    rememberBibliography("p2", "other.bib");
    expect(rememberedBibliography("p1")).toBe("secondary.bib");
    expect(rememberedBibliography("p2")).toBe("other.bib");
  });

  it("prefers the remembered file while it is still declared", () => {
    expect(preferredBibliography(["a.bib", "b.bib"], "b.bib")).toBe("b.bib");
    expect(preferredBibliography(["a.bib", "b.bib"], "gone.bib")).toBe("a.bib");
    expect(preferredBibliography(["a.bib"], null)).toBe("a.bib");
    expect(preferredBibliography([], "a.bib")).toBeNull();
  });
});
