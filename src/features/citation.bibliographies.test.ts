import { EditorState } from "@codemirror/state";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LATEX_ENGINE } from "@/lib/document-engine";
import type { DocumentEngineDescriptor } from "@/lib/tauri";

const indexed = vi.hoisted((): Record<string, string> => ({}));

const mocks = vi.hoisted(() => ({
  getProject: vi.fn(),
  getProjectEngine: vi.fn(),
  projectMutationGeneration: vi.fn(),
  listFiles: vi.fn(),
  readFileContent: vi.fn(),
  writeFileContent: vi.fn(),
  createFile: vi.fn(),
  deleteFile: vi.fn(),
  importPathsIntoProject: vi.fn(),
  setMainDocCmd: vi.fn(),
  setProjectEngineCmd: vi.fn(),
  setProjectShellEscapeCmd: vi.fn(),
  recordProjectTexSpec: vi.fn(),
  importOverleafProjectCmd: vi.fn(),
  createProjectFromTemplate: vi.fn(),
  gitRestore: vi.fn(),
  gitPull: vi.fn(),
  gitDiscard: vi.fn(),
  mcpSetActiveProject: vi.fn(async () => {}),
  fetchDoiBibtex: vi.fn(),
  fetchArxiv: vi.fn(),
  crossrefSearch: vi.fn(),
  texHasBibliography: vi.fn(),
  logError: vi.fn(),
  notifyError: vi.fn(),
  toastInfo: vi.fn(),
  toastInfoUnique: vi.fn(),
  toastSuccess: vi.fn(),
  resetCompile: vi.fn(),
  flushWysiwygPendingEdits: vi.fn(),
  invalidateWysiwygProjectSession: vi.fn(),
  notifyProjectFilesChanged: vi.fn(),
  rebuildFromDisk: vi.fn(),
  getEditorView: vi.fn(),
  insertAtCursor: vi.fn(),
}));

vi.mock("@/lib/tauri", () => ({
  getProject: mocks.getProject,
  projectManifestHome: vi.fn(async () => "library"),
  getProjectEngine: mocks.getProjectEngine,
  projectMutationGeneration: mocks.projectMutationGeneration,
  listFiles: mocks.listFiles,
  listFileTree: async (projectId: string) => ({
    entries: await mocks.listFiles(projectId),
    truncated: false,
  }),
  readFileContent: mocks.readFileContent,
  writeFileContent: mocks.writeFileContent,
  createFile: mocks.createFile,
  deleteFile: mocks.deleteFile,
  importPathsIntoProject: mocks.importPathsIntoProject,
  setMainDocCmd: mocks.setMainDocCmd,
  setProjectEngineCmd: mocks.setProjectEngineCmd,
  setProjectShellEscapeCmd: mocks.setProjectShellEscapeCmd,
  recordProjectTexSpec: mocks.recordProjectTexSpec,
  importOverleafProjectCmd: mocks.importOverleafProjectCmd,
  createProjectFromTemplate: mocks.createProjectFromTemplate,
  gitRestore: mocks.gitRestore,
  gitPull: mocks.gitPull,
  gitDiscard: mocks.gitDiscard,
  listProjects: vi.fn(async () => []),
  mcpSetActiveProject: mocks.mcpSetActiveProject,
  fetchDoiBibtex: mocks.fetchDoiBibtex,
  fetchArxiv: mocks.fetchArxiv,
  crossrefSearch: mocks.crossrefSearch,
  texHasBibliography: mocks.texHasBibliography,
}));
vi.mock("@/lib/log", () => ({ logError: mocks.logError }));
vi.mock("@/lib/toast", () => ({
  notifyError: mocks.notifyError,
  toast: {
    info: mocks.toastInfo,
    infoUnique: mocks.toastInfoUnique,
    success: mocks.toastSuccess,
  },
}));
vi.mock("@/lib/cross-window", () => ({
  notifyProjectFilesChanged: mocks.notifyProjectFilesChanged,
}));
vi.mock("@/store/diff", () => ({
  useDiffStore: { getState: () => ({ clearActiveDiff: vi.fn() }) },
}));
vi.mock("@/store/tab-order", () => ({ nextTabSeq: () => 1 }));
vi.mock("@/store/compile", () => ({
  useCompileStore: { getState: () => ({ reset: mocks.resetCompile }) },
}));
vi.mock("@/components/editor/wysiwyg/controller", () => ({
  flushWysiwygPendingEdits: mocks.flushWysiwygPendingEdits,
  invalidateWysiwygProjectSession: mocks.invalidateWysiwygProjectSession,
  isWysiwygActive: () => false,
}));
vi.mock("@/store/settings", () => ({
  useSettingsStore: { getState: () => ({ offline: false }) },
}));
vi.mock("@/store/project-index", () => ({
  useIndexStore: {
    getState: () => ({ index: null, texts: indexed, compileFolder: "", rebuildFromDisk: mocks.rebuildFromDisk }),
  },
}));
vi.mock("@/components/editor/cm/controller", () => ({
  getEditorView: mocks.getEditorView,
  insertAtCursor: mocks.insertAtCursor,
}));
const remembered = vi.hoisted(() => ({ rememberedBibliography: vi.fn() }));
vi.mock("@/lib/citation/bibliography-choices", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/citation/bibliography-choices")>()),
  rememberedBibliography: remembered.rememberedBibliography,
}));

import { useFilesStore } from "@/store/files";
import { addCitation, addCitations } from "./citation";
import { parseEntry } from "@/lib/citation/bibtex";
import { citationBibliographyChoices } from "./citation-bibliographies";

const TYPST_ENGINE: DocumentEngineDescriptor = {
  ...LATEX_ENGINE,
  id: "typst",
  label: "Typst",
  source_format: "typst",
  main_document: "main.typ",
  source_extensions: ["typ"],
  capabilities: { ...LATEX_ENGINE.capabilities, formatting_profile: "typst" },
};

const TREE = [
  { path: "main.typ", is_dir: false },
  { path: "chapters/two.typ", is_dir: false },
  { path: "primary.bib", is_dir: false },
  { path: "secondary.bib", is_dir: false },
  { path: "chapter.bib", is_dir: false },
  { path: "unused.bib", is_dir: false },
];

const MAIN = [
  '#bibliography("primary.bib", target: selector(cite).before(<two>))',
  '#include "chapters/two.typ"',
  '#bibliography("secondary.bib", target: selector(cite).after(<two>), group: none)',
].join("\n");

const ENTRY = "@article{fresh,\n  title = {Edge Sensing},\n  author = {Ada Lovelace},\n  year = {2024}\n}";
const library = () => [parseEntry(ENTRY)].flatMap((entry) => (entry ? [entry] : []));

beforeEach(async () => {
  await useFilesStore.getState().closeProject();
  for (const fn of Object.values(mocks)) fn.mockReset();
  for (const path of Object.keys(indexed)) delete indexed[path];
  mocks.projectMutationGeneration.mockResolvedValue(3);
  mocks.mcpSetActiveProject.mockResolvedValue(undefined);
  mocks.texHasBibliography.mockResolvedValue(false);
  mocks.listFiles.mockResolvedValue(TREE);
  mocks.readFileContent.mockImplementation(async (_id: string, path: string) => (path === "main.typ" ? MAIN : ""));
  let nextGeneration = 9;
  mocks.writeFileContent.mockImplementation(async (_id: string, path: string) => {
    const generation = nextGeneration;
    nextGeneration += 3;
    return { path, generation };
  });
  mocks.getEditorView.mockReturnValue({ state: EditorState.create() });
  remembered.rememberedBibliography.mockReset().mockReturnValue(null);
  useFilesStore.setState({
    projectId: "project",
    projectName: "Thesis",
    mainDoc: "main.typ",
    engine: TYPST_ENGINE,
    engineLoaded: true,
    tree: TREE,
    files: {},
    openTabs: [],
    activePath: "main.typ",
  });
});

describe("citationBibliographyChoices", () => {
  it("lists the bibliographies the project declares", async () => {
    expect(await citationBibliographyChoices()).toEqual(["primary.bib", "secondary.bib"]);
  });

  it("includes bibliographies declared in open chapter files", async () => {
    useFilesStore.setState({
      files: { "chapters/two.typ": { content: '= Two <two>\n#bibliography("../chapter.bib")', dirty: false } },
    });
    expect(await citationBibliographyChoices()).toEqual(["primary.bib", "secondary.bib", "chapter.bib"]);
  });

  it("offers the project's .bib when a Markdown document names none", async () => {
    useFilesStore.setState({
      engine: {
        ...TYPST_ENGINE,
        capabilities: { ...TYPST_ENGINE.capabilities, formatting_profile: "markdown" },
      },
    });
    expect(await citationBibliographyChoices()).toEqual(["primary.bib"]);
  });
});

describe("a bibliography the document names", () => {
  const imported = async (
    sources: Record<string, string>,
    { opened = Object.keys(sources).slice(0, 1), engine = LATEX_ENGINE }: { opened?: string[]; engine?: DocumentEngineDescriptor } = {},
  ) => {
    const [mainDoc] = Object.keys(sources);
    const tree = Object.keys(sources).map((path) => ({ path, is_dir: false }));
    mocks.listFiles.mockResolvedValue(tree);
    mocks.readFileContent.mockImplementation(async (_id: string, path: string) => sources[path] ?? "");
    Object.assign(indexed, sources);
    const files = Object.fromEntries(opened.map((path) => [path, { content: sources[path], dirty: false }]));
    useFilesStore.setState({ mainDoc, activePath: mainDoc, engine, tree, files });
    return (await addCitations(library())).bibPath;
  };
  const markdown = { ...TYPST_ENGINE, capabilities: { ...TYPST_ENGINE.capabilities, formatting_profile: "markdown" as const } };
  const named = String.raw`\bibliography{refs}`;
  const split = { "main.tex": String.raw`\input{preamble}`, "preamble.tex": String.raw`\addbibresource{refs.bib}` };

  it.each<[string, Record<string, string>, Parameters<typeof imported>[1], string]>([
    ["the closed main document names", { "main.tex": named, "old.bib": "", "refs.bib": "" }, { opened: [] }, "refs.bib"],
    ["an open preamble names", { ...split, "old.bib": "", "refs.bib": "" }, { opened: Object.keys(split) }, "refs.bib"],
    ["a closed preamble names", { ...split, "old.bib": "", "refs.bib": "" }, {}, "refs.bib"],
    ["a preamble names and nobody has created", { ...split, "old.bib": "" }, {}, "refs.bib"],
    ["the document names and nobody has created", { "main.tex": named, "old.bib": "" }, {}, "refs.bib"],
    ["a Typst document in a folder names", { "paper/main.typ": '#bibliography("refs.bib")' }, { engine: TYPST_ENGINE }, "paper/refs.bib"],
    ["the front matter names", { "paper/main.md": "---\nbibliography: refs.bib\n---\n" }, { engine: markdown }, "paper/refs.bib"],
  ])("receives the entry when %s it", async (_case, sources, options, expected) => {
    expect(await imported(sources, options)).toBe(expected);
  });

  it.each([
    ["latex" as const, false],
    ["latexmk" as const, true],
  ])("is not created over a library that %s finds outside the project", async (id, latexmk) => {
    mocks.texHasBibliography.mockImplementation(async (name: string) => name === "library.bib");
    const engine = { ...LATEX_ENGINE, id };
    expect(await imported({ "main.tex": String.raw`\bibliography{library}` }, { engine })).toBe("references.bib");
    expect(mocks.texHasBibliography).toHaveBeenCalledWith("library.bib", latexmk);
    expect(await imported({ "main.tex": String.raw`\bibliography{library,refs}` }, { engine })).toBe("refs.bib");
  });

  it("is created, and the failure logged, when that lookup fails", async () => {
    mocks.texHasBibliography.mockRejectedValue("busy");
    expect(await imported({ "main.tex": named })).toBe("refs.bib");
    expect(mocks.logError).toHaveBeenCalledWith("look for a bibliography outside the project", "busy");
  });
});

describe("addCitation with several bibliographies", () => {
  it("writes into the first declared bibliography by default", async () => {
    const result = await addCitation(ENTRY);
    expect(result).toEqual({ key: expect.any(String), cite: expect.stringMatching(/^@/u) });
    expect(mocks.writeFileContent.mock.calls.map((call) => call[1])).toEqual(["primary.bib"]);
  });

  it("writes into the bibliography the user picked", async () => {
    const result = await addCitation(ENTRY, { bibliography: "secondary.bib" });
    expect(result).toEqual({ key: expect.any(String), cite: expect.stringMatching(/^@/u) });
    expect(mocks.writeFileContent.mock.calls.map((call) => call[1])).toEqual(["secondary.bib"]);
    expect(mocks.writeFileContent.mock.calls[0]?.[2]).toContain("Edge Sensing");
    expect(mocks.insertAtCursor).toHaveBeenCalledWith(expect.stringMatching(/^@/u), expect.any(Object));
  });

  it("ignores a pick that is not a writable bibliography", async () => {
    await addCitation(ENTRY, { bibliography: "../outside.bib" });
    expect(mocks.writeFileContent.mock.calls.map((call) => call[1])).toEqual(["primary.bib"]);
  });

  it("refuses instead of writing elsewhere when the user explicitly picks a linked read-only bibliography", async () => {
    useFilesStore.setState((state) => ({
      tree: [...state.tree, { path: "linked.bib", is_dir: false, read_only: true }],
    }));
    const result = await addCitation(ENTRY, { bibliography: "linked.bib" });
    expect(result).toEqual({ error: expect.stringContaining("linked.bib") });
    expect(mocks.writeFileContent).not.toHaveBeenCalled();
  });
});

describe("addCitations with several bibliographies", () => {
  it("imports into the bibliography the project remembers", async () => {
    remembered.rememberedBibliography.mockReturnValue("secondary.bib");
    const result = await addCitations(library());
    expect(remembered.rememberedBibliography).toHaveBeenCalledWith("project");
    expect(result).toMatchObject({ imported: 1, errors: [], bibPath: "secondary.bib" });
    expect(mocks.writeFileContent.mock.calls.map((call) => call[1])).toEqual(["secondary.bib"]);
    expect(mocks.insertAtCursor).not.toHaveBeenCalled();
  });

  it("falls back to the first declared bibliography without a usable remembered choice", async () => {
    remembered.rememberedBibliography.mockReturnValue("unused.bib");
    expect((await addCitations(library())).bibPath).toBe("primary.bib");
    remembered.rememberedBibliography.mockReturnValue(null);
    expect((await addCitations(library())).bibPath).toBe("primary.bib");
  });
});
