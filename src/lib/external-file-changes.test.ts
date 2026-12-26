import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_TYPST_FORM_CATALOG } from "@oleafly/editor/typst-forms";
import { LATEX_ENGINE } from "@/lib/document-engine";

const mocks = vi.hoisted(() => ({
  getProject: vi.fn(),
  getProjectEngine: vi.fn(),
  projectMutationGeneration: vi.fn(),
  listFiles: vi.fn(),
  readFileContent: vi.fn(),
  existingProjectFiles: vi.fn(),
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
  updateFile: vi.fn(),
  indexBuilding: vi.fn(),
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
  existingProjectFiles: mocks.existingProjectFiles,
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
}));
vi.mock("@/store/project-index", () => ({
  useIndexStore: {
    getState: () => ({
      rebuildFromDisk: mocks.rebuildFromDisk,
      updateFile: mocks.updateFile,
      building: mocks.indexBuilding() === true,
    }),
  },
}));

import { installCollabEditorPort } from "@/lib/collab-live-bridge";
import { onPathsDeleted, onPathsMoved, useFilesStore } from "@/store/files";
import { useProjectAvailabilityStore } from "@/store/project-availability";
import { useTypstFormsStore } from "@/store/typst-forms";
import {
  applyExternalFileChange,
  applyFolderChange,
  flushOpenFilesToDisk,
  refreshOpenFilesFromDisk,
} from "./external-file-changes";

const TREE = [
  { path: "main.tex", is_dir: false },
  { path: "references.bib", is_dir: false },
];

beforeEach(async () => {
  await useFilesStore.getState().closeProject();
  for (const fn of Object.values(mocks)) fn.mockReset();
  mocks.projectMutationGeneration.mockResolvedValue(3);
  mocks.listFiles.mockResolvedValue(TREE);
  mocks.readFileContent.mockResolvedValue("fresh\n");
  mocks.existingProjectFiles.mockImplementation(async (_projectId: string, paths: string[]) => paths);
  mocks.mcpSetActiveProject.mockResolvedValue(undefined);
  useFilesStore.setState({
    projectId: "project",
    projectName: "Paper",
    mainDoc: "main.tex",
    engine: LATEX_ENGINE,
    engineLoaded: true,
    tree: TREE,
    files: { "references.bib": { content: "old\n", dirty: false } },
    openTabs: [],
    activePath: null,
  });
});

function notifyPaths(paths: string[]) {
  applyExternalFileChange({ projectId: "project", paths, from: "other" }, "self");
}

describe("applyExternalFileChange", () => {
  it("reloads a preloaded buffer without opening a tab for it", async () => {
    notifyPaths(["references.bib"]);

    await vi.waitFor(() => {
      expect(useFilesStore.getState().files["references.bib"]).toEqual({
        content: "fresh\n",
        dirty: false,
      });
    });
    const state = useFilesStore.getState();
    expect(state.openTabs).toEqual([]);
    expect(state.activePath).toBeNull();
  });

  it("keeps the tab list untouched for a buffer that is already open", async () => {
    useFilesStore.setState({ openTabs: ["main.tex"], activePath: "main.tex" });

    notifyPaths(["references.bib"]);

    await vi.waitFor(() => {
      expect(useFilesStore.getState().files["references.bib"]?.content).toBe("fresh\n");
    });
    const state = useFilesStore.getState();
    expect(state.openTabs).toEqual(["main.tex"]);
    expect(state.activePath).toBe("main.tex");
  });

  it("refreshes the file tree", async () => {
    notifyPaths(["references.bib"]);

    await vi.waitFor(() => {
      expect(mocks.listFiles).toHaveBeenCalledWith("project");
    });
  });

  it("leaves an unsaved buffer alone", async () => {
    useFilesStore.setState({
      files: { "references.bib": { content: "mine\n", dirty: true } },
    });

    notifyPaths(["references.bib"]);

    await vi.waitFor(() => {
      expect(mocks.listFiles).toHaveBeenCalled();
    });
    expect(mocks.readFileContent).not.toHaveBeenCalled();
    expect(useFilesStore.getState().files["references.bib"]).toEqual({
      content: "mine\n",
      dirty: true,
    });
  });

  it("never opens a file this window has no buffer for", async () => {
    notifyPaths(["chapters/new.tex"]);

    await vi.waitFor(() => {
      expect(mocks.listFiles).toHaveBeenCalled();
    });
    const state = useFilesStore.getState();
    expect(state.files["chapters/new.tex"]).toBeUndefined();
    expect(state.openTabs).toEqual([]);
  });

  it("ignores its own broadcast", () => {
    applyExternalFileChange(
      { projectId: "project", paths: ["references.bib"], from: "self" },
      "self",
    );

    expect(mocks.listFiles).not.toHaveBeenCalled();
  });

  it("ignores a notification for another project", () => {
    applyExternalFileChange(
      { projectId: "elsewhere", paths: ["references.bib"], from: "other" },
      "self",
    );

    expect(mocks.listFiles).not.toHaveBeenCalled();
  });

  it("still opens a tab for an explicit write change", async () => {
    applyExternalFileChange(
      {
        projectId: "project",
        paths: ["references.bib"],
        from: "other",
        change: { kind: "write", path: "references.bib", content: "written\n" },
      },
      "self",
    );

    await vi.waitFor(() => {
      expect(useFilesStore.getState().openTabs).toEqual(["references.bib"]);
    });
    expect(useFilesStore.getState().assistantTabs).toEqual(["references.bib"]);
  });
});

describe("open files and programs outside the editor", () => {
  it("reloads every clean open buffer from disk and leaves unsaved edits alone", async () => {
    useFilesStore.setState({
      files: {
        "main.tex": { content: "typed\n", dirty: true },
        "references.bib": { content: "old\n", dirty: false },
      },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });

    refreshOpenFilesFromDisk("project");

    await vi.waitFor(() => {
      expect(useFilesStore.getState().files["references.bib"]?.content).toBe("fresh\n");
    });
    expect(useFilesStore.getState().files["main.tex"]).toEqual({ content: "typed\n", dirty: true });
    expect(mocks.listFiles).toHaveBeenCalled();
  });

  it("keeps the file tree when coming back to the window finds no change on disk", async () => {
    const tree = [
      { path: "main.tex", is_dir: false },
      { path: "references.bib", is_dir: false },
    ];
    useFilesStore.setState({ tree, treeTruncated: false });
    mocks.listFiles.mockResolvedValue(tree.map((entry) => ({ ...entry })));

    refreshOpenFilesFromDisk("project");

    await vi.waitFor(() => expect(mocks.listFiles).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(useFilesStore.getState().tree).toBe(tree);
  });

  it("closes a clean buffer whose file is gone when coming back to the window", async () => {
    useFilesStore.setState({
      files: {
        "gone.tex": { content: "old\n", dirty: false },
        "references.bib": { content: "old\n", dirty: false },
      },
      openTabs: ["gone.tex", "references.bib"],
      activePath: "references.bib",
    });
    mocks.existingProjectFiles.mockImplementation(async (_projectId: string, paths: string[]) =>
      paths.filter((path) => path !== "gone.tex"),
    );
    mocks.readFileContent.mockImplementation(async (_projectId: string, path: string) => {
      if (path === "gone.tex") throw new Error("not found");
      return "fresh\n";
    });

    refreshOpenFilesFromDisk("project");

    await vi.waitFor(() => expect(useFilesStore.getState().files["gone.tex"]).toBeUndefined());
    expect(useFilesStore.getState().openTabs).toEqual(["references.bib"]);
    expect(useFilesStore.getState().activePath).toBe("references.bib");
  });

  it("ignores a project that is not open", () => {
    refreshOpenFilesFromDisk("other");
    expect(mocks.readFileContent).not.toHaveBeenCalled();
  });

  it("reads nothing while the folder is unavailable", async () => {
    useProjectAvailabilityStore.getState().reset("project");
    useProjectAvailabilityStore.getState().report("project", "missing");
    refreshOpenFilesFromDisk("project");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.readFileContent).not.toHaveBeenCalled();
    expect(mocks.listFiles).not.toHaveBeenCalled();
    useProjectAvailabilityStore.getState().reset(null);
  });

  it("writes unsaved edits to disk before another program runs", async () => {
    mocks.writeFileContent.mockResolvedValue({ generation: 4 });
    useFilesStore.setState({ files: { "main.tex": { content: "typed\n", dirty: true } } });

    await flushOpenFilesToDisk("project", "save before agent prompt");

    expect(mocks.writeFileContent).toHaveBeenCalledWith("project", "main.tex", "typed\n", 3);
    expect(useFilesStore.getState().files["main.tex"].dirty).toBe(false);
  });
});

describe("applyFolderChange", () => {
  it("indexes a background tab's new text when its file changes on disk", async () => {
    useFilesStore.setState({
      files: {
        "main.tex": { content: "\\cite{probe2026}\n", dirty: false },
        "references.bib": { content: "old\n", dirty: false },
      },
      openTabs: ["main.tex", "references.bib"],
      activePath: "main.tex",
    });
    mocks.readFileContent.mockImplementation(async (_projectId: string, path: string) =>
      path === "references.bib" ? "@misc{probe2026, title = {Probe}}\n" : "\\cite{probe2026}\n",
    );

    applyFolderChange({ projectId: "project", paths: ["references.bib"], rescan: false });

    await vi.waitFor(() => {
      expect(mocks.updateFile).toHaveBeenCalledWith("references.bib", "@misc{probe2026, title = {Probe}}\n");
    });
    expect(useFilesStore.getState().activePath).toBe("main.tex");
    expect(mocks.updateFile).not.toHaveBeenCalledWith("main.tex", expect.anything());
  });

  it("reads the project again instead when a rebuild is already reading the old text", async () => {
    mocks.indexBuilding.mockReturnValue(true);
    mocks.readFileContent.mockResolvedValue("@misc{probe2026, title = {Probe}}\n");

    applyFolderChange({ projectId: "project", paths: ["references.bib"], rescan: false });

    await vi.waitFor(() => {
      expect(useFilesStore.getState().files["references.bib"]?.content).toBe("@misc{probe2026, title = {Probe}}\n");
    });
    await vi.waitFor(() => expect(mocks.rebuildFromDisk).toHaveBeenCalledTimes(2));
    expect(mocks.updateFile).not.toHaveBeenCalled();
  });

  async function editOpenFile(path: string, disk: string, typed: string) {
    mocks.readFileContent.mockResolvedValueOnce(disk);
    await useFilesStore.getState().openFile(path);
    useFilesStore.getState().setContent(path, typed);
  }

  it("reloads a clean buffer from disk without asking", async () => {
    mocks.readFileContent.mockResolvedValue("from another editor\n");
    applyFolderChange({ projectId: "project", paths: ["references.bib"], rescan: false });

    await vi.waitFor(() => {
      expect(useFilesStore.getState().files["references.bib"]).toEqual({
        content: "from another editor\n",
        dirty: false,
      });
    });
    expect(useFilesStore.getState().changedOnDisk).toEqual([]);
    expect(mocks.listFiles).not.toHaveBeenCalled();
  });

  it("moves an open tab along with a file renamed elsewhere", async () => {
    await useFilesStore.getState().openFile("references.bib");
    const opened = useFilesStore.getState().files["references.bib"];

    applyFolderChange({
      projectId: "project",
      paths: ["references.bib", "refs.bib"],
      rescan: false,
      structural: true,
      renamed: [["references.bib", "refs.bib"]],
    });

    const state = useFilesStore.getState();
    expect(state.openTabs).toContain("refs.bib");
    expect(state.openTabs).not.toContain("references.bib");
    expect(state.activePath).toBe("refs.bib");
    expect(state.files["refs.bib"]).toBe(opened);
    expect(state.files["references.bib"]).toBeUndefined();
  });

  it("closes the tab of a clean file deleted elsewhere", async () => {
    await useFilesStore.getState().openFile("notes.tex");

    applyFolderChange({
      projectId: "project",
      paths: ["notes.tex"],
      rescan: false,
      structural: true,
      deleted: ["notes.tex"],
    });

    const state = useFilesStore.getState();
    expect(state.openTabs).not.toContain("notes.tex");
    expect(state.files["notes.tex"]).toBeUndefined();
  });

  it("closes the tab of a clean file moved away outside the app", async () => {
    await useFilesStore.getState().openFile("reviews.md");
    await useFilesStore.getState().openFile("main.tex");
    mocks.existingProjectFiles.mockImplementation(async (_projectId: string, paths: string[]) =>
      paths.filter((path) => path !== "reviews.md"),
    );
    mocks.readFileContent.mockRejectedValue(new Error("not found"));

    applyFolderChange({
      projectId: "project",
      paths: ["review", "review/reviews.md", "reviews.md"],
      rescan: false,
      structural: true,
    });

    await vi.waitFor(() => expect(useFilesStore.getState().files["reviews.md"]).toBeUndefined());
    const state = useFilesStore.getState();
    expect(state.openTabs).toEqual(["main.tex"]);
    expect(state.activePath).toBe("main.tex");
    expect(mocks.existingProjectFiles).toHaveBeenCalledWith("project", ["reviews.md"]);
  });

  it("keeps unsaved edits of a file moved away outside the app and saves them where they were", async () => {
    await editOpenFile("reviews.md", "points\n", "points, edited\n");
    mocks.readFileContent.mockRejectedValue(new Error("not found"));
    mocks.writeFileContent.mockResolvedValue({ generation: 4 });
    mocks.existingProjectFiles.mockImplementation(async () => []);

    applyFolderChange({
      projectId: "project",
      paths: ["review", "review/reviews.md", "reviews.md"],
      rescan: false,
      structural: true,
    });

    await vi.waitFor(() =>
      expect(mocks.writeFileContent).toHaveBeenCalledWith("project", "reviews.md", "points, edited\n", expect.anything()),
    );
    expect(useFilesStore.getState().files["reviews.md"]?.content).toBe("points, edited\n");
  });

  it("keeps every open buffer when it can't tell which files still exist", async () => {
    await useFilesStore.getState().openFile("reviews.md");
    mocks.existingProjectFiles.mockRejectedValue(new Error("folder busy"));

    applyFolderChange({ projectId: "project", paths: ["reviews.md"], rescan: false, structural: true });

    await vi.waitFor(() => expect(mocks.existingProjectFiles).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(useFilesStore.getState().openTabs).toContain("reviews.md");
  });

  it("does not ask which files exist when a known file only changed its content", async () => {
    applyFolderChange({ projectId: "project", paths: ["references.bib"], rescan: false });

    await vi.waitFor(() => expect(mocks.readFileContent).toHaveBeenCalled());
    expect(mocks.existingProjectFiles).not.toHaveBeenCalled();
  });

  it("closes the file someone else deleted without switching the editor to another open file", async () => {
    await useFilesStore.getState().openFile("references.bib");
    await useFilesStore.getState().openFile("notes.tex");
    expect(useFilesStore.getState().activePath).toBe("notes.tex");

    applyFolderChange({
      projectId: "project",
      paths: ["notes.tex"],
      rescan: false,
      structural: true,
      deleted: ["notes.tex"],
    });

    const state = useFilesStore.getState();
    expect(state.openTabs).toEqual(["references.bib"]);
    expect(state.activePath).toBeNull();
  });

  it("keeps the file being edited when someone else deletes a different file", async () => {
    await useFilesStore.getState().openFile("notes.tex");
    await useFilesStore.getState().openFile("references.bib");

    applyFolderChange({
      projectId: "project",
      paths: ["notes.tex"],
      rescan: false,
      structural: true,
      deleted: ["notes.tex"],
    });

    expect(useFilesStore.getState().activePath).toBe("references.bib");
  });

  it("tells listeners that a file was deleted elsewhere", async () => {
    await useFilesStore.getState().openFile("notes.tex");
    const heard: string[] = [];
    const stop = onPathsDeleted(({ projectId, path }) => {
      if (projectId === "project") heard.push(path);
    });

    applyFolderChange({
      projectId: "project",
      paths: ["notes.tex"],
      rescan: false,
      structural: true,
      deleted: ["notes.tex"],
    });
    stop();

    expect(heard).toEqual(["notes.tex"]);
  });

  it("tells listeners that an open file moved before the editor follows it", async () => {
    await useFilesStore.getState().openFile("references.bib");
    const heard: { from: string; to: string; active: string | null }[] = [];
    const stop = onPathsMoved(({ projectId, from, to }) => {
      if (projectId === "project") heard.push({ from, to, active: useFilesStore.getState().activePath });
    });

    applyFolderChange({
      projectId: "project",
      paths: ["references.bib", "refs.bib"],
      rescan: false,
      structural: true,
      renamed: [["references.bib", "refs.bib"]],
    });
    stop();

    expect(heard).toEqual([{ from: "references.bib", to: "refs.bib", active: "references.bib" }]);
    expect(useFilesStore.getState().activePath).toBe("refs.bib");
  });

  it("asks about an unsaved buffer whose file changed on disk", async () => {
    await editOpenFile("main.tex", "original\n", "my edit\n");
    mocks.readFileContent.mockResolvedValue("their edit\n");

    applyFolderChange({ projectId: "project", paths: ["main.tex"], rescan: false });

    await vi.waitFor(() => {
      expect(useFilesStore.getState().changedOnDisk).toEqual(["main.tex"]);
    });
    expect(useFilesStore.getState().files["main.tex"]).toMatchObject({
      content: "my edit\n",
      dirty: true,
    });
    expect(mocks.toastInfo).not.toHaveBeenCalled();
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("stays quiet when the file on disk is still the version the buffer came from", async () => {
    await editOpenFile("main.tex", "original\n", "my edit\n");
    mocks.readFileContent.mockResolvedValue("original\n");

    applyFolderChange({ projectId: "project", paths: ["main.tex"], rescan: false });

    await vi.waitFor(() => {
      expect(mocks.readFileContent).toHaveBeenCalledTimes(2);
    });
    await Promise.resolve();
    expect(useFilesStore.getState().changedOnDisk).toEqual([]);
  });

  it("waits for its own save to land instead of asking about it", async () => {
    await editOpenFile("main.tex", "original\n", "my edit\n");
    let finishWrite: (value: { generation: number }) => void = () => {};
    mocks.writeFileContent.mockImplementation(
      () => new Promise((resolve) => {
        finishWrite = resolve;
      }),
    );
    const saving = useFilesStore.getState().saveFile("main.tex");
    await vi.waitFor(() => expect(mocks.writeFileContent).toHaveBeenCalled());
    useFilesStore.getState().setContent("main.tex", "my edit, continued\n");
    mocks.readFileContent.mockResolvedValue("my edit\n");

    applyFolderChange({ projectId: "project", paths: ["main.tex"], rescan: false });
    await vi.waitFor(() => expect(mocks.rebuildFromDisk).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    const flaggedWhileSaving = [...useFilesStore.getState().changedOnDisk];
    finishWrite({ generation: 4 });
    await saving;
    mocks.writeFileContent.mockResolvedValue({ generation: 5 });

    expect(flaggedWhileSaving).toEqual([]);
    expect(useFilesStore.getState().changedOnDisk).toEqual([]);
  });

  it("checks every open buffer after a rescan and the ones under a changed folder", async () => {
    useFilesStore.setState({
      files: {
        "chapters/intro.tex": { content: "old intro\n", dirty: false },
        "references.bib": { content: "old\n", dirty: false },
      },
    });
    mocks.readFileContent.mockResolvedValue("new\n");

    applyFolderChange({ projectId: "project", paths: ["chapters"], rescan: false });
    await vi.waitFor(() => {
      expect(useFilesStore.getState().files["chapters/intro.tex"]?.content).toBe("new\n");
    });
    expect(useFilesStore.getState().files["references.bib"]?.content).toBe("old\n");

    useFilesStore.setState((state) => ({
      files: {
        ...state.files,
        "chapters/intro.tex": { content: "typing\n", dirty: true },
      },
    }));
    applyFolderChange({ projectId: "project", paths: [], rescan: true });
    await vi.waitFor(() => {
      expect(useFilesStore.getState().files["references.bib"]?.content).toBe("new\n");
    });
  });

  it("ignores a change for another project", () => {
    applyFolderChange({ projectId: "elsewhere", paths: ["main.tex"], rescan: false });
    expect(mocks.listFiles).not.toHaveBeenCalled();
    expect(mocks.readFileContent).not.toHaveBeenCalled();
  });
});


describe("folder changes and the file tree", () => {
  const change = (paths: string[], structural = false) => ({
    projectId: "project",
    paths,
    rescan: false,
    structural,
  });

  it("does not list the folder again when a known file only changed its content", async () => {
    applyFolderChange(change(["references.bib"]));

    await vi.waitFor(() => expect(mocks.rebuildFromDisk).toHaveBeenCalledTimes(1));
    expect(mocks.listFiles).not.toHaveBeenCalled();
  });

  it("lists the folder again for a file it has not seen", async () => {
    mocks.listFiles.mockResolvedValue([...TREE, { path: "figures/plot.png", is_dir: false }]);

    applyFolderChange(change(["figures/plot.png"]));

    await vi.waitFor(() => {
      expect(useFilesStore.getState().tree.map((entry) => entry.path)).toContain(
        "figures/plot.png",
      );
    });
    expect(mocks.listFiles).toHaveBeenCalledTimes(1);
  });

  it("keeps the same tree when a new listing matches the old one", async () => {
    const before = useFilesStore.getState().tree;
    mocks.listFiles.mockResolvedValue(TREE.map((entry) => ({ ...entry })));

    applyFolderChange(change(["main.tex"], true));

    await vi.waitFor(() => expect(mocks.rebuildFromDisk).toHaveBeenCalledTimes(1));
    expect(mocks.listFiles).toHaveBeenCalledTimes(1);
    expect(useFilesStore.getState().tree).toBe(before);
  });

  it("leaves the project index alone when only a figure changed", async () => {
    useFilesStore.setState({ tree: [...TREE, { path: "figure.png", is_dir: false }] });

    applyFolderChange(change(["figure.png"]));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(mocks.listFiles).not.toHaveBeenCalled();
    expect(mocks.rebuildFromDisk).not.toHaveBeenCalled();
  });
});

describe("folder changes for files a live session holds", () => {
  const change = (paths: string[], rescan = false) => ({ projectId: "project", paths, rescan });
  let uninstall: () => void = () => {};

  beforeEach(() => {
    useFilesStore.setState({
      activePath: "main.tex",
      files: {
        "main.tex": { content: "typed by Bob\n", dirty: false },
        "references.bib": { content: "old\n", dirty: false },
      },
    });
    uninstall = installCollabEditorPort({
      documentSession: () => null,
      holds: (path) => path === "main.tex",
      flush: async () => {},
    });
  });

  afterEach(() => uninstall());

  it("does not read back, reload or rebuild the index for a file the session wrote", async () => {
    const before = useFilesStore.getState().docVersion;

    applyFolderChange(change(["main.tex"]));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(mocks.readFileContent).not.toHaveBeenCalled();
    expect(mocks.rebuildFromDisk).not.toHaveBeenCalled();
    expect(useFilesStore.getState().docVersion).toBe(before);
    expect(useFilesStore.getState().files["main.tex"].content).toBe("typed by Bob\n");
    expect(mocks.updateFile).toHaveBeenCalledWith("main.tex", "typed by Bob\n");
  });

  it("still reloads the other files the same change names", async () => {
    mocks.readFileContent.mockResolvedValue("new on disk\n");

    applyFolderChange(change(["main.tex", "references.bib"]));

    await vi.waitFor(() => expect(useFilesStore.getState().files["references.bib"].content).toBe("new on disk\n"));
    expect(mocks.readFileContent).toHaveBeenCalledTimes(1);
    expect(mocks.readFileContent).toHaveBeenCalledWith("project", "references.bib");
    await vi.waitFor(() => expect(mocks.rebuildFromDisk).toHaveBeenCalledTimes(1));
  });

  it("leaves a held file alone even when the whole folder is scanned again", async () => {
    applyFolderChange(change([], true));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(mocks.readFileContent).not.toHaveBeenCalledWith("project", "main.tex");
    expect(useFilesStore.getState().files["main.tex"].content).toBe("typed by Bob\n");
  });
});

describe("external changes from other windows", () => {
  it("applies a delete or rename change directly without listing the folder", () => {
    const applyExternalDelete = vi.fn(() => true);
    const applyExternalRename = vi.fn(() => true);
    useFilesStore.setState({ applyExternalDelete, applyExternalRename });
    applyExternalFileChange(
      { projectId: "project", paths: ["old.tex"], from: "other", change: { kind: "delete", path: "old.tex" } },
      "self",
    );
    applyExternalFileChange(
      { projectId: "project", paths: ["a.tex", "b.tex"], from: "other", change: { kind: "rename", from: "a.tex", to: "b.tex" } },
      "self",
    );
    expect(applyExternalDelete).toHaveBeenCalledWith("project", "old.tex");
    expect(applyExternalRename).toHaveBeenCalledWith("project", "a.tex", "b.tex");
    expect(mocks.listFiles).not.toHaveBeenCalled();
  });

  it("only refreshes the tree for a created file and ignores payloads without a project", async () => {
    applyExternalFileChange({ projectId: "", paths: ["new.tex"], from: "other" }, "self");
    expect(mocks.listFiles).not.toHaveBeenCalled();
    applyExternalFileChange(
      { projectId: "project", paths: ["references.bib"], from: "other", change: { kind: "create", path: "references.bib" } },
      "self",
    );
    await vi.waitFor(() => expect(mocks.listFiles).toHaveBeenCalledOnce());
    expect(mocks.readFileContent).not.toHaveBeenCalled();
  });

  it("checks every open buffer when the notification names no paths", async () => {
    applyExternalFileChange({ projectId: "project", paths: [], from: "other" }, "self");
    await vi.waitFor(() => expect(useFilesStore.getState().files["references.bib"]?.content).toBe("fresh\n"));
    expect(mocks.readFileContent).toHaveBeenCalledWith("project", "references.bib");
  });

  it("keeps a buffer that was edited or switched away from while the disk read was running", async () => {
    let release: (value: string) => void = () => {};
    mocks.readFileContent.mockImplementation(() => new Promise<string>((resolve) => { release = resolve; }));
    notifyPaths(["references.bib"]);
    await vi.waitFor(() => expect(mocks.readFileContent).toHaveBeenCalledOnce());
    useFilesStore.setState({ files: { "references.bib": { content: "typed meanwhile\n", dirty: false } } });
    release("fresh\n");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(useFilesStore.getState().files["references.bib"]?.content).toBe("typed meanwhile\n");

    notifyPaths(["references.bib"]);
    await vi.waitFor(() => expect(mocks.readFileContent).toHaveBeenCalledTimes(2));
    useFilesStore.setState({ projectId: "switched" });
    release("fresh\n");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(useFilesStore.getState().files["references.bib"]?.content).toBe("typed meanwhile\n");
  });
});

describe("folder change edge cases", () => {
  it("reads nothing while the folder is unavailable", () => {
    useProjectAvailabilityStore.getState().reset("project");
    useProjectAvailabilityStore.getState().report("project", "missing");
    applyFolderChange({ projectId: "project", paths: ["main.tex"], rescan: true });
    expect(mocks.listFiles).not.toHaveBeenCalled();
    expect(mocks.rebuildFromDisk).not.toHaveBeenCalled();
    useProjectAvailabilityStore.getState().reset(null);
  });

  it("rebuilds the index when listing the folder fails, but not after a project switch", async () => {
    mocks.listFiles.mockRejectedValueOnce(new Error("permission denied"));
    applyFolderChange({ projectId: "project", paths: ["chapters/new.tex"], rescan: false });
    await vi.waitFor(() => expect(mocks.rebuildFromDisk).toHaveBeenCalledOnce());

    let releaseListing: (value: typeof TREE) => void = () => {};
    mocks.listFiles.mockImplementationOnce(() => new Promise((resolve) => { releaseListing = resolve; }));
    applyFolderChange({ projectId: "project", paths: ["chapters/other.tex"], rescan: false });
    await vi.waitFor(() => expect(mocks.listFiles).toHaveBeenCalledTimes(2));
    useFilesStore.setState({ projectId: "switched" });
    releaseListing(TREE);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mocks.rebuildFromDisk).toHaveBeenCalledOnce();
  });
});

describe("folder changes and Typst forms", () => {
  function watchForms(): ReturnType<typeof vi.fn> {
    const refresh = vi.fn(async () => undefined);
    useTypstFormsStore.setState({
      refresh,
      catalog: { version: "v", watch: ["oleafly-forms.toml"], forms: [], diagnostics: [] },
    });
    return refresh;
  }

  it("reloads the forms once when a watched file changes, and not for other files", () => {
    const refresh = watchForms();
    applyFolderChange({ projectId: "project", paths: ["references.bib"], rescan: false });
    expect(refresh).not.toHaveBeenCalled();
    applyFolderChange({ projectId: "project", paths: ["oleafly-forms.toml", "references.bib"], rescan: false });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("reloads the forms after a rescan and when the window comes back", () => {
    const refresh = watchForms();
    applyFolderChange({ projectId: "project", paths: [], rescan: true });
    expect(refresh).toHaveBeenCalledOnce();
    refreshOpenFilesFromDisk("project");
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("reloads the forms when another window or an assistant tool changes a watched file", () => {
    const refresh = watchForms();
    const change = (payload: Omit<Parameters<typeof applyExternalFileChange>[0], "projectId">) =>
      applyExternalFileChange({ projectId: "project", from: "other", ...payload }, "self");
    change({ paths: ["references.bib"] });
    change({ change: { kind: "write", path: "references.bib", content: "written\n" } });
    expect(refresh).not.toHaveBeenCalled();
    change({ paths: ["oleafly-forms.toml"] });
    expect(refresh).toHaveBeenCalledOnce();
    change({ change: { kind: "write", path: "oleafly-forms.toml", content: "[tool.oleafly]\n" } });
    change({ change: { kind: "rename", from: "draft.toml", to: "oleafly-forms.toml" } });
    change({ change: { kind: "delete", path: "oleafly-forms.toml" } });
    expect(refresh).toHaveBeenCalledTimes(4);
    change({});
    expect(refresh).toHaveBeenCalledTimes(5);
  });

  it("reloads the forms on any change until a catalog has loaded", () => {
    const refresh = vi.fn(async () => undefined);
    useTypstFormsStore.setState({ refresh, catalog: EMPTY_TYPST_FORM_CATALOG });
    applyFolderChange({ projectId: "project", paths: ["references.bib"], rescan: false });
    expect(refresh).toHaveBeenCalledOnce();
    applyExternalFileChange({ projectId: "project", paths: ["references.bib"], from: "other" }, "self");
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});
