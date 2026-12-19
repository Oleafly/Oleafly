import { EditorState } from "@codemirror/state";
import enCollab from "@/i18n/locales/en/collab.json" with { type: "json" };
import enCore from "@/i18n/locales/en/core.json" with { type: "json" };
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ParsedBib } from "@/lib/citation/types";

const mocks = vi.hoisted(() => ({
  readFileContent: vi.fn(),
  writeFileContent: vi.fn(),
  fetchDoiBibtex: vi.fn(),
  fetchArxiv: vi.fn(),
  crossrefSearch: vi.fn(),
  getEditorView: vi.fn(),
  insertAtCursor: vi.fn(),
  rebuildFromDisk: vi.fn(),
  setContent: vi.fn(),
  saveFile: vi.fn(),
  writeProjectFile: vi.fn(),
  refreshTree: vi.fn(),
}));

type FileEntry = { content: string };

const filesState = {
  projectId: "project-1" as string | null,
  mainDoc: "paper.md",
  activePath: "paper.md" as string | null,
  files: {} as Record<string, FileEntry>,
  tree: [] as Array<{ path: string; is_dir: boolean }>,
  engine: {
    source_extensions: ["md"],
    capabilities: { formatting_profile: "markdown" },
  },
  setContent: mocks.setContent,
  saveFile: mocks.saveFile,
  writeProjectFile: mocks.writeProjectFile,
  refreshTree: mocks.refreshTree,
};

vi.mock("@/store/files", () => ({
  useFilesStore: { getState: () => ({ ...filesState }) },
}));

vi.mock("@/store/settings", () => ({
  useSettingsStore: { getState: () => ({ offline: false }) },
}));

vi.mock("@/store/project-index", () => ({
  useIndexStore: {
    getState: () => ({ index: null, rebuildFromDisk: mocks.rebuildFromDisk }),
  },
}));

vi.mock("@/components/editor/cm/controller", () => ({
  getEditorView: mocks.getEditorView,
  insertAtCursor: mocks.insertAtCursor,
}));

vi.mock("@/lib/tauri", () => ({
  readFileContent: mocks.readFileContent,
  writeFileContent: mocks.writeFileContent,
  fetchDoiBibtex: mocks.fetchDoiBibtex,
  fetchArxiv: mocks.fetchArxiv,
  crossrefSearch: mocks.crossrefSearch,
}));

import {
  addCitation,
  addCitations,
  markdownBibliographyPaths,
  parseCitationFile,
  selectCitationBibliography,
  suggestedCiteKey,
  validCiteKey,
} from "./citation";
import { resolveBibliographyPath } from "@oleafly/latex";
import { hayagrivaEntries } from "@/lib/citation/hayagriva";
import { useFolderAccessStore } from "@/store/folder-access";
import { useCollabEditorGate } from "@/lib/collab-live-bridge";
import { loadNamespace } from "@/i18n";

const BIBTEX = "@article{placeholder,\n  title = {Edge Sensing},\n  author = {Ada Lovelace},\n  year = {2024}\n}";

function markdown(front: string): string {
  return `---\n${front}\n---\n\nBody\n`;
}

let nextGeneration = 0;
let rememberedGeneration = 0;
let pendingTreePaths: string[] = [];
let refreshCompletions = 0;
let treePathsAtRebuild: string[] = [];
let refreshStateAtRebuild = { started: 0, completed: 0 };

beforeEach(() => {
  for (const fn of Object.values(mocks)) fn.mockReset();
  nextGeneration = 9;
  rememberedGeneration = 3;
  pendingTreePaths = [];
  refreshCompletions = 0;
  treePathsAtRebuild = [];
  refreshStateAtRebuild = { started: 0, completed: 0 };
  mocks.saveFile.mockResolvedValue(undefined);
  mocks.writeFileContent.mockImplementation(async (_id: string, path: string) => ({
    path,
    generation: nextGeneration++,
  }));
  mocks.refreshTree.mockImplementation(async () => {
    for (const path of pendingTreePaths.splice(0)) {
      if (!filesState.tree.some((entry) => entry.path === path)) {
        filesState.tree = [...filesState.tree, { path, is_dir: false }];
      }
    }
    refreshCompletions++;
  });
  mocks.writeProjectFile.mockImplementation(
    async (id: string, path: string, content: string) => {
      const result = await mocks.writeFileContent(
        id,
        path,
        content,
        rememberedGeneration,
      );
      if (Number.isSafeInteger(result?.generation)) {
        rememberedGeneration = result.generation;
      }
      pendingTreePaths.push(path);
      await mocks.refreshTree();
    },
  );
  mocks.rebuildFromDisk.mockImplementation(async () => {
    treePathsAtRebuild = filesState.tree.map((entry) => entry.path);
    refreshStateAtRebuild = {
      started: mocks.refreshTree.mock.calls.length,
      completed: refreshCompletions,
    };
  });
  mocks.getEditorView.mockReturnValue({ state: EditorState.create() });
  mocks.setContent.mockImplementation((path: string, content: string) => {
    filesState.files[path] = { content };
    return true;
  });
  filesState.projectId = "project-1";
  filesState.mainDoc = "paper.md";
  filesState.activePath = "paper.md";
  filesState.files = {};
  filesState.tree = [];
  filesState.engine = {
    source_extensions: ["md"],
    capabilities: { formatting_profile: "markdown" },
  };
});

describe("markdownBibliographyPaths", () => {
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

describe("selectCitationBibliography", () => {
  it("follows a LaTeX declaration and supplies the .bib extension", () => {
    expect(
      selectCitationBibliography("latex", "\\bibliography{refs}\n", ["other.bib", "refs.bib"]),
    ).toBe("refs.bib");
    expect(
      selectCitationBibliography("latex", "\\addbibresource{lib/refs.bib}\n", ["lib/refs.bib"]),
    ).toBe("lib/refs.bib");
  });

  it("follows a declaration that carries an options bracket", () => {
    expect(
      selectCitationBibliography(
        "latex",
        "\\addbibresource[location=local]{refs.bib}\n",
        ["other.bib", "refs.bib"],
        "main.tex",
      ),
    ).toBe("refs.bib");
    expect(
      selectCitationBibliography("latex", "\\bibliography*{refs}\n", ["other.bib", "refs.bib"], "main.tex"),
    ).toBe("refs.bib");
  });

  it("resolves a declaration the same way the preflight resolver does", () => {
    expect(
      selectCitationBibliography(
        "latex",
        "\\addbibresource[location=local]{refs.bib}\n",
        ["other.bib", "refs.bib"],
        "main.tex",
      ),
    ).toBe(
      resolveBibliographyPath("refs.bib", "main.tex", ["other.bib", "refs.bib"], "biblatex"),
    );
  });

  it("prefers the bib file next to the declaring document over a root-level namesake", () => {
    expect(
      selectCitationBibliography("latex", "\\bibliography{refs}\n", ["paper/refs.bib"], "paper/main.tex"),
    ).toBe("paper/refs.bib");
  });

  it("ignores a commented-out declaration", () => {
    expect(
      selectCitationBibliography("latex", "% \\bibliography{refs}\n", ["other.bib", "refs.bib"], "main.tex"),
    ).toBe("other.bib");
  });

  it("takes only the first entry of a multi-file LaTeX declaration", () => {
    expect(
      selectCitationBibliography("latex", "\\bibliography{first, second}\n", [
        "second.bib",
        "first.bib",
      ]),
    ).toBe("first.bib");
  });

  it("follows a Typst declaration", () => {
    expect(
      selectCitationBibliography("typst", '#bibliography("lib/refs.bib")\n', ["lib/refs.bib"]),
    ).toBe("lib/refs.bib");
  });

  it("matches a declaration against a unique path suffix", () => {
    expect(
      selectCitationBibliography("typst", '#bibliography("refs.bib")\n', ["chapters/refs.bib"]),
    ).toBe("chapters/refs.bib");
  });

  it("matches a declaration against a unique basename", () => {
    expect(
      selectCitationBibliography("typst", '#bibliography("a/refs.bib")\n', ["deep/refs.bib"]),
    ).toBe("deep/refs.bib");
  });

  it("trusts a declared relative path the project has not created yet", () => {
    expect(selectCitationBibliography("latex", "\\bibliography{planned}\n", [])).toBe(
      "planned.bib",
    );
  });

  it("refuses an absolute or escaping declaration and falls back", () => {
    expect(
      selectCitationBibliography("typst", '#bibliography("/etc/refs.bib")\n', ["safe.bib"]),
    ).toBe("safe.bib");
    expect(
      selectCitationBibliography("typst", '#bibliography("../outside/refs.bib")\n', []),
    ).toBe("references.bib");
  });

  it("falls back to the first bib file, then to a default name", () => {
    expect(selectCitationBibliography("latex", "no declaration\n", ["only.bib"])).toBe("only.bib");
    expect(selectCitationBibliography("latex", "no declaration\n", [])).toBe("references.bib");
  });
});

describe("citation keys", () => {
  it("accepts only keys BibTeX can read", () => {
    expect(validCiteKey("lovelace2024edge")).toBe(true);
    expect(validCiteKey("doe:2020-a")).toBe(true);
    expect(validCiteKey("")).toBe(false);
    expect(validCiteKey("two words")).toBe(false);
    expect(validCiteKey("a,b")).toBe(false);
    expect(validCiteKey("{x}")).toBe(false);
  });

  it("suggests a generated key, or the entry's own key when it is free and kept", () => {
    expect(suggestedCiteKey("not bibtex", new Set())).toBeNull();
    expect(suggestedCiteKey(BIBTEX, new Set())).toBe("lovelace2024edge");
    expect(suggestedCiteKey(BIBTEX, new Set(["lovelace2024edge"]))).not.toBe("lovelace2024edge");
    expect(suggestedCiteKey(BIBTEX, new Set(), true)).toBe("placeholder");
    expect(suggestedCiteKey(BIBTEX, new Set(["placeholder"]), true)).toBe("lovelace2024edge");
  });
});

describe("addCitation", () => {
  it("rejects a citation it cannot parse", async () => {
    expect(await addCitation("not bibtex")).toEqual({ error: enCore.citation.parseFailed });
  });

  it("writes into the open bib file and declares it in Markdown front matter", async () => {
    filesState.files = {
      "paper.md": { content: "# Paper\n" },
      "refs.bib": { content: "" },
    };
    filesState.tree = [
      { path: "paper.md", is_dir: false },
      { path: "refs.bib", is_dir: false },
    ];

    const result = await addCitation(BIBTEX);

    expect(result).toEqual({ key: "lovelace2024edge", cite: "[@lovelace2024edge]" });
    expect(filesState.files["refs.bib"].content).toContain("@article{lovelace2024edge,");
    expect(filesState.files["paper.md"].content).toBe(
      '---\nbibliography: "refs.bib"\n---\n\n# Paper\n',
    );
    expect(mocks.saveFile).toHaveBeenCalledWith("refs.bib");
    expect(mocks.saveFile).toHaveBeenCalledWith("paper.md");
    expect(mocks.insertAtCursor).toHaveBeenCalledWith("[@lovelace2024edge]");
    expect(mocks.rebuildFromDisk).toHaveBeenCalled();
  });

  it("writes a Typst bibliography declaration straight to disk when the main file is closed", async () => {
    filesState.mainDoc = "paper.typ";
    filesState.activePath = "paper.typ";
    filesState.engine = {
      source_extensions: ["typ"],
      capabilities: { formatting_profile: "typst" },
    };
    filesState.files = { "refs.bib": { content: "" } };
    filesState.tree = [{ path: "refs.bib", is_dir: false }];
    mocks.readFileContent.mockResolvedValue("= Paper\n");

    const result = await addCitation(BIBTEX);

    expect(result).toEqual({ key: "lovelace2024edge", cite: "@lovelace2024edge" });
    expect(mocks.writeProjectFile).toHaveBeenCalledWith(
      "project-1",
      "paper.typ",
      '= Paper\n\n#bibliography("refs.bib")\n',
    );
    expect(mocks.insertAtCursor).toHaveBeenCalledWith("@lovelace2024edge");
  });

  it("leaves an already declared Typst bibliography alone", async () => {
    filesState.mainDoc = "paper.typ";
    filesState.activePath = "paper.typ";
    filesState.engine = {
      source_extensions: ["typ"],
      capabilities: { formatting_profile: "typst" },
    };
    filesState.files = {
      "paper.typ": { content: '= Paper\n\n#bibliography("refs.bib")\n' },
      "refs.bib": { content: "" },
    };
    filesState.tree = [{ path: "refs.bib", is_dir: false }];

    await addCitation(BIBTEX);

    expect(mocks.writeProjectFile).not.toHaveBeenCalled();
    expect(mocks.saveFile).not.toHaveBeenCalledWith("paper.typ");
  });

  it("reuses the key already recorded for the same DOI", async () => {
    filesState.files = {
      "paper.md": { content: "# Paper\n" },
      "refs.bib": {
        content: "@article{earlier2020work,\n  doi = {10.1000/edge}\n}\n",
      },
    };
    filesState.tree = [{ path: "refs.bib", is_dir: false }];

    const result = await addCitation(
      "@article{fresh,\n  title = {Edge Sensing},\n  doi = {10.1000/edge}\n}",
    );

    expect(result).toEqual({ key: "earlier2020work", cite: "[@earlier2020work]" });
    expect(mocks.saveFile).not.toHaveBeenCalled();
    expect(mocks.insertAtCursor).toHaveBeenCalledWith("[@earlier2020work]");
  });

  it("adds under the key the writer chose and leaves the text alone when asked not to cite", async () => {
    filesState.files = {
      "paper.md": { content: "# Paper\n" },
      "refs.bib": { content: "" },
    };
    filesState.tree = [{ path: "refs.bib", is_dir: false }];

    const result = await addCitation(BIBTEX, { key: "edge", cite: false });

    expect(result).toEqual({ key: "edge", cite: null });
    expect(filesState.files["refs.bib"].content).toContain("@article{edge,");
    expect(mocks.insertAtCursor).not.toHaveBeenCalled();
    expect(mocks.rebuildFromDisk).toHaveBeenCalled();
  });

  it("refuses a chosen key the bibliography already uses", async () => {
    filesState.files = {
      "paper.md": { content: "# Paper\n" },
      "refs.bib": { content: "@misc{edge,\n  title = {Other}\n}\n" },
    };
    filesState.tree = [{ path: "refs.bib", is_dir: false }];

    expect(await addCitation(BIBTEX, { key: "edge" })).toEqual({
      error: enShell.addCitation.keyTaken.replace("{{key}}", "edge"),
    });
    expect(mocks.saveFile).not.toHaveBeenCalled();
  });

  it("names the existing key for the same DOI without citing it when asked not to cite", async () => {
    filesState.files = {
      "paper.md": { content: "# Paper\n" },
      "refs.bib": { content: "@article{earlier2020work,\n  doi = {10.1000/edge}\n}\n" },
    };
    filesState.tree = [{ path: "refs.bib", is_dir: false }];

    const result = await addCitation("@article{fresh,\n  doi = {10.1000/edge}\n}", { cite: false });

    expect(result).toEqual({ key: "earlier2020work", cite: null });
    expect(mocks.insertAtCursor).not.toHaveBeenCalled();
  });

  it("reports a bib file it could not write", async () => {
    filesState.files = {
      "paper.md": { content: "# Paper\n" },
      "refs.bib": { content: "" },
    };
    filesState.tree = [{ path: "refs.bib", is_dir: false }];
    mocks.saveFile.mockRejectedValue(new Error("disk full"));

    expect(await addCitation(BIBTEX)).toEqual({
      error: enCore.citation.writeFailed
        .replace("{{path}}", "refs.bib")
        .replace("{{detail}}", "Error: disk full"),
    });
  });

  it("skips the cite insertion when the active file is not a source file", async () => {
    filesState.activePath = "notes.txt";
    filesState.files = {
      "paper.md": { content: "# Paper\n" },
      "refs.bib": { content: "" },
    };
    filesState.tree = [{ path: "refs.bib", is_dir: false }];

    await addCitation(BIBTEX);

    expect(mocks.insertAtCursor).not.toHaveBeenCalled();
  });
});

describe("citations in a read-only folder", () => {
  afterEach(() => {
    useFolderAccessStore.getState().reset(null);
  });

  it("says the folder is read-only instead of writing or inserting a cite", async () => {
    useFolderAccessStore.setState({
      projectId: "project-1",
      status: { read_only: true, synced_with: null },
    });
    filesState.files = {
      "paper.md": { content: "# Paper\n" },
      "refs.bib": { content: "@article{earlier2020work,\n  doi = {10.1000/edge}\n}\n" },
    };
    filesState.tree = [{ path: "refs.bib", is_dir: false }];
    const entry: ParsedBib = {
      type: "article",
      key: "a",
      fields: { title: "Edge Sensing", author: "Ada Lovelace", year: "2024" },
    };

    expect(await addCitation(BIBTEX)).toEqual({ error: enShell.openedFolder.readOnly.banner });
    expect(
      await addCitation("@article{fresh,\n  title = {Edge Sensing},\n  doi = {10.1000/edge}\n}"),
    ).toEqual({ error: enShell.openedFolder.readOnly.banner });
    expect(await addCitations([entry])).toEqual({
      imported: 0,
      duplicates: 0,
      errors: [enShell.openedFolder.readOnly.banner],
    });

    expect(mocks.setContent).not.toHaveBeenCalled();
    expect(mocks.writeProjectFile).not.toHaveBeenCalled();
    expect(mocks.insertAtCursor).not.toHaveBeenCalled();
  });
});

describe("addCitations", () => {
  const entries: ParsedBib[] = [
    {
      type: "article",
      key: "a",
      fields: { title: "Edge Sensing", author: "Ada Lovelace", year: "2024", doi: "10.1/one" },
    },
    {
      type: "article",
      key: "b",
      fields: { title: "Edge Sensing", author: "Ada Lovelace", year: "2024", doi: "10.1/ONE" },
    },
    {
      type: "book",
      key: "c",
      fields: { title: "Looms", author: "Grace Hopper", year: "1959" },
    },
  ];

  it("reports nothing to do for an empty batch", async () => {
    expect(await addCitations([])).toEqual({ imported: 0, duplicates: 0, errors: [] });
  });

  it("dedupes by DOI inside the batch and declares the bibliography once", async () => {
    filesState.files = {
      "paper.md": { content: "# Paper\n" },
      "refs.bib": { content: "" },
    };
    filesState.tree = [{ path: "refs.bib", is_dir: false }];

    const result = await addCitations(entries);

    expect(result).toEqual({ imported: 2, duplicates: 1, errors: [], bibPath: "refs.bib" });
    expect(filesState.files["refs.bib"].content).toContain("@article{lovelace2024edge,");
    expect(filesState.files["refs.bib"].content).toContain("@book{hopper1959looms,");
    expect(filesState.files["paper.md"].content).toBe(
      '---\nbibliography: "refs.bib"\n---\n\n# Paper\n',
    );
    expect(mocks.insertAtCursor).not.toHaveBeenCalled();
    expect(mocks.rebuildFromDisk).toHaveBeenCalled();
  });

  it("counts every entry as a duplicate of what the file already holds", async () => {
    filesState.files = {
      "paper.md": { content: "# Paper\n" },
      "refs.bib": { content: "@article{old,\n  doi = {10.1/one}\n}\n" },
    };
    filesState.tree = [{ path: "refs.bib", is_dir: false }];

    expect(await addCitations(entries.slice(0, 2))).toEqual({
      imported: 0,
      duplicates: 2,
      errors: [],
      bibPath: "refs.bib",
    });
    expect(mocks.saveFile).not.toHaveBeenCalled();
  });

  it("stops before touching the main document when the bib write fails", async () => {
    filesState.files = {
      "paper.md": { content: "# Paper\n" },
      "refs.bib": { content: "" },
    };
    filesState.tree = [{ path: "refs.bib", is_dir: false }];
    mocks.saveFile.mockRejectedValue(new Error("read only"));

    const result = await addCitations(entries);

    expect(result.imported).toBe(2);
    expect(result.errors).toEqual([
      enCore.citation.writeFailed
        .replace("{{path}}", "refs.bib")
        .replace("{{detail}}", "Error: read only"),
    ]);
    expect(mocks.saveFile).toHaveBeenCalledTimes(1);
    expect(mocks.rebuildFromDisk).not.toHaveBeenCalled();
  });

  it("creates a closed bib file and main document through the backend", async () => {
    filesState.mainDoc = "paper.typ";
    filesState.activePath = "paper.typ";
    filesState.engine = {
      source_extensions: ["typ"],
      capabilities: { formatting_profile: "typst" },
    };
    filesState.files = {};
    filesState.tree = [];
    mocks.readFileContent.mockResolvedValue("= Paper\n");

    const result = await addCitations([entries[2]]);

    expect(result.imported).toBe(1);
    expect(mocks.writeProjectFile).toHaveBeenCalledWith(
      "project-1",
      "references.bib",
      expect.stringContaining("@book{hopper1959looms,"),
    );
    expect(mocks.writeProjectFile).toHaveBeenCalledWith(
      "project-1",
      "paper.typ",
      '= Paper\n\n#bibliography("references.bib")\n',
    );
    expect(result.bibPath).toBe("references.bib");
    expect(treePathsAtRebuild).toContain("references.bib");
    expect(treePathsAtRebuild).toContain("paper.typ");
    expect(refreshStateAtRebuild.started).toBe(2);
    expect(refreshStateAtRebuild.completed).toBe(2);
  });

  it("waits for the index rebuild before it reports the import", async () => {
    let releaseRebuild!: () => void;
    let rebuilt = false;
    mocks.rebuildFromDisk.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          releaseRebuild = () => {
            rebuilt = true;
            resolve();
          };
        }),
    );
    filesState.files = { "paper.md": { content: "# Paper\n" } };
    mocks.readFileContent.mockResolvedValue("");

    const importing = addCitations([entries[0]]);
    await vi.waitFor(() => expect(mocks.rebuildFromDisk).toHaveBeenCalled());
    let settled = false;
    void importing.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(rebuilt).toBe(false);
    releaseRebuild();

    const result = await importing;
    expect(result.imported).toBe(1);
    expect(rebuilt).toBe(true);
  });
});

describe("parseCitationFile", () => {
  it("routes each extension to its own parser and refuses the rest", () => {
    expect(parseCitationFile("library.bib", BIBTEX)?.[0].fields.title).toBe("Edge Sensing");
    expect(parseCitationFile("library.ris", "TY  - JOUR\nTI  - Edge Sensing\nER  - \n")?.[0]
      .fields.title).toBe("Edge Sensing");
    expect(parseCitationFile("library.txt", "anything")).toBeNull();
    expect(parseCitationFile("library", "anything")).toBeNull();
  });
});

describe("citation read failures", () => {
  const entry: ParsedBib = { type: "article", key: "new", fields: { title: "New reference" } };

  for (const batch of [false, true]) {
    for (const path of ["refs.bib", "paper.md"]) {
      it(`preserves unreadable ${path} during ${batch ? "bulk" : "single"} import`, async () => {
        filesState.tree = [{ path: "refs.bib", is_dir: false }];
        filesState.files = path === "refs.bib"
          ? { "paper.md": { content: "# Existing paper\n" } }
          : { "refs.bib": { content: "@book{old,title={Original}}\n" } };
        mocks.readFileContent.mockRejectedValue(new Error("unsupported text encoding"));
        const result = batch ? await addCitations([entry]) : await addCitation(BIBTEX);
        expect(JSON.stringify(result)).toContain(`Could not read ${path}`);
        expect(mocks.writeProjectFile).not.toHaveBeenCalled();
        expect(mocks.setContent).not.toHaveBeenCalled();
        expect(mocks.saveFile).not.toHaveBeenCalled();
        expect(mocks.insertAtCursor).not.toHaveBeenCalled();
      });
    }
  }

  it("allows an absent bibliography without masking other read errors", async () => {
    filesState.files = { "paper.md": { content: "# Paper\n" } };
    mocks.readFileContent.mockResolvedValue("");
    expect(await addCitation(BIBTEX)).toMatchObject({ key: "lovelace2024edge" });
    expect(mocks.readFileContent).toHaveBeenCalledWith("project-1", "references.bib", true);
    expect(mocks.writeProjectFile).toHaveBeenCalledWith("project-1", "references.bib", expect.stringContaining("Edge Sensing"));
  });
});

it("abandons citation import if the project changes during a main-document read", async () => {
  let finish!: (content: string) => void;
  filesState.files = { "refs.bib": { content: "@book{old,title={Original}}" } };
  filesState.tree = [{ path: "refs.bib", is_dir: false }];
  mocks.readFileContent.mockImplementation(() => new Promise<string>((resolve) => { finish = resolve; }));
  const adding = addCitation(BIBTEX);
  filesState.projectId = "project-2";
  filesState.files = { "other.bib": { content: "@book{keep,title={Second project}}" } };
  filesState.tree = [{ path: "other.bib", is_dir: false }];
  finish("# First project\n");
  expect(await adding).toHaveProperty("error", expect.stringContaining("project changed"));
  expect(mocks.writeProjectFile).not.toHaveBeenCalled();
  expect(mocks.saveFile).not.toHaveBeenCalled();
  expect(mocks.setContent).not.toHaveBeenCalled();
  expect(mocks.insertAtCursor).not.toHaveBeenCalled();
});

it("does not edit another project's main document when a bibliography save finishes late", async () => {
  let finish!: () => void;
  let entered!: () => void;
  const saving = new Promise<void>((resolve) => { entered = resolve; });
  filesState.files = { "paper.md": { content: "# First\n" }, "refs.bib": { content: "" } };
  filesState.tree = [{ path: "refs.bib", is_dir: false }];
  mocks.saveFile.mockImplementation(() => { entered(); return new Promise<void>((resolve) => { finish = resolve; }); });
  const adding = addCitation(BIBTEX);
  await saving;
  filesState.projectId = "project-2";
  filesState.files = { "paper.md": { content: "# Second\n" } };
  finish();
  expect(await adding).toHaveProperty("error", expect.stringContaining("project changed"));
  expect(filesState.files["paper.md"].content).toBe("# Second\n");
  expect(mocks.saveFile).toHaveBeenCalledTimes(1);
  expect(mocks.insertAtCursor).not.toHaveBeenCalled();
});

it("checks the project again when preflight resolves immediately before a queued switch", async () => {
  filesState.files = { "paper.md": { content: "# First\n" }, "refs.bib": { content: "@book{a,title={First}}" } };
  filesState.tree = [{ path: "refs.bib", is_dir: false }];
  const adding = addCitation(BIBTEX);
  queueMicrotask(() => queueMicrotask(() => {
    filesState.projectId = "project-2";
    filesState.files = { "refs.bib": { content: "@book{b,title={Second}}" } };
  }));
  expect(await adding).toHaveProperty("error", expect.stringContaining("project changed"));
  expect(filesState.files["refs.bib"].content).toBe("@book{b,title={Second}}");
  expect(mocks.setContent).not.toHaveBeenCalled();
  expect(mocks.saveFile).not.toHaveBeenCalled();
});

it("preserves main-document edits made while the bibliography is saving", async () => {
  filesState.files = { "paper.md": { content: "# First\n" }, "refs.bib": { content: "" } };
  filesState.tree = [{ path: "refs.bib", is_dir: false }];
  mocks.saveFile.mockImplementation(async (path: string) => {
    if (path === "refs.bib") filesState.files = { ...filesState.files, "paper.md": { content: "# Revised\n" } };
  });
  expect(await addCitation(BIBTEX)).toHaveProperty("key");
  expect(filesState.files["paper.md"].content).toContain("# Revised\n");
});

describe("Typst Hayagriva bibliographies", () => {
  function typstProject(main: string, files: Record<string, string>) {
    filesState.mainDoc = "paper.typ";
    filesState.activePath = "paper.typ";
    filesState.engine = {
      source_extensions: ["typ"],
      capabilities: { formatting_profile: "typst" },
    };
    filesState.files = {
      "paper.typ": { content: main },
      ...Object.fromEntries(Object.entries(files).map(([path, content]) => [path, { content }])),
    };
    filesState.tree = Object.keys(filesState.files).map((path) => ({ path, is_dir: false }));
  }

  it("appends a Hayagriva entry to the YAML file the document declares", async () => {
    typstProject('= Paper\n\n#bibliography("refs.yml", style: "apa")\n', {
      "refs.yml": 'existing:\n  type: book\n  title: "Old"\n',
      "unused.bib": "",
    });

    const result = await addCitation(`${BIBTEX.slice(0, -1)},\n  doi = {10.1000/edge}\n}`);

    expect(result).toMatchObject({ key: "lovelace2024edge" });
    const yaml = filesState.files["refs.yml"].content;
    expect(yaml.startsWith('existing:\n  type: book\n  title: "Old"\n\nlovelace2024edge:\n  type: article\n')).toBe(true);
    expect(yaml).not.toContain("parent:");
    expect(hayagrivaEntries(yaml).map((entry) => [entry.key, entry.title?.value, entry.authors])).toEqual([
      ["existing", "Old", []],
      ["lovelace2024edge", "Edge Sensing", ["Lovelace, Ada"]],
    ]);
    expect(filesState.files["unused.bib"].content).toBe("");
    expect(mocks.saveFile).toHaveBeenCalledWith("refs.yml");
    expect(mocks.saveFile).not.toHaveBeenCalledWith("paper.typ");
    expect(mocks.insertAtCursor).toHaveBeenCalledWith("@lovelace2024edge");
  });

  it("writes BibTeX when the declaration also lists a .bib file", async () => {
    typstProject('#bibliography(("refs.yml", "refs.bib"))\n', { "refs.yml": "", "refs.bib": "" });

    expect(await addCitation(BIBTEX)).toMatchObject({ key: "lovelace2024edge" });
    expect(filesState.files["refs.bib"].content).toContain("@article{lovelace2024edge,");
    expect(filesState.files["refs.yml"].content).toBe("");
  });

  it("creates a declared YAML file that does not exist yet", async () => {
    typstProject('#bibliography(\n  "refs.yaml",\n  title: [References],\n)\n', {});
    mocks.readFileContent.mockResolvedValue("");

    expect(await addCitation(BIBTEX)).toMatchObject({ key: "lovelace2024edge" });
    expect(mocks.writeProjectFile).toHaveBeenCalledWith(
      "project-1",
      "refs.yaml",
      expect.stringContaining("lovelace2024edge:\n  type: article\n"),
    );
    expect(mocks.writeProjectFile).not.toHaveBeenCalledWith("project-1", "paper.typ", expect.anything());
  });

  it("reuses the YAML entry with the same DOI and never duplicates a key", async () => {
    typstProject('#bibliography("refs.yml")\n', {
      "refs.yml": 'earlier:\n  type: article\n  title: "Edge"\n  serial-number:\n    doi: "10.1000/EDGE"\nlovelace2024edge:\n  title: "Taken"\n',
    });

    expect(await addCitation("@article{x,\n  title = {Edge Sensing},\n  doi = {10.1000/edge}\n}")).toMatchObject({ key: "earlier" });
    expect(mocks.saveFile).not.toHaveBeenCalled();

    expect(await addCitation(BIBTEX)).toMatchObject({ key: "lovelace2024edgea" });
    expect(hayagrivaEntries(filesState.files["refs.yml"].content).map((entry) => entry.key)).toEqual([
      "earlier",
      "lovelace2024edge",
      "lovelace2024edgea",
    ]);
  });

  it("imports a reference library into the declared YAML file", async () => {
    typstProject('#bibliography("refs.yml")\n', { "refs.yml": "" });
    const library: ParsedBib[] = [
      { type: "book", key: "a", fields: { title: "Looms", author: "Grace Hopper", year: "1959", doi: "10.1/one" } },
      { type: "book", key: "b", fields: { title: "Looms again", author: "Grace Hopper", year: "1959", doi: "10.1/ONE" } },
      { type: "article", key: "c", fields: { title: "Cards", author: "Ada Lovelace", journal: "J", year: "1843" } },
    ];

    const result = await addCitations(library);

    expect(result).toMatchObject({ imported: 2, duplicates: 1, errors: [], bibPath: "refs.yml" });
    const entries = hayagrivaEntries(filesState.files["refs.yml"].content);
    expect(entries.map((entry) => [entry.key, entry.type, entry.doi])).toEqual([
      ["hopper1959looms", "book", "10.1/one"],
      ["lovelace1843cards", "article", undefined],
    ]);
  });
});

describe("adding a citation in a live shared project", () => {
  beforeAll(async () => {
    await loadNamespace("collab");
  });

  it("tells a viewer once that the project can only be viewed, and leaves the open bibliography alone", async () => {
    useCollabEditorGate.setState({ projectId: "project-1", viewer: true, connecting: false });
    try {
      const bib = "@book{old,\n  title = {Old}\n}\n";
      filesState.mainDoc = "paper.typ";
      filesState.activePath = "paper.typ";
      filesState.engine = {
        source_extensions: ["typ"],
        capabilities: { formatting_profile: "typst" },
      };
      filesState.files = { "refs.bib": { content: bib } };
      filesState.tree = [{ path: "refs.bib", is_dir: false }];
      mocks.readFileContent.mockImplementation(async (_id: string, path: string) =>
        path === "refs.bib" ? bib : "= Paper\n",
      );

      expect(await addCitation(BIBTEX)).toEqual({ error: enCollab.access.viewOnly });
      expect(await addCitations([{ key: "x", type: "article", fields: { title: "New" } } as ParsedBib])).toMatchObject({
        errors: [enCollab.access.viewOnly],
      });
      expect(mocks.setContent).not.toHaveBeenCalled();
      expect(mocks.writeProjectFile).not.toHaveBeenCalled();
    } finally {
      useCollabEditorGate.setState({ projectId: null, viewer: false, connecting: false });
    }
  });

  it("merges the entry and the bibliography line into closed files from the text it read", async () => {
    useCollabEditorGate.setState({ projectId: "project-1", viewer: false, connecting: false });
    try {
      const bib = "@book{old,\n  title = {Old}\n}\n";
      filesState.mainDoc = "paper.typ";
      filesState.activePath = "paper.typ";
      filesState.engine = {
        source_extensions: ["typ"],
        capabilities: { formatting_profile: "typst" },
      };
      filesState.files = {};
      filesState.tree = [{ path: "refs.bib", is_dir: false }];
      mocks.readFileContent.mockImplementation(async (_id: string, path: string) =>
        path === "refs.bib" ? bib : "= Paper\n",
      );

      await addCitation(BIBTEX);

      expect(mocks.writeProjectFile).toHaveBeenCalledWith(
        "project-1",
        "refs.bib",
        expect.stringContaining("lovelace2024edge"),
        { base: bib },
      );
      expect(mocks.writeProjectFile).toHaveBeenCalledWith(
        "project-1",
        "paper.typ",
        '= Paper\n\n#bibliography("refs.bib")\n',
        { base: "= Paper\n" },
      );
    } finally {
      useCollabEditorGate.setState({ projectId: null, viewer: false, connecting: false });
    }
  });
});
