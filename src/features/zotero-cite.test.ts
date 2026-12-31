import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ZoteroExportedEntry, ZoteroHit, ZoteroProjectLink } from "@oleafly/backend-port";
import enCollab from "@/i18n/locales/en/collab.json" with { type: "json" };

const mocks = vi.hoisted(() => ({
  exportEntries: vi.fn(),
  links: vi.fn(),
  updateLinks: vi.fn(),
  lookup: vi.fn(),
  items: vi.fn(),
  readFileContent: vi.fn(),
  setContent: vi.fn(),
  saveFile: vi.fn(),
  writeProjectFile: vi.fn(),
  updateFile: vi.fn(),
  rebuildFromDisk: vi.fn(),
  texHasBibliography: vi.fn(),
  remembered: new Map<string, string>(),
  elsewhere: new Set<string>(),
}));

type FileState = { content: string; dirty: boolean };

const files = {
  projectId: "p1" as string | null,
  mainDoc: "main.tex",
  activePath: "main.tex" as string | null,
  files: {} as Record<string, FileState>,
  tree: [] as Array<{ path: string; is_dir: boolean; read_only?: boolean }>,
  engine: {
    id: "latex",
    source_extensions: ["tex"],
    capabilities: { formatting_profile: "latex" },
  },
  setContent: mocks.setContent,
  saveFile: mocks.saveFile,
  writeProjectFile: mocks.writeProjectFile,
};

const index = {
  texts: {} as Record<string, string>,
  compileFolder: "",
  intelligenceState: { data: null as unknown },
  updateFile: mocks.updateFile,
  rebuildFromDisk: mocks.rebuildFromDisk,
};

vi.mock("@/store/files", () => ({ useFilesStore: { getState: () => files } }));
vi.mock("@/store/project-index", () => ({ useIndexStore: { getState: () => index } }));
vi.mock("@/store/settings", () => ({ useSettingsStore: { getState: () => ({ offline: false }) } }));
vi.mock("@/store/folder-access", () => ({
  projectFolderIsReadOnly: () => false,
  readOnlyFolderMessage: () => "read only",
}));
vi.mock("@/lib/tex-root", () => ({
  resolveEffectiveMainDoc: () => ({ mainDoc: files.mainDoc }),
  onlyInOtherDocuments: (_document: string, path: string) => mocks.elsewhere.has(path),
}));
vi.mock("@/lib/citation/bibliography-choices", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/citation/bibliography-choices")>()),
  rememberedBibliography: (projectId: string) => mocks.remembered.get(projectId) ?? null,
  rememberBibliography: (projectId: string, path: string) => mocks.remembered.set(projectId, path),
}));
vi.mock("@/lib/tauri", () => ({
  zoteroLibraryExport: mocks.exportEntries,
  zoteroProjectLinks: mocks.links,
  zoteroUpdateProjectLinks: mocks.updateLinks,
  zoteroLibraryLookup: mocks.lookup,
  zoteroLibraryItems: mocks.items,
  readFileContent: mocks.readFileContent,
  texHasBibliography: mocks.texHasBibliography,
}));

import { entryHash } from "@/lib/zotero/bib-text";
import { useCollabEditorGate } from "@/lib/collab-live-bridge";
import { loadNamespace } from "@/i18n";
import {
  bibliographyFilesByDoi,
  citationKeyForHit,
  ensureZoteroEntries,
  findMissingInZotero,
  loadProjectLinks,
  projectBibliography,
  requestZoteroUpdate,
  resetZoteroCiteForTest,
  staleZoteroEntries,
  latexCiteSources,
  updateZoteroEntries,
} from "./zotero-cite";

function hit(overrides: Partial<ZoteroHit> = {}): ZoteroHit {
  return {
    library: "user",
    itemKey: "SMITH234",
    citationKey: "smithBBT2020",
    keySource: "bbt",
    title: "Deep learning",
    authors: ["Smith"],
    authorCount: 1,
    year: "2020",
    doi: "10.1/smith",
    itemType: "journalArticle",
    dateModified: "2024-01-01T00:00:00Z",
    score: 1,
    ...overrides,
  };
}

function exported(key: string, overrides: Partial<ZoteroExportedEntry> = {}): ZoteroExportedEntry {
  return {
    library: "user",
    itemKey: "SMITH234",
    citationKey: key,
    keySource: "bbt",
    entry: `@article{${key},\n  title = {Deep learning},\n  doi = {10.1/smith}\n}`,
    origin: "betterBibtex",
    dateModified: "2024-01-01T00:00:00Z",
    version: 3,
    doi: "10.1/smith",
    ...overrides,
  };
}

function project(sources: Record<string, string>, open: string[] = [], profile = "latex", main = "main.tex") {
  files.files = Object.fromEntries(
    Object.entries(sources)
      .filter(([path]) => open.includes(path))
      .map(([path, content]) => [path, { content, dirty: false }]),
  );
  files.tree = Object.keys(sources).map((path) => ({ path, is_dir: false }));
  files.mainDoc = main;
  files.activePath = main;
  files.engine = {
    id: profile,
    source_extensions: [main.split(".").pop() ?? "tex"],
    capabilities: { formatting_profile: profile },
  };
  index.texts = { ...sources };
}

let disk: Record<string, string> = {};
let storedLinks: Record<string, ZoteroProjectLink> = {};

beforeEach(() => {
  for (const mock of Object.values(mocks)) if (typeof mock === "function") mock.mockReset();
  mocks.remembered.clear();
  mocks.elsewhere.clear();
  resetZoteroCiteForTest();
  files.projectId = "p1";
  index.intelligenceState = { data: null };
  disk = {};
  storedLinks = {};
  mocks.setContent.mockImplementation((path: string, content: string) => {
    files.files[path] = { content, dirty: true };
    return true;
  });
  mocks.saveFile.mockImplementation(async (path: string) => {
    disk[path] = files.files[path].content;
  });
  mocks.writeProjectFile.mockImplementation(async (_id: string, path: string, content: string) => {
    disk[path] = content;
    if (!files.tree.some((entry) => entry.path === path)) files.tree = [...files.tree, { path, is_dir: false }];
  });
  mocks.updateFile.mockImplementation((path: string, content: string) => {
    index.texts[path] = content;
  });
  mocks.rebuildFromDisk.mockImplementation(async () => {
    Object.assign(index.texts, disk);
  });
  mocks.readFileContent.mockImplementation(async (_id: string, path: string) => disk[path] ?? index.texts[path] ?? "");
  mocks.texHasBibliography.mockResolvedValue(false);
  mocks.links.mockImplementation(async () => ({ ...storedLinks }));
  mocks.updateLinks.mockImplementation(async (_id: string, changes: Record<string, ZoteroProjectLink | null>) => {
    for (const [key, link] of Object.entries(changes)) {
      if (link) storedLinks[key] = link;
      else delete storedLinks[key];
    }
    return { ...storedLinks };
  });
  mocks.exportEntries.mockImplementation(async (refs: { itemKey: string }[]) =>
    refs.map(() => exported("smithBBT2020")),
  );
});

const PLAIN = "\\documentclass{article}\n\\begin{document}\nSee \\cite{smithBBT2020}.\n\\end{document}\n";

describe("adding a Zotero item to the project", () => {
  it("creates references.bib and the bibliography line when the project has neither", async () => {
    project({ "main.tex": PLAIN }, ["main.tex"]);
    const result = await ensureZoteroEntries([{ hit: hit(), key: "smithBBT2020" }]);
    expect(result).toMatchObject({ added: ["smithBBT2020"], reused: [], bibPath: "references.bib" });
    expect(mocks.exportEntries).toHaveBeenCalledWith([{ library: "user", itemKey: "SMITH234" }], "bibtex", false);
    expect(disk["references.bib"]).toBe("@article{smithBBT2020,\n  title = {Deep learning},\n  doi = {10.1/smith}\n}\n");
    expect(files.files["main.tex"].content).toContain("\\bibliographystyle{plain}\n\\bibliography{references}\n\\end{document}");
    expect(mocks.updateFile).toHaveBeenCalledWith("main.tex", expect.stringContaining("\\bibliography{references}"));
    expect(storedLinks.smithBBT2020).toMatchObject({
      library: "user",
      itemKey: "SMITH234",
      bib: "references.bib",
      hash: entryHash(disk["references.bib"]),
    });
  });

  it("appends to the declared biblatex file in place and asks Zotero for biblatex", async () => {
    const main = PLAIN.replace("\\begin{document}", "\\usepackage{biblatex}\n\\addbibresource{refs.bib}\n\\begin{document}");
    const bib = "% keep this comment\n@book{doe2019,\n  title = {Kept}\n}\n";
    project({ "main.tex": main, "refs.bib": bib }, ["main.tex", "refs.bib"]);
    await ensureZoteroEntries([{ hit: hit(), key: "smithBBT2020" }]);
    expect(mocks.exportEntries).toHaveBeenCalledWith(expect.anything(), "biblatex", false);
    expect(mocks.setContent).toHaveBeenCalledWith("refs.bib", `${bib}\n${exported("smithBBT2020").entry}\n`, expect.anything());
    expect(mocks.saveFile).toHaveBeenCalledWith("refs.bib");
    expect(files.files["main.tex"].content).toBe(main);
    expect(mocks.writeProjectFile).not.toHaveBeenCalled();
  });

  describe("whose document keeps its entries in filecontents", () => {
    const kept = (...entries: string[]) =>
      [
        String.raw`\begin{filecontents}{refs.bib}`,
        ...entries,
        String.raw`\end{filecontents}`,
        PLAIN.replace(String.raw`\end{document}`, String.raw`\bibliography{refs}\end{document}`),
      ].join("\n");

    it("adds the entry to the document", async () => {
      project({ "main.tex": kept("@book{doe2019,}") }, ["main.tex"]);
      const result = await ensureZoteroEntries([{ hit: hit(), key: "smithBBT2020" }]);
      expect(result).toMatchObject({ added: ["smithBBT2020"], bibPath: "main.tex" });
      expect(files.files["main.tex"].content).toBe(kept("@book{doe2019,}", "", exported("smithBBT2020").entry));
      expect(storedLinks.smithBBT2020).toMatchObject({ bib: "main.tex" });
      expect(Object.keys(disk)).toEqual(["main.tex"]);
    });

    it("knows the entries that are already there", async () => {
      project({ "main.tex": kept("@article{mine, doi = {10.1/smith}}") }, ["main.tex"]);
      expect(citationKeyForHit(hit())).toBe("mine");
      expect(bibliographyFilesByDoi().get("10.1/smith")).toBe("main.tex");
      const result = await ensureZoteroEntries([{ hit: hit(), key: "mine" }]);
      expect(result).toMatchObject({ added: [], reused: ["mine"] });
      expect(mocks.exportEntries).not.toHaveBeenCalled();
    });

    it("updates an entry in place when it changed in Zotero", async () => {
      const old = exported("smithBBT2020").entry.replace("Deep", "Shallow");
      project({ "main.tex": kept(old) }, ["main.tex"]);
      storedLinks = {
        smithBBT2020: { library: "user", itemKey: "SMITH234", dateModified: "2023", version: 1, hash: entryHash(old), bib: "main.tex" },
      };
      mocks.items.mockResolvedValue([hit()]);
      expect(await requestZoteroUpdate("smithBBT2020", async () => false)).toBe("updated");
      expect(files.files["main.tex"].content).toBe(kept(exported("smithBBT2020").entry));
    });

    it("uses the file once it is on disk", async () => {
      project({ "main.tex": kept("@book{doe2019,}"), "refs.bib": "@book{doe2019,}\n" }, ["main.tex"]);
      const result = await ensureZoteroEntries([{ hit: hit(), key: "smithBBT2020" }]);
      expect(result).toMatchObject({ bibPath: "refs.bib" });
      expect(files.files["main.tex"].content).toBe(kept("@book{doe2019,}"));
    });
  });

  it("adds nothing when the open bibliography stops taking edits", async () => {
    const bib = "@book{doe2019,\n  title = {Kept}\n}\n";
    project({ "main.tex": PLAIN.replace("\\end{document}", "\\bibliography{refs}\n\\end{document}"), "refs.bib": bib }, ["main.tex", "refs.bib"]);
    mocks.setContent.mockReturnValue(false);
    await expect(ensureZoteroEntries([{ hit: hit(), key: "smithBBT2020" }])).rejects.toThrow("refs.bib links to a file outside this folder");
    expect(mocks.saveFile).not.toHaveBeenCalled();
    expect(storedLinks).toEqual({});
  });

  it("never adds a key that is already in the .bib", async () => {
    project({ "main.tex": PLAIN.replace("\\end{document}", "\\bibliography{refs}\n\\end{document}"), "refs.bib": "@article{smithBBT2020,\n title={Mine}\n}\n" }, ["main.tex"]);
    const result = await ensureZoteroEntries([{ hit: hit(), key: "smithBBT2020" }]);
    expect(result).toMatchObject({ added: [], reused: ["smithBBT2020"] });
    expect(mocks.exportEntries).not.toHaveBeenCalled();
    expect(mocks.writeProjectFile).not.toHaveBeenCalled();
    expect(storedLinks.smithBBT2020).toMatchObject({ itemKey: "SMITH234", hash: "" });
  });

  it("never adds the same paper twice under another key", async () => {
    project({ "main.tex": PLAIN.replace("\\end{document}", "\\bibliography{refs}\n\\end{document}"), "refs.bib": "@article{smith2020old,\n doi = {https://doi.org/10.1/SMITH}\n}\n" }, ["main.tex"]);
    expect(citationKeyForHit(hit())).toBe("smith2020old");
    const result = await ensureZoteroEntries([{ hit: hit(), key: "smith2020old" }]);
    expect(result).toMatchObject({ added: [], reused: ["smith2020old"] });
    expect(mocks.exportEntries).not.toHaveBeenCalled();
  });

  it("keeps a generated key clear of keys other papers already use", async () => {
    project({ "refs.bib": "@book{diestel2001graph,\n title={Another}\n}\n", "main.tex": PLAIN }, []);
    storedLinks = { diestel2001graph: { library: "user", itemKey: "OTHER234", dateModified: "", version: 1, hash: "", bib: "refs.bib" } };
    await loadProjectLinks("p1");
    const generated = hit({ itemKey: "GEN23456", citationKey: "diestel2001graph", keySource: "generated", doi: undefined });
    expect(citationKeyForHit(generated)).toBe("diestel2001grapha");
    expect(projectBibliography().keys.has("diestel2001graph")).toBe(true);
  });

  it("reuses the key already cited when Better BibTeX renamed the item", async () => {
    project({ "refs.bib": "@article{smithOld2020,\n title={Deep}\n}\n", "main.tex": PLAIN }, []);
    storedLinks = { smithOld2020: { library: "user", itemKey: "SMITH234", dateModified: "", version: 1, hash: "x", bib: "refs.bib" } };
    await loadProjectLinks("p1");
    expect(citationKeyForHit(hit({ citationKey: "smithNew2020", doi: undefined }))).toBe("smithOld2020");
    expect(citationKeyForHit(hit({ citationKey: "smithNew2020", doi: undefined, aliases: ["smithOld2020"] }))).toBe("smithOld2020");
  });

  it("adds #bibliography to a Typst document", async () => {
    project({ "main.typ": "= Intro\nSee @smithBBT2020.\n" }, ["main.typ"], "typst", "main.typ");
    await ensureZoteroEntries([{ hit: hit(), key: "smithBBT2020" }]);
    expect(mocks.exportEntries).toHaveBeenCalledWith(expect.anything(), "biblatex", false);
    expect(files.files["main.typ"].content).toBe('= Intro\nSee @smithBBT2020.\n\n#bibliography("references.bib")\n');
  });

  it("adds bibliography to Markdown front matter", async () => {
    project({ "paper.md": "---\ntitle: Paper\n---\n\nSee [@smithBBT2020].\n" }, ["paper.md"], "markdown", "paper.md");
    await ensureZoteroEntries([{ hit: hit(), key: "smithBBT2020" }]);
    expect(files.files["paper.md"].content).toBe('---\ntitle: Paper\nbibliography: "references.bib"\n---\n\nSee [@smithBBT2020].\n');
    expect(disk["references.bib"]).toContain("@article{smithBBT2020,");
  });

  it("appends a Hayagriva entry after one blank line in a declared .yml file", async () => {
    const yml = "doe2019:\n  type: book\n  title: Kept\n\n\n";
    project({ "main.typ": '#bibliography("refs.yml")\n= Intro\n', "refs.yml": yml }, ["main.typ", "refs.yml"], "typst", "main.typ");
    const result = await ensureZoteroEntries([{ hit: hit(), key: "smithBBT2020" }]);
    expect(result).toMatchObject({ added: ["smithBBT2020"], bibPath: "refs.yml" });
    const written = files.files["refs.yml"].content;
    expect(written.startsWith("doe2019:\n  type: book\n  title: Kept\n\nsmithBBT2020:")).toBe(true);
    expect(written.endsWith("\n")).toBe(true);
    expect(written.endsWith("\n\n")).toBe(false);
  });

  it("starts an empty .yml file with the Hayagriva entry itself", async () => {
    project({ "main.typ": '#bibliography("refs.yml")\n= Intro\n', "refs.yml": "  \n" }, ["main.typ", "refs.yml"], "typst", "main.typ");
    await ensureZoteroEntries([{ hit: hit(), key: "smithBBT2020" }]);
    expect(files.files["refs.yml"].content.startsWith("smithBBT2020:")).toBe(true);
  });

  it("asks once which bibliography receives entries when there are several", async () => {
    const main = PLAIN.replace("\\end{document}", "\\bibliography{a,b}\n\\end{document}");
    project({ "main.tex": main, "a.bib": "", "b.bib": "" }, ["main.tex"]);
    const choose = vi.fn(async (choices: readonly string[]) => choices[1]);
    const first = await ensureZoteroEntries([{ hit: hit(), key: "smithBBT2020" }], { chooseBibliography: choose });
    expect(choose).toHaveBeenCalledWith(["a.bib", "b.bib"]);
    expect(first.bibPath).toBe("b.bib");
    const second = await ensureZoteroEntries(
      [{ hit: hit({ itemKey: "DOE23456", citationKey: "doe2019", doi: undefined }), key: "doe2019" }],
      { chooseBibliography: choose },
    );
    expect(choose).toHaveBeenCalledTimes(1);
    expect(second.bibPath).toBe("b.bib");
  });
});

describe("which bibliography a Zotero item goes to", () => {
  const item = { hit: hit(), key: "smithBBT2020" };
  const entry = `${exported("smithBBT2020").entry}\n`;
  const citing = (names: string) =>
    PLAIN.replace(String.raw`\end{document}`, `\\bibliography{${names}}\n\\end{document}`);
  const open = (sources: Record<string, string>, main = Object.keys(sources)[0]) =>
    project(sources, [main], { md: "markdown", typ: "typst" }[main.split(".")[1]] ?? "latex", main);
  const add = async (options?: Parameters<typeof ensureZoteroEntries>[1]) => {
    const { added, bibPath } = await ensureZoteroEntries([item], options);
    return { added, bibPath, written: Object.keys(disk) };
  };
  const wrote = (path: string) => ({ added: [item.key], bibPath: path, written: [path] });

  it.each<[string, Record<string, string>, string]>([
    ["the document names", { "main.tex": citing("refs") }, "refs.bib"],
    ["it names beside another .bib", { "main.tex": citing("refs"), "old.bib": "" }, "refs.bib"],
    [
      "its preamble file names",
      { "main.tex": `\\input{preamble}\n${PLAIN}`, "preamble.tex": String.raw`\addbibresource{refs.bib}` },
      "refs.bib",
    ],
    ["a Typst document in a folder names", { "paper/main.typ": '#bibliography("refs.bib")' }, "paper/refs.bib"],
    ["the front matter names", { "main.md": "---\nbibliography: refs.bib\n---\n" }, "refs.bib"],
  ])("creates the file %s", async (_case, sources, expected) => {
    open(sources);
    expect(await add()).toEqual(wrote(expected));
  });

  it("takes the file beside the document first, as LaTeX does", async () => {
    open({ "paper/main.tex": citing("refs"), "refs.bib": "", "paper/refs.bib": "" });
    expect(await add()).toEqual(wrote("paper/refs.bib"));
  });

  it("keeps what is on disk when the file tree does not list the file yet", async () => {
    open({ "main.tex": citing("refs") });
    disk = { "refs.bib": "@book{doe2019,}\n" };
    await add();
    expect(disk["refs.bib"]).toBe(`@book{doe2019,}\n\n${entry}`);
  });

  it("follows the .bib the paper was picked from", async () => {
    open({ "main.tex": citing("first,second"), "first.bib": "", "second.bib": "", "extra.bib": "" });
    mocks.remembered.set("p1", "first.bib");
    expect(await add({ bibliography: "extra.bib" })).toEqual(wrote("extra.bib"));
    expect(mocks.remembered.get("p1")).toBe("first.bib");
  });

  it.each([
    ["paper/main.tex", String.raw`\bibliography{references}`],
    ["paper/main.typ", '#bibliography("../references.bib")'],
  ])("names a file above %s the way its compiler finds it", async (main, declaration) => {
    open({ [main]: "", "references.bib": "" });
    await add();
    expect(files.files[main].content).toContain(declaration);
  });

  it("adds no second bibliography when an included Typst file has one", async () => {
    open({ "main.typ": '#include "back.typ"', "back.typ": '#bibliography("refs.bib")', "refs.bib": "" });
    expect(await add()).toEqual(wrote("refs.bib"));
  });

  it("does not add a paper that is already in the Typst .yml file", async () => {
    const yml = 'smithBBT2020:\n  type: article\n  title: Deep learning\n  serial-number:\n    doi: "10.1/smith"\n';
    open({ "main.typ": '#bibliography("refs.yml")', "refs.yml": yml });
    expect(await add()).toEqual({ added: [], bibPath: "refs.yml", written: [] });
  });

  it.each<[string, Record<string, string>]>([
    ["its entry was taken out of the file", { "refs.bib": "@book{doe2019,}\n" }],
    ["the file was deleted", {}],
  ])("adds a paper again after %s", async (_case, bibliography) => {
    const start = () => {
      open({ "main.tex": citing("refs"), ...bibliography });
      disk = { ...bibliography };
    };
    start();
    expect(await add()).toEqual(wrote("refs.bib"));
    const cited = disk["refs.bib"];
    start();
    expect(projectBibliography().keys.has(item.key)).toBe(false);
    expect(await add()).toEqual(wrote("refs.bib"));
    expect(disk["refs.bib"]).toBe(cited);
  });

  it("keeps what another program wrote to the file a moment ago", async () => {
    open({ "main.tex": citing("refs"), "refs.bib": "" });
    disk = { "refs.bib": "@book{doe2019,}\n" };
    await add();
    expect(disk["refs.bib"]).toBe(`@book{doe2019,}\n\n${entry}`);
  });

  it("does not add a paper that another program added a moment ago", async () => {
    open({ "main.tex": citing("refs"), "refs.bib": "" });
    disk = { "refs.bib": entry };
    expect(await add()).toEqual({ added: [], bibPath: "refs.bib", written: ["refs.bib"] });
    expect(disk["refs.bib"]).toBe(entry);
  });

  it("adds a paper once when it is cited twice in a row", async () => {
    open({ "main.tex": citing("refs") });
    const [first, second] = await Promise.all([ensureZoteroEntries([item]), ensureZoteroEntries([item])]);
    expect([first.added, second.reused]).toEqual([[item.key], [item.key]]);
    expect(disk["refs.bib"]).toBe(entry);
  });

  describe("in a folder with another document", () => {
    beforeEach(() => {
      for (const path of ["letter.tex", "letter.bib"]) mocks.elsewhere.add(path);
    });

    it("ignores the choice made for the other one", async () => {
      open({ "thesis.tex": citing("refs"), "letter.tex": citing("letter"), "letter.bib": "", "refs.bib": "" });
      mocks.remembered.set("p1", "letter.bib");
      expect(await add()).toEqual(wrote("refs.bib"));
    });

    it("adds a paper that only the other one has", async () => {
      open({ "thesis.tex": citing("refs"), "letter.tex": citing("letter"), "letter.bib": entry, "refs.bib": "" });
      expect(await add()).toEqual(wrote("refs.bib"));
    });

    it("gives a document without a bibliography its own", async () => {
      open({ "thesis.tex": PLAIN, "letter.tex": citing("letter"), "letter.bib": "" });
      expect(await add()).toMatchObject({ bibPath: "references.bib" });
      expect(files.files["thesis.tex"].content).toContain(String.raw`\bibliography{references}`);
    });

    it("stays with the document that was cited when the other one is opened meanwhile", async () => {
      open({ "thesis.tex": PLAIN, "letter.tex": PLAIN });
      mocks.exportEntries.mockImplementationOnce(async () => {
        files.mainDoc = "letter.tex";
        return [exported(item.key)];
      });
      await add();
      expect(files.files["thesis.tex"].content).toContain(String.raw`\bibliography{references}`);
      expect(disk).not.toHaveProperty(["letter.tex"]);
    });
  });

  it("writes nothing when the document's own entries are gone by the time Zotero answers", async () => {
    const own = `\\begin{filecontents}{refs.bib}\n\\end{filecontents}\n${citing("refs")}`;
    open({ "main.tex": own });
    mocks.exportEntries.mockImplementationOnce(async () => {
      files.files["main.tex"] = { content: citing("refs"), dirty: true };
      return [exported(item.key)];
    });
    await expect(add()).rejects.toThrow("main.tex");
    expect(disk).toEqual({});
  });

  it("adds nothing to a project opened while it waited", async () => {
    open({ "main.tex": citing("refs") });
    const waiting = ensureZoteroEntries([item]);
    files.projectId = "p2";
    expect(await waiting).toMatchObject({ added: [], error: expect.any(String) });
    expect(disk).toEqual({});
  });
});

describe("keys cited but missing from the .bib", () => {
  it("finds them in Zotero, including former Better BibTeX keys, and lists the rest", async () => {
    project({ "main.tex": PLAIN, "refs.bib": "@article{dup,\n doi = {10.9/dup}\n}\n" }, []);
    index.intelligenceState = {
      data: {
        uses: [
          { kind: "citation", name: "smithBBT2020", resolution: "unresolved" },
          { kind: "citation", name: "smithBBT2020", resolution: "unresolved" },
          { kind: "citation", name: "oldKey", resolution: "unresolved" },
          { kind: "citation", name: "nothere", resolution: "unresolved" },
          { kind: "citation", name: "samePaper", resolution: "unresolved" },
          { kind: "citation", name: "fine", resolution: "resolved" },
          { kind: "reference", name: "fig:x", resolution: "unresolved" },
        ],
      },
    };
    mocks.lookup.mockResolvedValue([
      hit(),
      hit({ itemKey: "OLD23456", citationKey: "newKey", aliases: ["oldKey"], doi: undefined }),
      null,
      hit({ itemKey: "DUP23456", citationKey: "samePaper", doi: "10.9/dup" }),
    ]);
    const report = await findMissingInZotero();
    expect(mocks.lookup).toHaveBeenCalledWith(["smithBBT2020", "oldKey", "nothere", "samePaper"]);
    expect(report.found.map((pick) => [pick.key, pick.hit.itemKey])).toEqual([
      ["smithBBT2020", "SMITH234"],
      ["oldKey", "OLD23456"],
    ]);
    expect(report.missing).toEqual(["nothere"]);
    expect(report.duplicates).toEqual([{ key: "samePaper", existing: "dup" }]);
  });
});

describe("updating an entry that changed in Zotero", () => {
  const original = "@article{smithBBT2020,\n  title = {Deep learning},\n  doi = {10.1/smith}\n}";

  function linked(bib: string) {
    project({ "main.tex": PLAIN.replace("\\end{document}", "\\bibliography{refs}\n\\end{document}"), "refs.bib": bib }, ["refs.bib"]);
    storedLinks = {
      smithBBT2020: {
        library: "user",
        itemKey: "SMITH234",
        dateModified: "2024-01-01T00:00:00Z",
        version: 3,
        hash: entryHash(original),
        bib: "refs.bib",
      },
    };
    mocks.items.mockResolvedValue([hit({ dateModified: "2024-02-01T00:00:00Z" })]);
    mocks.exportEntries.mockResolvedValue([
      exported("smithBBT2020", {
        entry: "@article{smithBBT2020,\n  title = {Deep learning, revised},\n  doi = {10.1/smith}\n}",
        dateModified: "2024-02-01T00:00:00Z",
      }),
    ]);
  }

  it("updates an untouched entry in one click without asking", async () => {
    linked(`% top\n${original}\n\n@book{other,\n title={x}\n}\n`);
    const stale = await staleZoteroEntries();
    expect(stale).toMatchObject([{ key: "smithBBT2020", handEdited: false, bib: "refs.bib" }]);
    const confirm = vi.fn(async () => true);
    await expect(requestZoteroUpdate("smithBBT2020", confirm)).resolves.toBe("updated");
    expect(confirm).not.toHaveBeenCalled();
    expect(files.files["refs.bib"].content).toBe(
      "% top\n@article{smithBBT2020,\n  title = {Deep learning, revised},\n  doi = {10.1/smith}\n}\n\n@book{other,\n title={x}\n}\n",
    );
    expect(storedLinks.smithBBT2020.dateModified).toBe("2024-02-01T00:00:00Z");
    expect(storedLinks.smithBBT2020.hash).toBe(entryHash("@article{smithBBT2020,\n  title = {Deep learning, revised},\n  doi = {10.1/smith}\n}"));
  });

  it("asks first when the entry was edited by hand, and keeps it when the user says no", async () => {
    const edited = original.replace("Deep learning", "Deep learning (my note)");
    linked(`${edited}\n`);
    const decline = vi.fn(async () => false);
    await expect(requestZoteroUpdate("smithBBT2020", decline)).resolves.toBe("declined");
    expect(decline).toHaveBeenCalledWith([expect.objectContaining({ key: "smithBBT2020", handEdited: true })]);
    expect(mocks.setContent).not.toHaveBeenCalled();
    const accept = vi.fn(async () => true);
    await expect(requestZoteroUpdate("smithBBT2020", accept)).resolves.toBe("updated");
    expect(files.files["refs.bib"].content).toContain("Deep learning, revised");
  });

  it("updates several bibliographies one after another and stops at the first failure", async () => {
    const jones = "@article{jones2021,\n  title = {Graphs}\n}";
    project({ "main.tex": PLAIN, "refs.bib": `${original}\n`, "more.bib": `${jones}\n` }, ["refs.bib", "more.bib"]);
    const link = (itemKey: string, bib: string): ZoteroProjectLink => ({
      library: "user",
      itemKey,
      dateModified: "2024-01-01T00:00:00Z",
      version: 3,
      hash: "",
      bib,
    });
    const stale = [
      { key: "smithBBT2020", bib: "refs.bib", hit: hit(), link: link("SMITH234", "refs.bib"), handEdited: false },
      {
        key: "jones2021",
        bib: "more.bib",
        hit: hit({ itemKey: "JONES567", citationKey: "jones2021" }),
        link: link("JONES567", "more.bib"),
        handEdited: false,
      },
    ];
    const calls: string[] = [];
    mocks.exportEntries.mockImplementation(async (refs: { itemKey: string }[]) => {
      calls.push(`export ${refs.map((ref) => ref.itemKey).join(",")}`);
      return refs.map((ref) =>
        exported(ref.itemKey === "JONES567" ? "jones2021" : "smithBBT2020", {
          itemKey: ref.itemKey,
          entry: `@article{x,\n  title = {${ref.itemKey} revised}\n}`,
        }),
      );
    });
    mocks.saveFile.mockImplementation(async (path: string) => {
      calls.push(`save ${path}`);
      disk[path] = files.files[path].content;
    });
    await expect(updateZoteroEntries(stale)).resolves.toEqual({ updated: ["smithBBT2020", "jones2021"] });
    expect(calls).toEqual(["export SMITH234", "save refs.bib", "export JONES567", "save more.bib"]);
    expect(disk["refs.bib"]).toContain("@article{smithBBT2020,\n  title = {SMITH234 revised}");
    expect(disk["more.bib"]).toContain("@article{jones2021,\n  title = {JONES567 revised}");
    expect(Object.keys(storedLinks).sort()).toEqual(["jones2021", "smithBBT2020"]);

    calls.length = 0;
    mocks.updateLinks.mockClear();
    mocks.exportEntries.mockImplementationOnce(async () => {
      calls.push("export failed");
      throw new Error("Zotero closed");
    });
    await expect(updateZoteroEntries(stale)).rejects.toThrow("Zotero closed");
    expect(calls).toEqual(["export failed"]);
    expect(mocks.updateLinks).not.toHaveBeenCalled();
  });

  it("reports nothing to update when Zotero has not changed", async () => {
    linked(`${original}\n`);
    mocks.items.mockResolvedValue([hit()]);
    await expect(staleZoteroEntries()).resolves.toEqual([]);
    await expect(requestZoteroUpdate("smithBBT2020", async () => true)).resolves.toBe("current");
  });

  it("updates only inside filecontents when a linked bibliography lives in a .tex file", async () => {
    const tex = [
      String.raw`\begin{verbatim}`,
      "@article{smithBBT2020,\n  title = {Example only}\n}",
      String.raw`\end{verbatim}`,
      String.raw`\begin{filecontents}{refs.bib}`,
      original,
      String.raw`\end{filecontents}`,
      PLAIN.replace("\\end{document}", "\\bibliography{refs}\n\\end{document}"),
    ].join("\n");
    project({ "main.tex": tex }, ["main.tex"]);
    storedLinks.smithBBT2020 = {
      library: "user",
      itemKey: "SMITH234",
      dateModified: "2024-01-01T00:00:00Z",
      version: 3,
      hash: entryHash(original),
      bib: "main.tex",
    };
    mocks.items.mockResolvedValue([hit({ dateModified: "2024-02-01T00:00:00Z" })]);
    mocks.exportEntries.mockResolvedValue([
      exported("smithBBT2020", {
        entry: "@article{smithBBT2020,\n  title = {Deep learning, revised},\n  doi = {10.1/smith}\n}",
        dateModified: "2024-02-01T00:00:00Z",
      }),
    ]);
    const stale = await staleZoteroEntries();
    expect(stale).toMatchObject([{ key: "smithBBT2020", handEdited: false, bib: "main.tex" }]);
    await expect(requestZoteroUpdate("smithBBT2020", vi.fn(async () => false))).resolves.toBe("updated");
    expect(files.files["main.tex"].content).toContain("title = {Example only}");
    expect(files.files["main.tex"].content).toContain("title = {Deep learning, revised}");
  });
});

describe("latexCiteSources", () => {
  beforeEach(() => {
    index.texts = { "main.tex": "\\citep{a}", "notes.md": "@b" };
  });

  it("keeps the current text when it already cites, with any cite command", () => {
    for (const text of ["\\cite{a}", "\\nocite{*}", "\\citeauthor[p.~2]{a}", "\\parencite* {a}"]) {
      expect(latexCiteSources(text)).toEqual([text]);
    }
  });

  it("falls back to the project's LaTeX sources when the current text does not cite", () => {
    expect(latexCiteSources("\\section{Intro}")).toEqual(["\\section{Intro}", "\\citep{a}"]);
  });

  it("stays fast on a long run of cite letters with no argument", () => {
    const text = `\\${"cite".repeat(25_000)}`;
    const started = performance.now();
    latexCiteSources(text);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("adding a Zotero item to a live shared project", () => {
  beforeAll(async () => {
    await loadNamespace("collab");
  });

  it("tells a viewer once that the project can only be viewed, and leaves the open bibliography alone", async () => {
    useCollabEditorGate.setState({ projectId: "p1", viewer: true, connecting: false });
    try {
      const main = PLAIN.replace("\\end{document}", "\\bibliography{refs}\n\\end{document}");
      const bib = "@book{doe2019,\n  title = {Kept}\n}\n";
      project({ "main.tex": main, "refs.bib": bib }, ["main.tex", "refs.bib"]);
      await expect(ensureZoteroEntries([{ hit: hit(), key: "smithBBT2020" }])).rejects.toThrow(
        enCollab.access.viewOnly,
      );
      expect(mocks.setContent).not.toHaveBeenCalled();
      expect(mocks.writeProjectFile).not.toHaveBeenCalled();
      expect(files.files["refs.bib"].content).toBe(bib);
    } finally {
      useCollabEditorGate.setState({ projectId: null, viewer: false, connecting: false });
    }
  });

  it("merges the entry into a closed bibliography from the text it read", async () => {
    useCollabEditorGate.setState({ projectId: "p1", viewer: false, connecting: false });
    try {
      const main = PLAIN.replace("\\end{document}", "\\bibliography{refs}\n\\end{document}");
      const bib = "@book{doe2019,\n  title = {Kept}\n}\n";
      project({ "main.tex": main, "refs.bib": bib }, ["main.tex"]);
      disk["refs.bib"] = bib;
      await ensureZoteroEntries([{ hit: hit(), key: "smithBBT2020" }]);
      expect(mocks.writeProjectFile).toHaveBeenCalledWith(
        "p1",
        "refs.bib",
        expect.stringContaining("@article{smithBBT2020"),
        { base: bib },
      );
    } finally {
      useCollabEditorGate.setState({ projectId: null, viewer: false, connecting: false });
    }
  });
});
