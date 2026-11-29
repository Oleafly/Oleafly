import { beforeEach, describe, expect, it, vi } from "vitest";
import { supportsFigureTools, LATEX_ENGINE } from "@/lib/document-engine";
import { APP_ERROR_PREFIX } from "@/lib/app-error";

const mocks = vi.hoisted(() => ({
  getProject: vi.fn(),
  getProjectEngine: vi.fn(),
  createProjectFromTemplate: vi.fn(),
  importOverleafProjectCmd: vi.fn(),
  setProjectEngineCmd: vi.fn(),
  recordProjectTexSpec: vi.fn(),
  projectMutationGeneration: vi.fn(),
  gitRestore: vi.fn(),
  gitPull: vi.fn(),
  gitDiscard: vi.fn(),
  listFiles: vi.fn(),
  readFileContent: vi.fn(),
  writeFileContent: vi.fn(),
  logError: vi.fn(),
  notifyError: vi.fn(),
  toastInfo: vi.fn(),
  toastInfoUnique: vi.fn(),
  toastSuccess: vi.fn(),
  toastErrorUnique: vi.fn(),
  toastDismiss: vi.fn(),
  setMainDocCmd: vi.fn(),
  setProjectShellEscapeCmd: vi.fn(),
  deleteFile: vi.fn(),
  createFile: vi.fn(),
  importPathsIntoProject: vi.fn(),
  resetCompile: vi.fn(),
  stopCompile: vi.fn(async () => {}),
  compileBusy: false,
  mcpSetActiveProject: vi.fn(async () => {}),
  flushWysiwygPendingEdits: vi.fn(),
  invalidateWysiwygProjectSession: vi.fn(),
}));

vi.mock("@/lib/tauri", () => ({
  getProject: mocks.getProject,
  projectManifestHome: vi.fn(async () => "library"),
  getProjectEngine: mocks.getProjectEngine,
  createProjectFromTemplate: mocks.createProjectFromTemplate,
  importOverleafProjectCmd: mocks.importOverleafProjectCmd,
  setProjectEngineCmd: mocks.setProjectEngineCmd,
  recordProjectTexSpec: mocks.recordProjectTexSpec,
  projectMutationGeneration: mocks.projectMutationGeneration,
  gitRestore: mocks.gitRestore,
  gitPull: mocks.gitPull,
  gitDiscard: mocks.gitDiscard,
  listFiles: mocks.listFiles,
  listFileTree: async (projectId: string) => ({
    entries: await mocks.listFiles(projectId),
    truncated: false,
  }),
  readFileContent: mocks.readFileContent,
  writeFileContent: mocks.writeFileContent,
  setMainDocCmd: mocks.setMainDocCmd,
  setProjectShellEscapeCmd: mocks.setProjectShellEscapeCmd,
  deleteFile: mocks.deleteFile,
  createFile: mocks.createFile,
  importPathsIntoProject: mocks.importPathsIntoProject,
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
    errorUnique: mocks.toastErrorUnique,
    dismiss: mocks.toastDismiss,
  },
}));
vi.mock("@/store/diff", () => ({ useDiffStore: { getState: () => ({ clearActiveDiff: vi.fn() }) } }));
vi.mock("@/store/tab-order", () => ({ nextTabSeq: () => 1 }));
vi.mock("@/store/compile", () => ({
  compileIsBusy: () => mocks.compileBusy,
  useCompileStore: {
    getState: () => ({ reset: mocks.resetCompile, stopCompile: mocks.stopCompile }),
  },
}));
vi.mock("@/components/editor/wysiwyg/controller", () => ({
  flushWysiwygPendingEdits: mocks.flushWysiwygPendingEdits,
  invalidateWysiwygProjectSession: mocks.invalidateWysiwygProjectSession,
}));

import { projectCompatibilityFindings, SaveFlushError, useFilesStore } from "./files";
import { acquireEditorMutationLease, isEditorMutationLocked, registerEditorMutationOwner } from "@/lib/editor-mutation-lease";
import { useMcpApprovalStore } from "./mcp-approvals";
import { useSettingsStore } from "./settings";
import { registerNoteEditor } from "@/lib/open-note-editors";
import { noteEditorHandle } from "@/lib/tests/open-note-editor-fixtures";

let projectStateRevision = 10_000;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(async () => {
  mocks.writeFileContent.mockReset().mockResolvedValue(undefined);
  await useFilesStore.getState().closeProject();
  mocks.notifyError.mockReset();
  mocks.logError.mockReset().mockResolvedValue(undefined);
  mocks.toastInfo.mockReset();
  mocks.toastInfoUnique.mockReset();
  mocks.toastSuccess.mockReset();
  mocks.toastErrorUnique.mockReset();
  mocks.toastDismiss.mockReset();
  mocks.writeFileContent.mockReset().mockResolvedValue(undefined);
  mocks.getProject.mockReset().mockResolvedValue({ name: "Paper", kind: "", main_doc: "main.tex" });
  mocks.createProjectFromTemplate.mockReset().mockResolvedValue("templated-project");
  mocks.importOverleafProjectCmd.mockReset().mockResolvedValue("imported-project");
  mocks.setProjectEngineCmd.mockReset().mockResolvedValue(undefined);
  mocks.recordProjectTexSpec.mockReset().mockResolvedValue(undefined);
  mocks.projectMutationGeneration.mockReset().mockResolvedValue(0);
  mocks.listFiles.mockReset().mockResolvedValue([{ path: "main.tex", is_dir: false }]);
  mocks.readFileContent.mockReset().mockResolvedValue("hello");
  mocks.getProjectEngine.mockReset();
  mocks.gitRestore.mockReset().mockImplementation(async () => ({
    projectId: "project",
    revision: ++projectStateRevision,
    reason: "git-restore",
    filesChanged: true,
    mutationGeneration: 1,
    project: {
      name: "Paper",
      main_doc: "main.tex",
      engine: "latex",
      kind: "",
      allow_shell_escape: false,
      checkpoints: { mode: "engine_dependencies" },
    },
    engine: LATEX_ENGINE,
  }));
  mocks.gitPull.mockReset().mockImplementation(async () => ({
    message: "Pulled",
    outcome: "pulled",
    conflicts: [],
    state: await mocks.gitRestore(),
  }));
  mocks.gitDiscard.mockReset().mockImplementation(async () => mocks.gitRestore());
  mocks.setMainDocCmd.mockReset();
  mocks.setProjectShellEscapeCmd.mockReset();
  mocks.deleteFile.mockReset().mockResolvedValue(undefined);
  mocks.createFile.mockReset().mockResolvedValue({ path: "new.tex", generation: 1 });
  mocks.importPathsIntoProject.mockReset().mockResolvedValue({
    paths: ["imports/source"],
    generation: 1,
  });
  mocks.resetCompile.mockReset();
  mocks.mcpSetActiveProject.mockReset().mockResolvedValue(undefined);
  mocks.flushWysiwygPendingEdits.mockReset();
  mocks.invalidateWysiwygProjectSession.mockReset();
  useSettingsStore.setState({ defaultLatexEngine: "tectonic" });
  useMcpApprovalStore.getState().cancelAll();
});

function seedProjectMetadata() {
  const engine = {
    ...LATEX_ENGINE,
    id: "latexmk" as const,
    label: "LaTeX (latexmk)",
    allow_shell_escape: false,
  };
  useFilesStore.setState({
    projectId: "project",
    projectName: "Before",
    mainDoc: "main.tex",
    engine: LATEX_ENGINE,
    engineLoaded: true,
  });
  return engine;
}

describe("transactional project transitions", () => {
  it("closes the terminal dock before publishing a newly opened project", async () => {
    useSettingsStore.setState({ terminalOpen: true });
    mocks.getProjectEngine.mockResolvedValue(LATEX_ENGINE);

    const opening = useFilesStore.getState().openProject("project");
    await vi.waitFor(() => expect(useFilesStore.getState().projectId).toBe("project"));

    expect(useSettingsStore.getState()).toMatchObject({
      terminalOpen: false,
    });
    await opening;
  });

  it("applies authoritative project metadata events and ignores an older revision", async () => {
    const engine = seedProjectMetadata();
    const revision = ++projectStateRevision;

    await useFilesStore.getState().applyProjectStateChanged({
      projectId: "project",
      revision,
      reason: "git-pull",
      filesChanged: false,
      mutationGeneration: 7,
      project: {
        name: "After",
        main_doc: "paper.tex",
        engine: "latexmk",
        kind: "document",
        allow_shell_escape: false,
        checkpoints: { mode: "engine_dependencies" },
      },
      engine,
    });
    expect(useFilesStore.getState()).toMatchObject({
      projectName: "After",
      projectKind: "document",
      mainDoc: "paper.tex",
      engine,
      engineLoaded: true,
    });

    await useFilesStore.getState().applyProjectStateChanged({
      projectId: "project",
      revision: revision - 1,
      reason: "stale",
      filesChanged: false,
      mutationGeneration: 6,
      project: {
        name: "Stale",
        main_doc: "stale.tex",
        engine: "latex",
        kind: "",
        allow_shell_escape: false,
        checkpoints: { mode: "engine_dependencies" },
      },
      engine: LATEX_ENGINE,
    });
    expect(useFilesStore.getState().projectName).toBe("After");
    expect(useFilesStore.getState().mainDoc).toBe("paper.tex");
  });

  it("publishes a changed worktree and its reloaded buffers atomically", async () => {
    const updatedTree = [
      { path: "main.tex", is_dir: false },
      { path: "new.tex", is_dir: false },
    ];
    mocks.listFiles.mockResolvedValue(updatedTree);
    mocks.readFileContent.mockResolvedValue("remote revision");
    useFilesStore.setState({
      projectId: "project",
      projectName: "Before",
      mainDoc: "main.tex",
      engine: LATEX_ENGINE,
      engineLoaded: true,
      tree: [{ path: "main.tex", is_dir: false }],
      files: {
        "main.tex": { content: "old revision", dirty: false },
        "removed.tex": { content: "removed", dirty: false },
      },
      openTabs: ["main.tex", "removed.tex"],
      tabOrder: { "main.tex": 1, "removed.tex": 2 },
      activePath: "removed.tex",
    });

    await useFilesStore.getState().applyProjectStateChanged({
      projectId: "project",
      revision: ++projectStateRevision,
      reason: "git-pull",
      filesChanged: true,
      mutationGeneration: 8,
      project: {
        name: "After",
        main_doc: "main.tex",
        engine: "latex",
        kind: "",
        allow_shell_escape: false,
        checkpoints: { mode: "engine_dependencies" },
      },
      engine: LATEX_ENGINE,
    });

    expect(useFilesStore.getState()).toMatchObject({
      projectName: "After",
      tree: updatedTree,
      files: { "main.tex": { content: "remote revision", dirty: false } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });
    expect(useFilesStore.getState().files["removed.tex"]).toBeUndefined();
  });

  it("keeps a local edit dirty when a project reload overtakes its save", async () => {
    const staleWrite = deferred<void>();
    mocks.writeFileContent
      .mockImplementationOnce(() => staleWrite.promise)
      .mockResolvedValue(undefined);
    useFilesStore.setState({
      projectId: "project",
      files: { "main.tex": { content: "local edit", dirty: true } },
      tree: [{ path: "main.tex", is_dir: false }],
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });

    const saving = useFilesStore.getState().saveFile("main.tex");
    await vi.waitFor(() => expect(mocks.writeFileContent).toHaveBeenCalledTimes(1));
    await useFilesStore.getState().applyProjectStateChanged({
      projectId: "project",
      revision: ++projectStateRevision,
      reason: "git-pull",
      filesChanged: true,
      mutationGeneration: 8,
      project: {
        name: "Paper",
        main_doc: "main.tex",
        engine: "latex",
        kind: "",
        allow_shell_escape: false,
        checkpoints: { mode: "engine_dependencies" },
      },
      engine: LATEX_ENGINE,
    });

    staleWrite.resolve();
    await saving;
    expect(useFilesStore.getState().files["main.tex"]).toEqual({
      content: "local edit",
      dirty: true,
    });

    await useFilesStore.getState().saveFile("main.tex");
    expect(mocks.writeFileContent).toHaveBeenCalledTimes(2);
    expect(useFilesStore.getState().files["main.tex"].dirty).toBe(false);
  });

  it("restarts an in-flight project open when an authoritative event lands between reads", async () => {
    const staleMeta = deferred<{
      name: string;
      kind: string;
      main_doc: string;
      engine: string;
    }>();
    mocks.getProject
      .mockReset()
      .mockReturnValueOnce(staleMeta.promise)
      .mockResolvedValue({
        name: "Authoritative",
        kind: "",
        main_doc: "main.tex",
        engine: "latex",
      });
    mocks.getProjectEngine.mockResolvedValue(LATEX_ENGINE);

    const opening = useFilesStore.getState().openProject("project");
    await vi.waitFor(() => expect(useFilesStore.getState().projectId).toBe("project"));
    await useFilesStore.getState().applyProjectStateChanged({
      projectId: "project",
      revision: ++projectStateRevision,
      reason: "git-pull",
      filesChanged: false,
      mutationGeneration: 9,
      project: {
        name: "Authoritative",
        main_doc: "main.tex",
        engine: "latex",
        kind: "",
        allow_shell_escape: false,
        checkpoints: { mode: "engine_dependencies" },
      },
      engine: LATEX_ENGINE,
    });
    staleMeta.resolve({
      name: "Stale",
      kind: "",
      main_doc: "main.tex",
      engine: "latex",
    });
    await opening;

    await vi.waitFor(() => expect(mocks.getProject).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(useFilesStore.getState().loading).toBe(false));
    expect(useFilesStore.getState().projectName).toBe("Authoritative");
  });

  it("keeps imported projects on the backend's safe engine even when system TeX is the default", async () => {
    useSettingsStore.setState({ defaultLatexEngine: "latexmk" });
    mocks.getProject.mockResolvedValue({
      name: "Imported",
      kind: "",
      main_doc: "main.tex",
      engine: "latex",
    });
    mocks.getProjectEngine.mockResolvedValue(LATEX_ENGINE);

    await expect(
      useFilesStore.getState().importProject("/tmp/untrusted-project.zip"),
    ).resolves.toBe("imported-project");

    expect(mocks.importOverleafProjectCmd).toHaveBeenCalledWith(
      "/tmp/untrusted-project.zip",
    );
    expect(mocks.setProjectEngineCmd).not.toHaveBeenCalled();
    expect(mocks.recordProjectTexSpec).not.toHaveBeenCalled();
    expect(useFilesStore.getState().engine).toEqual(LATEX_ENGINE);
  });

  it("keeps downloaded and custom templates on the backend's safe engine", async () => {
    useSettingsStore.setState({ defaultLatexEngine: "latexmk" });
    mocks.getProject.mockResolvedValue({
      name: "Templated",
      kind: "",
      main_doc: "main.tex",
      engine: "latex",
    });
    mocks.getProjectEngine.mockResolvedValue(LATEX_ENGINE);

    await expect(
      useFilesStore
        .getState()
        .createFromTemplate("Templated", "downloaded-template", "blue"),
    ).resolves.toBe("templated-project");

    expect(mocks.createProjectFromTemplate).toHaveBeenCalledWith(
      "Templated",
      "downloaded-template",
      "blue",
    );
    expect(mocks.setProjectEngineCmd).not.toHaveBeenCalled();
    expect(mocks.recordProjectTexSpec).not.toHaveBeenCalled();
    expect(useFilesStore.getState().engine).toEqual(LATEX_ENGINE);
  });

  it("drains old writes and publishes restored buffers with the restored tree atomically", async () => {
    const write = deferred<void>();
    const restoredRead = deferred<string>();
    const oldTree = [{ path: "main.tex", is_dir: false }];
    const restoredTree = [
      { path: "main.tex", is_dir: false },
      { path: "restored.tex", is_dir: false },
    ];
    mocks.writeFileContent.mockReturnValue(write.promise);
    mocks.listFiles.mockResolvedValue(restoredTree);
    mocks.readFileContent.mockReturnValue(restoredRead.promise);
    useFilesStore.setState({
      projectId: "project",
      tree: oldTree,
      files: {
        "main.tex": { content: "stale buffer", dirty: true },
      },
      openTabs: ["main.tex"],
      tabOrder: { "main.tex": 1 },
      activePath: "main.tex",
      loading: false,
    });

    const saving = useFilesStore.getState().saveFile("main.tex");
    await vi.waitFor(() =>
      expect(mocks.writeFileContent).toHaveBeenCalledWith(
        "project",
        "main.tex",
        "stale buffer",
        expect.any(Number),
      ),
    );
    const restoring =
      useFilesStore.getState().restoreFromGit("project", "restored-oid");
    await Promise.resolve();
    expect(mocks.gitRestore).not.toHaveBeenCalled();

    write.resolve();
    await saving;
    await vi.waitFor(() =>
      expect(mocks.readFileContent).toHaveBeenCalledWith(
        "project",
        "main.tex",
      ),
    );
    expect(useFilesStore.getState()).toMatchObject({
      tree: oldTree,
      files: {
        "main.tex": {
          content: "stale buffer",
        },
      },
      loading: true,
    });

    restoredRead.resolve("restored buffer");
    await restoring;
    expect(mocks.gitRestore).toHaveBeenCalledWith(
      "project",
      "restored-oid",
      0,
    );
    expect(useFilesStore.getState()).toMatchObject({
      tree: restoredTree,
      files: {
        "main.tex": {
          content: "restored buffer",
          dirty: false,
        },
      },
      openTabs: ["main.tex"],
      activePath: "main.tex",
      loading: false,
    });
  });

  it("flushes an unsaved buffer before restoring a Source Control version", async () => {
    const write = deferred<void>();
    mocks.writeFileContent.mockReturnValue(write.promise);
    useFilesStore.setState({
      projectId: "project",
      tree: [{ path: "main.tex", is_dir: false }],
      files: { "main.tex": { content: "unsaved local edit", dirty: true } },
      openTabs: ["main.tex"],
      tabOrder: { "main.tex": 1 },
      activePath: "main.tex",
    });

    const restoring = useFilesStore
      .getState()
      .restoreFromGit("project", "restored-oid");
    await vi.waitFor(() =>
      expect(mocks.writeFileContent).toHaveBeenCalledWith(
        "project",
        "main.tex",
        "unsaved local edit",
        expect.any(Number),
      ),
    );
    expect(mocks.gitRestore).not.toHaveBeenCalled();

    write.resolve();
    await restoring;
    expect(mocks.gitRestore).toHaveBeenCalledWith("project", "restored-oid", 0);
  });

  it("does not run a queued Git restore against a different open project", async () => {
    const firstRestore = deferred<{
      projectId: string;
      revision: number;
      reason: string;
      filesChanged: boolean;
      mutationGeneration: number;
      project: {
        name: string;
        main_doc: string;
        engine: string;
        kind: string;
        allow_shell_escape: boolean;
        checkpoints: {
          mode: string;
        };
      };
      engine: typeof LATEX_ENGINE;
    }>();
    mocks.gitRestore.mockReturnValueOnce(firstRestore.promise);
    useFilesStore.setState({ projectId: "project-a", loading: false });

    const blocking = useFilesStore
      .getState()
      .restoreFromGit("project-a", "blocking-oid");
    await vi.waitFor(() =>
      expect(mocks.gitRestore).toHaveBeenCalledWith(
        "project-a",
        "blocking-oid",
        0,
      ),
    );
    const stale = useFilesStore
      .getState()
      .restoreFromGit("project-a", "stale-oid");
    useFilesStore.setState({ projectId: "project-b", loading: false });

    firstRestore.resolve({
      projectId: "project-a",
      revision: ++projectStateRevision,
      reason: "git-restore",
      filesChanged: true,
      mutationGeneration: 1,
      project: {
        name: "Project A",
        main_doc: "main.tex",
        engine: "latex",
        kind: "",
        allow_shell_escape: false,
        checkpoints: {
          mode: "engine_dependencies",
        },
      },
      engine: LATEX_ENGINE,
    });
    await blocking;

    await expect(stale).rejects.toThrow(
      "The open project changed before the Git restore started.",
    );
    expect(mocks.gitRestore).not.toHaveBeenCalledWith(
      "project-b",
      "stale-oid",
      expect.any(Number),
    );
  });

  it("writes every dirty buffer before closing and only then clears project state", async () => {
    const first = deferred<void>();
    const second = deferred<void>();
    mocks.writeFileContent.mockImplementation(
      (_projectId: string, path: string) =>
        path === "main.tex" ? first.promise : second.promise,
    );
    useFilesStore.setState({
      projectId: "old-project",
      files: {
        "main.tex": { content: "main changes", dirty: true },
        "notes.tex": { content: "notes changes", dirty: true },
      },
      openTabs: ["main.tex", "notes.tex"],
      activePath: "notes.tex",
    });

    const closing = useFilesStore.getState().closeProject();
    await vi.waitFor(() => expect(mocks.writeFileContent).toHaveBeenCalledTimes(2));
    expect(useFilesStore.getState().projectId).toBe("old-project");
    expect(useFilesStore.getState().files["main.tex"].content).toBe("main changes");

    first.resolve();
    second.resolve();
    await closing;

    expect(mocks.writeFileContent).toHaveBeenCalledWith(
      "old-project",
      "main.tex",
      "main changes",
      expect.any(Number),
    );
    expect(mocks.writeFileContent).toHaveBeenCalledWith(
      "old-project",
      "notes.tex",
      "notes changes",
      expect.any(Number),
    );
    expect(useFilesStore.getState().projectId).toBeNull();
    expect(useFilesStore.getState().files).toEqual({});
  });

  it("rejects pending external approvals when their project closes", async () => {
    useFilesStore.setState({
      projectId: "old-project",
      files: {},
      openTabs: [],
      activePath: null,
    });
    const pending = useMcpApprovalStore.getState().request({
      tool: "run_command",
      summary: "$ touch should-not-run",
    });

    await useFilesStore.getState().closeProject();

    expect(useMcpApprovalStore.getState().queue).toEqual([]);
    await expect(pending).resolves.toBe(false);
  });

  it("flushes pending Visual edits before collecting dirty buffers for close", async () => {
    useFilesStore.setState({
      projectId: "project",
      files: { "main.tex": { content: "persisted source", dirty: false } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });
    mocks.flushWysiwygPendingEdits.mockImplementation(() => {
      useFilesStore.getState().setContent("main.tex", "pending visual edit");
    });

    await useFilesStore.getState().closeProject();

    expect(mocks.flushWysiwygPendingEdits).toHaveBeenCalledTimes(1);
    expect(mocks.invalidateWysiwygProjectSession).toHaveBeenCalledTimes(1);
    expect(mocks.writeFileContent).toHaveBeenCalledWith(
      "project",
      "main.tex",
      "pending visual edit",
      expect.any(Number),
    );
  });

  it("flushes the old project before loading a different project", async () => {
    const write = deferred<void>();
    mocks.writeFileContent.mockReturnValue(write.promise);
    mocks.getProject.mockResolvedValue({
      name: "Replacement",
      kind: "",
      main_doc: "main.tex",
    });
    mocks.getProjectEngine.mockResolvedValue(LATEX_ENGINE);
    mocks.readFileContent.mockResolvedValue("replacement content");
    useFilesStore.setState({
      projectId: "old-project",
      files: { "main.tex": { content: "unsaved", dirty: true } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });

    const opening = useFilesStore.getState().openProject("replacement");
    await vi.waitFor(() =>
      expect(mocks.writeFileContent).toHaveBeenCalledWith(
        "old-project",
        "main.tex",
        "unsaved",
        expect.any(Number),
      ),
    );
    expect(mocks.getProject).not.toHaveBeenCalled();
    expect(useFilesStore.getState().projectId).toBe("old-project");

    write.resolve();
    await opening;

    expect(mocks.getProject).toHaveBeenCalledWith("replacement");
    expect(mocks.invalidateWysiwygProjectSession).toHaveBeenCalledTimes(1);
    expect(useFilesStore.getState().projectId).toBe("replacement");
    expect(useFilesStore.getState().files["main.tex"].content).toBe("replacement content");
  });

  it("rejects queued Git mutations when their clicked project is no longer active", async () => {
    const write = deferred<void>();
    mocks.writeFileContent.mockReturnValue(write.promise);
    mocks.getProject.mockResolvedValue({
      name: "Replacement",
      kind: "",
      main_doc: "main.tex",
    });
    mocks.getProjectEngine.mockResolvedValue(LATEX_ENGINE);
    mocks.readFileContent.mockResolvedValue("replacement content");
    useFilesStore.setState({
      projectId: "old-project",
      files: { "main.tex": { content: "unsaved", dirty: true } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });

    const opening = useFilesStore.getState().openProject("replacement");
    await vi.waitFor(() => expect(mocks.writeFileContent).toHaveBeenCalledTimes(1));
    const pulling = useFilesStore.getState().pullFromGit("old-project");
    const discarding = useFilesStore
      .getState()
      .discardFromGit("old-project", "main.tex");

    write.resolve();
    await opening;
    const results = await Promise.allSettled([pulling, discarding]);

    expect(results).toEqual([
      {
        status: "rejected",
        reason: expect.objectContaining({
          message: expect.stringMatching(/project changed before the Git pull/u),
        }),
      },
      {
        status: "rejected",
        reason: expect.objectContaining({
          message: expect.stringMatching(/project changed before discarding Git changes/u),
        }),
      },
    ]);
    expect(useFilesStore.getState().projectId).toBe("replacement");
    expect(mocks.gitPull).not.toHaveBeenCalled();
    expect(mocks.gitDiscard).not.toHaveBeenCalled();
  });

  it("rejects pending external approvals when opening a different project", async () => {
    mocks.getProject.mockResolvedValue({
      name: "Replacement",
      kind: "",
      main_doc: "main.tex",
    });
    mocks.getProjectEngine.mockResolvedValue(LATEX_ENGINE);
    mocks.readFileContent.mockResolvedValue("replacement content");
    useFilesStore.setState({
      projectId: "old-project",
      files: {},
      openTabs: [],
      activePath: null,
    });
    const pending = useMcpApprovalStore.getState().request({
      tool: "run_command",
      summary: "$ touch should-not-run",
      projectId: "old-project",
    });

    await useFilesStore.getState().openProject("replacement");

    expect(useFilesStore.getState().projectId).toBe("replacement");
    expect(useMcpApprovalStore.getState().queue).toEqual([]);
    await expect(pending).resolves.toBe(false);
  });

  it("keeps the current project open when a transition save fails", async () => {
    const failure = new Error("disk full");
    mocks.writeFileContent.mockRejectedValue(failure);
    useFilesStore.setState({
      projectId: "old-project",
      projectName: "Old project",
      files: { "main.tex": { content: "must survive", dirty: true } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });

    await useFilesStore.getState().closeProject();

    expect(useFilesStore.getState().projectId).toBe("old-project");
    expect(useFilesStore.getState().files["main.tex"]).toEqual({
      content: "must survive",
      dirty: true,
    });
    expect(useFilesStore.getState().loading).toBe(false);
    expect(mocks.notifyError).not.toHaveBeenCalled();
    expect(useFilesStore.getState().saveBlocked).toEqual({
      action: "close",
      targetProjectId: null,
      failures: [{ path: "main.tex", reason: failure.message }],
    });
  });

  it("orders a newer close flush behind an older in-flight save", async () => {
    const oldWrite = deferred<{ generation: number }>();
    const newWrite = deferred<{ generation: number }>();
    mocks.writeFileContent
      .mockImplementationOnce(() => oldWrite.promise)
      .mockImplementationOnce(() => newWrite.promise);
    useFilesStore.setState({
      projectId: "project",
      files: { "main.tex": { content: "old snapshot", dirty: true } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });

    const saving = useFilesStore.getState().saveFile("main.tex");
    await vi.waitFor(() => expect(mocks.writeFileContent).toHaveBeenCalledTimes(1));
    useFilesStore.setState({
      files: { "main.tex": { content: "new snapshot", dirty: true } },
    });
    const closing = useFilesStore.getState().closeProject();

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mocks.writeFileContent).toHaveBeenCalledTimes(1);
    oldWrite.resolve({ generation: 8 });
    await saving;
    await vi.waitFor(() => expect(mocks.writeFileContent).toHaveBeenCalledTimes(2));
    expect(useFilesStore.getState().projectId).toBe("project");
    newWrite.resolve({ generation: 9 });
    await closing;

    expect(mocks.writeFileContent.mock.calls.map((call) => call[2])).toEqual([
      "old snapshot",
      "new snapshot",
    ]);
    expect(mocks.writeFileContent.mock.calls.map((call) => call[3])).toEqual([0, 8]);
    expect(useFilesStore.getState().projectId).toBeNull();
  });

  it("retries a dirty snapshot after a stale generation conflict", async () => {
    vi.useFakeTimers();
    try {
      mocks.projectMutationGeneration
        .mockReset()
        .mockResolvedValueOnce(7)
        .mockResolvedValue(8);
      mocks.writeFileContent
        .mockRejectedValueOnce(new Error("mutation conflict at generation 8: target changed"))
        .mockResolvedValueOnce({ generation: 9 });
      useFilesStore.setState({
        projectId: "project",
        files: { "main.tex": { content: "local snapshot", dirty: true } },
        openTabs: ["main.tex"],
        activePath: "main.tex",
      });

      await expect(useFilesStore.getState().saveFile("main.tex")).rejects.toThrow(
        "mutation conflict",
      );
      expect(useFilesStore.getState().files["main.tex"].dirty).toBe(true);

      await vi.advanceTimersByTimeAsync(1_500);
      await vi.waitFor(() => expect(mocks.writeFileContent).toHaveBeenCalledTimes(2));
      expect(mocks.writeFileContent.mock.calls.map((call) => call[3])).toEqual([7, 8]);
      expect(useFilesStore.getState().files["main.tex"].dirty).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("retries an additive import after a stale generation conflict", async () => {
    mocks.projectMutationGeneration
      .mockReset()
      .mockResolvedValueOnce(7)
      .mockResolvedValueOnce(8);
    mocks.importPathsIntoProject
      .mockRejectedValueOnce(
        new Error("mutation conflict at generation 8: the target changed after expectedGeneration"),
      )
      .mockResolvedValueOnce({ paths: ["imports/source"], generation: 9 });
    useFilesStore.setState({ projectId: "project" });

    await useFilesStore.getState().importPaths("imports", ["/tmp/source"]);

    expect(mocks.importPathsIntoProject).toHaveBeenCalledTimes(2);
    expect(mocks.importPathsIntoProject.mock.calls.map((call) => call[3])).toEqual([7, 8]);
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });
});

describe("create collision contract", () => {
  it("opens the file the backend actually created when keep-both diverts the name", async () => {
    mocks.createFile.mockResolvedValue({ path: "notes (2).tex", generation: 3 });
    useFilesStore.setState({ projectId: "project" });

    await useFilesStore.getState().createFile("notes.tex", false, "keep_both");

    expect(mocks.createFile).toHaveBeenCalledWith("project", "notes.tex", false, "keep_both");
    expect(useFilesStore.getState().activePath).toBe("notes (2).tex");
  });

  it("propagates a create conflict without opening anything", async () => {
    const conflict = Object.assign(new Error("A file or folder already exists at notes.tex."), {
      name: "FileConflictError",
      destination: "notes.tex",
      suggestedDestination: "notes (2).tex",
    });
    mocks.createFile.mockRejectedValue(conflict);
    useFilesStore.setState({ projectId: "project" });

    await expect(useFilesStore.getState().createFile("notes.tex", false)).rejects.toBe(conflict);

    expect(useFilesStore.getState().activePath).toBeNull();
  });
});

describe("clean-buffer saves", () => {
  it("does not write a buffer that has no unsaved changes", async () => {
    useFilesStore.setState({
      projectId: "project",
      files: { "main.tex": { content: "unchanged", dirty: false } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });

    await useFilesStore.getState().saveFile("main.tex");
    await useFilesStore.getState().saveActive();

    expect(mocks.writeFileContent).not.toHaveBeenCalled();
  });

  it("still writes a dirty buffer", async () => {
    useFilesStore.setState({
      projectId: "project",
      files: { "main.tex": { content: "edited", dirty: true } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });

    await useFilesStore.getState().saveFile("main.tex");

    expect(mocks.writeFileContent).toHaveBeenCalledWith(
      "project",
      "main.tex",
      "edited",
      expect.any(Number),
    );
  });
});

describe("transactional quit flush", () => {
  it("writes every dirty buffer before the quit flush resolves", async () => {
    const first = deferred<void>();
    const second = deferred<void>();
    mocks.writeFileContent.mockImplementation(
      (_projectId: string, path: string) =>
        path === "main.tex" ? first.promise : second.promise,
    );
    useFilesStore.setState({
      projectId: "project",
      files: {
        "main.tex": { content: "main changes", dirty: true },
        "notes.tex": { content: "notes changes", dirty: true },
      },
      openTabs: ["main.tex", "notes.tex"],
      activePath: "main.tex",
    });

    let settled = false;
    const flushing = useFilesStore
      .getState()
      .flushForQuit()
      .finally(() => {
        settled = true;
      });
    await vi.waitFor(() => expect(mocks.writeFileContent).toHaveBeenCalledTimes(2));
    expect(settled).toBe(false);

    first.resolve();
    second.resolve();
    await flushing;

    expect(mocks.flushWysiwygPendingEdits).toHaveBeenCalledTimes(1);
    expect(mocks.writeFileContent).toHaveBeenCalledWith(
      "project",
      "main.tex",
      "main changes",
      expect.any(Number),
    );
    expect(mocks.writeFileContent).toHaveBeenCalledWith(
      "project",
      "notes.tex",
      "notes changes",
      expect.any(Number),
    );
    expect(useFilesStore.getState().files["main.tex"].dirty).toBe(false);
    expect(useFilesStore.getState().files["notes.tex"].dirty).toBe(false);
    expect(useFilesStore.getState().projectId).toBe("project");
  });

  it("rejects and keeps buffers dirty when a quit-flush save fails", async () => {
    const failure = new Error("disk full");
    mocks.writeFileContent.mockRejectedValue(failure);
    useFilesStore.setState({
      projectId: "project",
      files: { "main.tex": { content: "must survive", dirty: true } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });

    await expect(useFilesStore.getState().flushForQuit()).rejects.toThrow(
      "main.tex: disk full",
    );

    expect(useFilesStore.getState().projectId).toBe("project");
    expect(useFilesStore.getState().files["main.tex"]).toEqual({
      content: "must survive",
      dirty: true,
    });
  });

  it("resolves without writing when no project is open", async () => {
    await useFilesStore.getState().flushForQuit();

    expect(mocks.writeFileContent).not.toHaveBeenCalled();
  });

  it("saves open notes before quitting, even with no project open", async () => {
    const flush = vi.fn(async () => null);
    const stop = registerNoteEditor("bench", noteEditorHandle({ title: () => "Bench notes", timedOut: () => "slow", flush }));
    try {
      await useFilesStore.getState().flushForQuit();
    } finally {
      stop();
    }
    expect(flush).toHaveBeenCalledOnce();
  });

  it("counts notes that could not be saved with the project files that could not", async () => {
    mocks.writeFileContent.mockRejectedValue(new Error("disk full"));
    useFilesStore.setState({
      projectId: "project",
      files: { "main.tex": { content: "must survive", dirty: true } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });
    const stop = registerNoteEditor(
      "bench",
      noteEditorHandle({ title: () => "Bench notes", timedOut: () => "slow", flush: async () => "locked" }),
    );
    try {
      const error = await useFilesStore.getState().flushForQuit().catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(SaveFlushError);
      expect((error as SaveFlushError).failures).toEqual([
        { path: "main.tex", reason: "disk full" },
        { path: "Bench notes", reason: "locked" },
      ]);
      mocks.writeFileContent.mockResolvedValue(undefined);
      await expect(useFilesStore.getState().flushForQuit()).rejects.toThrow("Bench notes: locked");
      useFilesStore.setState({ files: {} });
      const project = new Error("Project changed while its files were being saved.");
      vi.spyOn(useFilesStore.getState(), "saveAllDirty").mockRejectedValueOnce(project);
      const mixed = await useFilesStore.getState().flushForQuit().catch((caught: unknown) => caught);
      expect((mixed as SaveFlushError).failures).toEqual([
        { path: "project", reason: project.message },
        { path: "Bench notes", reason: "locked" },
      ]);
    } finally {
      stop();
    }
    const project = new Error("other");
    vi.spyOn(useFilesStore.getState(), "saveAllDirty").mockRejectedValueOnce(project);
    await expect(useFilesStore.getState().flushForQuit()).rejects.toBe(project);
  });

  it("runs behind an in-flight project transition instead of interleaving with it", async () => {
    const write = deferred<void>();
    mocks.writeFileContent.mockImplementation(() => write.promise);
    useFilesStore.setState({
      projectId: "project",
      files: { "main.tex": { content: "closing changes", dirty: true } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });

    const closing = useFilesStore.getState().closeProject();
    let flushing: Promise<void>;
    try {
      flushing = useFilesStore.getState().flushForQuit();
      await vi.waitFor(() => expect(mocks.writeFileContent).toHaveBeenCalledTimes(1));
    } finally {
      write.resolve();
    }
    await closing;
    await flushing;

    expect(mocks.writeFileContent).toHaveBeenCalledTimes(1);
  });
});

describe("writing a file of a project that is not open", () => {
  it("writes a closed project's file at the generation it reads for that project", async () => {
    useFilesStore.setState({ projectId: "workspace", files: {} });
    mocks.projectMutationGeneration.mockResolvedValue(7);
    mocks.writeFileContent.mockResolvedValue({ generation: 8 });
    await useFilesStore.getState().writeProjectFile("note-1", "note.md", "a\nb\n", { closedProject: true, crlf: true });
    expect(mocks.projectMutationGeneration).toHaveBeenCalledWith("note-1");
    expect(mocks.writeFileContent).toHaveBeenCalledWith("note-1", "note.md", "a\r\nb\r\n", 7);
    expect(useFilesStore.getState().projectId).toBe("workspace");
  });

  it("refuses to write a project that is not open without the option", async () => {
    useFilesStore.setState({ projectId: "workspace", files: {} });
    await expect(useFilesStore.getState().writeProjectFile("note-1", "note.md", "a\n")).rejects.toThrow(
      "Project changed before the external mutation could run.",
    );
    expect(mocks.writeFileContent).not.toHaveBeenCalled();
  });
});

describe("external filesystem reconciliation", () => {
  it("preserves a dirty local edit after an external write races an in-flight save", async () => {
    const staleWrite = deferred<void>();
    mocks.writeFileContent
      .mockImplementationOnce(() => staleWrite.promise)
      .mockResolvedValue(undefined);
    useFilesStore.setState({
      projectId: "project",
      files: { "main.tex": { content: "stale local edit", dirty: true } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });

    const saving = useFilesStore.getState().saveFile("main.tex");
    await vi.waitFor(() => expect(mocks.writeFileContent).toHaveBeenCalledTimes(1));
    useFilesStore
      .getState()
      .applyExternalWrite("project", "main.tex", "external edit");

    expect(useFilesStore.getState().files["main.tex"]).toEqual({
      content: "stale local edit",
      dirty: true,
    });
    expect(mocks.writeFileContent).toHaveBeenCalledTimes(1);

    staleWrite.resolve();
    await saving;
    await vi.waitFor(() => expect(mocks.writeFileContent).toHaveBeenCalledTimes(2));
    expect(mocks.writeFileContent.mock.calls.map((call) => call[2])).toEqual([
      "stale local edit",
      "stale local edit",
    ]);
    await vi.waitFor(() =>
      expect(useFilesStore.getState().files["main.tex"]).toEqual({
        content: "stale local edit",
        dirty: false,
      }),
    );
    expect(mocks.logError).toHaveBeenCalledWith("external write kept local edit", "main.tex");
    expect(mocks.toastInfo).not.toHaveBeenCalled();
  });

  it("applies an external write directly when the local buffer is clean", () => {
    useFilesStore.setState({
      projectId: "project",
      files: { "main.tex": { content: "old", dirty: false } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });

    useFilesStore.getState().applyExternalWrite("project", "main.tex", "external edit");

    expect(useFilesStore.getState().files["main.tex"]).toEqual({
      content: "external edit",
      dirty: false,
    });
    expect(mocks.writeFileContent).not.toHaveBeenCalled();
  });

  it("remaps every open descendant when an external folder is renamed", () => {
    useFilesStore.setState({
      projectId: "project",
      files: {
        "chapters/one.tex": { content: "one", dirty: false },
        "chapters/nested/two.tex": { content: "two", dirty: true },
        "main.tex": { content: "main", dirty: false },
      },
      openTabs: ["chapters/one.tex", "chapters/nested/two.tex", "main.tex"],
      tabOrder: { "chapters/one.tex": 1, "chapters/nested/two.tex": 2, "main.tex": 3 },
      activePath: "chapters/nested/two.tex",
    });

    useFilesStore.getState().applyExternalRename("project", "chapters", "sections");

    expect(useFilesStore.getState()).toMatchObject({
      files: {
        "sections/one.tex": { content: "one", dirty: false },
        "sections/nested/two.tex": { content: "two", dirty: true },
        "main.tex": { content: "main", dirty: false },
      },
      openTabs: ["sections/one.tex", "sections/nested/two.tex", "main.tex"],
      tabOrder: { "sections/one.tex": 1, "sections/nested/two.tex": 2, "main.tex": 3 },
      activePath: "sections/nested/two.tex",
    });
    expect(useFilesStore.getState().files["chapters/one.tex"]).toBeUndefined();
    expect(Object.keys(useFilesStore.getState().files).sort()).toEqual([
      "main.tex",
      "sections/nested/two.tex",
      "sections/one.tex",
    ]);
  });

  it("remaps the persisted main-document identity and reloads its engine", async () => {
    mocks.getProjectEngine.mockResolvedValue(LATEX_ENGINE);
    useFilesStore.setState({
      projectId: "project",
      mainDoc: "chapters/main.tex",
      files: { "chapters/main.tex": { content: "main", dirty: false } },
      openTabs: ["chapters/main.tex"],
      activePath: "chapters/main.tex",
    });

    expect(
      useFilesStore.getState().applyExternalRename("project", "chapters", "sections"),
    ).toBe(true);

    expect(useFilesStore.getState().mainDoc).toBe("sections/main.tex");
    await vi.waitFor(() => expect(mocks.resetCompile).toHaveBeenCalledOnce());
    expect(mocks.getProjectEngine).toHaveBeenCalledWith("project");
    expect(useFilesStore.getState()).toMatchObject({
      engine: LATEX_ENGINE,
      engineLoaded: true,
      engineError: null,
    });
  });

  it("drops every open descendant and tab-order entry after an external folder delete", () => {
    useFilesStore.setState({
      projectId: "project",
      files: {
        "chapters/one.tex": { content: "one", dirty: false },
        "chapters/nested/two.tex": { content: "two", dirty: false },
        "main.tex": { content: "main", dirty: false },
      },
      openTabs: ["chapters/one.tex", "chapters/nested/two.tex", "main.tex"],
      tabOrder: { "chapters/one.tex": 1, "chapters/nested/two.tex": 2, "main.tex": 3 },
      activePath: "chapters/one.tex",
    });

    useFilesStore.getState().applyExternalDelete("project", "chapters");

    expect(useFilesStore.getState()).toMatchObject({
      files: { "main.tex": { content: "main", dirty: false } },
      openTabs: ["main.tex"],
      tabOrder: { "main.tex": 3 },
      activePath: "main.tex",
    });
    expect(Object.keys(useFilesStore.getState().files)).toEqual(["main.tex"]);
    expect(Object.keys(useFilesStore.getState().tabOrder)).toEqual(["main.tex"]);
  });

  it("restores a dirty buffer when an external delete races a local edit", async () => {
    useFilesStore.setState({
      projectId: "project",
      files: { "notes.tex": { content: "unsaved", dirty: true } },
      openTabs: ["notes.tex"],
      tabOrder: { "notes.tex": 1 },
      activePath: "notes.tex",
    });

    const applied = useFilesStore.getState().applyExternalDelete("project", "notes.tex");

    expect(applied).toBe(false);
    expect(useFilesStore.getState().files["notes.tex"]).toEqual({
      content: "unsaved",
      dirty: true,
    });
    await vi.waitFor(() =>
      expect(mocks.writeFileContent).toHaveBeenCalledWith(
        "project",
        "notes.tex",
        "unsaved",
        expect.any(Number),
      ),
    );
    await vi.waitFor(() =>
      expect(useFilesStore.getState().files["notes.tex"]).toEqual({
        content: "unsaved",
        dirty: false,
      }),
    );
  });
});

describe("MCP active-project synchronization", () => {
  it("clears the backend target when the project closes", async () => {
    useFilesStore.setState({ projectId: "project", files: {} });

    await useFilesStore.getState().closeProject();

    expect(mocks.mcpSetActiveProject).toHaveBeenLastCalledWith(null);
    expect(useFilesStore.getState().projectId).toBeNull();
  });

  it("never publishes a project id that fails validation/loading", async () => {
    mocks.getProject.mockRejectedValue(new Error("missing project"));

    await useFilesStore.getState().openProject("missing");

    expect(mocks.mcpSetActiveProject.mock.calls).toEqual([[null], [null]]);
    expect(useFilesStore.getState().projectId).toBeNull();
  });

  it("publishes a validated project after first clearing the old target", async () => {
    mocks.getProjectEngine.mockResolvedValue(LATEX_ENGINE);

    await useFilesStore.getState().openProject("project");

    expect(mocks.mcpSetActiveProject.mock.calls.slice(0, 2)).toEqual([
      [null],
      ["project"],
    ]);
  });
});

describe("best-effort project loading diagnostics", () => {
  it("remembers a compatibility blocker for the compile without prompting on open", async () => {
    mocks.getProjectEngine.mockResolvedValue(LATEX_ENGINE);
    mocks.readFileContent.mockResolvedValue(
      String.raw`\documentclass{article}\usepackage{minted}\begin{document}\end{document}`,
    );

    await useFilesStore.getState().openProject("project");

    await vi.waitFor(() =>
      expect(projectCompatibilityFindings("project").map((finding) => finding.id)).toContain(
        "minted",
      ),
    );
    expect(mocks.toastInfoUnique).not.toHaveBeenCalled();
    expect(mocks.toastInfo).not.toHaveBeenCalled();
  });

  it("logs bibliography preload failures without blocking the project", async () => {
    const failure = new Error("bibliography read failed");
    mocks.getProjectEngine.mockResolvedValue(LATEX_ENGINE);
    mocks.listFiles.mockResolvedValue([
      { path: "main.tex", is_dir: false },
      { path: "references.bib", is_dir: false },
    ]);
    mocks.readFileContent.mockImplementation(async (_projectId, path) => {
      if (path === "references.bib") throw failure;
      return "hello";
    });

    await useFilesStore.getState().openProject("project");

    expect(useFilesStore.getState().projectId).toBe("project");
    expect(mocks.logError).toHaveBeenCalledWith("preload bibliography", failure);
  });

  it("logs compatibility scan failures without blocking the project", async () => {
    const failure = new Error("source read failed");
    mocks.getProjectEngine.mockResolvedValue(LATEX_ENGINE);
    mocks.listFiles.mockResolvedValue([
      { path: "main.tex", is_dir: false },
      { path: "chapter.tex", is_dir: false },
    ]);
    mocks.readFileContent.mockImplementation(async (_projectId, path) => {
      if (path === "chapter.tex") throw failure;
      return "hello";
    });

    await useFilesStore.getState().openProject("project");

    await vi.waitFor(() =>
      expect(mocks.logError).toHaveBeenCalledWith("scan project compatibility", failure),
    );
    expect(useFilesStore.getState().projectId).toBe("project");
  });
});

describe("delete and autosave coordination", () => {
  it("keeps unrelated dirty buffers autosaving while a delete is pending", async () => {
    vi.useFakeTimers();
    try {
      const deletion = deferred<void>();
      mocks.deleteFile.mockReturnValue(deletion.promise);
      useFilesStore.setState({
        projectId: "project",
        mainDoc: "main.tex",
        tree: [
          { path: "target.tex", is_dir: false },
          { path: "notes.tex", is_dir: false },
        ],
        files: {
          "target.tex": { content: "old target", dirty: false },
          "notes.tex": { content: "old notes", dirty: false },
        },
        openTabs: ["target.tex", "notes.tex"],
        activePath: "target.tex",
      });
      useFilesStore.getState().setContent("notes.tex", "new notes");

      const deleting = useFilesStore.getState().deleteEntry("target.tex");
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(1_500);

      expect(mocks.writeFileContent).toHaveBeenCalledWith(
        "project",
        "notes.tex",
        "new notes",
        expect.any(Number),
      );
      expect(mocks.writeFileContent).not.toHaveBeenCalledWith(
        "project",
        "target.tex",
        expect.anything(),
        expect.any(Number),
      );
      deletion.resolve();
      await deleting;
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses the live tab selection when a pending delete completes", async () => {
    const deletion = deferred<void>();
    mocks.deleteFile.mockReturnValue(deletion.promise);
    useFilesStore.setState({
      projectId: "project",
      mainDoc: "main.tex",
      tree: [],
      files: {
        "target.tex": { content: "target", dirty: false },
        "notes.tex": { content: "notes", dirty: false },
      },
      openTabs: ["target.tex", "notes.tex"],
      activePath: "target.tex",
    });

    const deleting = useFilesStore.getState().deleteEntry("target.tex");
    await vi.waitFor(() => expect(mocks.deleteFile).toHaveBeenCalled());
    useFilesStore.getState().setActive("notes.tex");
    deletion.resolve();
    await deleting;

    expect(useFilesStore.getState().activePath).toBe("notes.tex");
    expect(useFilesStore.getState().openTabs).toEqual(["notes.tex"]);
  });

  it("does not apply a completed delete to a replacement project", async () => {
    const deletion = deferred<void>();
    mocks.deleteFile.mockReturnValue(deletion.promise);
    useFilesStore.setState({
      projectId: "old-project",
      files: { "target.tex": { content: "target", dirty: false } },
      openTabs: ["target.tex"],
      activePath: "target.tex",
    });

    const deleting = useFilesStore.getState().deleteEntry("target.tex");
    await vi.waitFor(() => expect(mocks.deleteFile).toHaveBeenCalled());
    useFilesStore.setState({
      projectId: "replacement",
      files: { "main.tex": { content: "replacement", dirty: false } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
      tree: [{ path: "main.tex", is_dir: false }],
    });
    deletion.resolve();
    await deleting;

    expect(useFilesStore.getState().projectId).toBe("replacement");
    expect(useFilesStore.getState().activePath).toBe("main.tex");
    expect(useFilesStore.getState().files["main.tex"].content).toBe("replacement");
  });

  it("refuses to delete a subtree that contains an unsaved buffer", async () => {
    useFilesStore.setState({
      projectId: "project",
      files: { "target.tex": { content: "must survive", dirty: true } },
      openTabs: ["target.tex"],
      activePath: "target.tex",
    });

    await expect(useFilesStore.getState().deleteEntry("target.tex")).rejects.toThrow(
      "Save or close the unsaved file before deleting: target.tex",
    );

    expect(mocks.deleteFile).not.toHaveBeenCalled();
    expect(useFilesStore.getState().files["target.tex"]).toEqual({
      content: "must survive",
      dirty: true,
    });
  });
});

describe("project engine transition", () => {
  it("normalizes Windows line endings when a text file enters the editor store", async () => {
    useFilesStore.setState({
      projectId: "project",
      files: {},
      openTabs: [],
      tabOrder: {},
      activePath: null,
    });
    mocks.readFileContent.mockResolvedValue("first\r\nsecond\r\n");

    await useFilesStore.getState().openFile("main.tex");

    expect(useFilesStore.getState().files["main.tex"]).toEqual({
      content: "first\nsecond\n",
      dirty: false,
    });
  });

  it("does not reopen a tab after it is closed while its content is loading", async () => {
    const pending = deferred<string>();
    useFilesStore.setState({
      projectId: "project",
      files: {},
      openTabs: ["late.tex"],
      tabOrder: { "late.tex": 1 },
      activePath: "late.tex",
    });
    mocks.readFileContent.mockReturnValue(pending.promise);

    const opening = useFilesStore.getState().openFile("late.tex");
    await vi.waitFor(() =>
      expect(mocks.readFileContent).toHaveBeenCalledWith("project", "late.tex")
    );
    useFilesStore.getState().closeTab("late.tex");
    pending.resolve("late content");
    await opening;

    expect(useFilesStore.getState().openTabs).not.toContain("late.tex");
    expect(useFilesStore.getState().activePath).toBeNull();
  });

  it("does not publish file content into a replacement project", async () => {
    const pending = deferred<string>();
    useFilesStore.setState({
      projectId: "old-project",
      files: {},
      openTabs: [],
      tabOrder: {},
      activePath: null,
    });
    mocks.readFileContent.mockReturnValue(pending.promise);

    const opening = useFilesStore.getState().openFile("late.tex");
    await vi.waitFor(() =>
      expect(mocks.readFileContent).toHaveBeenCalledWith("old-project", "late.tex")
    );
    useFilesStore.setState({
      projectId: "replacement",
      files: { "main.tex": { content: "replacement", dirty: false } },
      openTabs: ["main.tex"],
      tabOrder: { "main.tex": 1 },
      activePath: "main.tex",
    });
    pending.resolve("late content");
    await opening;

    expect(useFilesStore.getState()).toMatchObject({
      projectId: "replacement",
      files: { "main.tex": { content: "replacement", dirty: false } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });
    expect(useFilesStore.getState().files["late.tex"]).toBeUndefined();
  });

  it("denies capabilities until the backend descriptor resolves", async () => {
    const pending = deferred<typeof LATEX_ENGINE>();
    mocks.getProjectEngine.mockReturnValue(pending.promise);
    const opening = useFilesStore.getState().openProject("project");
    await vi.waitFor(() => expect(mocks.getProjectEngine).toHaveBeenCalledWith("project"));

    const during = useFilesStore.getState();
    expect(during.loading).toBe(true);
    expect(during.engineLoaded).toBe(false);
    expect(during.engine.id).toBe("unknown");
    expect(during.engine.capabilities.features).toEqual([]);
    expect(during.engine.capabilities.conversion_exports).toEqual([]);
    expect(during.engine.capabilities.formatting_profile).toBe("none");
    expect(during.engine.capabilities.supports_synctex).toBe(false);
    expect(during.engine.capabilities.supports_isolated_compile).toBe(false);
    expect(supportsFigureTools(during.engine, during.engineLoaded)).toBe(false);

    pending.resolve(LATEX_ENGINE);
    await opening;
    const ready = useFilesStore.getState();
    expect(ready.engineLoaded).toBe(true);
    expect(ready.engine).toEqual(LATEX_ENGINE);
    expect(ready.engine.capabilities.supports_synctex).toBe(true);
    expect(supportsFigureTools(ready.engine, ready.engineLoaded)).toBe(true);
    expect(ready.loading).toBe(false);
  });

  it("remains fail-closed and records the error for the toolbar when descriptor loading fails", async () => {
    mocks.getProjectEngine.mockRejectedValue(new Error("IPC failed"));
    await useFilesStore.getState().openProject("project");
    const state = useFilesStore.getState();
    expect(state.projectId).toBe("project");
    expect(state.engineLoaded).toBe(false);
    expect(state.engine.capabilities.supports_isolated_compile).toBe(false);
    expect(state.engineError).toBe("loadFailed");
    expect(mocks.getProjectEngine).toHaveBeenCalledTimes(3);
    expect(mocks.logError).toHaveBeenCalledWith("load document engine", expect.any(Error));
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("atomically refetches capabilities when AI or UI changes engine", async () => {
    useFilesStore.setState({ projectId: "project", engine: LATEX_ENGINE, engineLoaded: true });
    mocks.setMainDocCmd.mockResolvedValue({ main_doc: "main.typ", engine: "typst" });
    const typst = {
      ...LATEX_ENGINE,
      id: "typst" as const,
      label: "Typst",
      source_format: "typst" as const,
      main_document: "main.typ",
      source_extensions: ["typ"],
      capabilities: { ...LATEX_ENGINE.capabilities, formatting_profile: "typst" as const, supports_synctex: false, supports_isolated_compile: false },
    };
    mocks.getProjectEngine.mockResolvedValue(typst);
    await useFilesStore.getState().setMainDoc("main.typ");
    expect(mocks.resetCompile).toHaveBeenCalledOnce();
    expect(useFilesStore.getState().mainDoc).toBe("main.typ");
    expect(useFilesStore.getState().engine).toEqual(typst);
    expect(useFilesStore.getState().engine.capabilities.supports_synctex).toBe(false);
  });

  it("stops a running compile before it switches the main document, so the switch never waits on it", async () => {
    useFilesStore.setState({ projectId: "project", mainDoc: "main.tex", engine: LATEX_ENGINE, engineLoaded: true });
    mocks.compileBusy = true;
    mocks.stopCompile.mockClear();
    mocks.setMainDocCmd.mockImplementation(async () => {
      expect(mocks.stopCompile).toHaveBeenCalledOnce();
      return { main_doc: "other.tex", engine: "latex" };
    });
    mocks.getProjectEngine.mockResolvedValue(LATEX_ENGINE);
    try {
      await useFilesStore.getState().setMainDoc("other.tex");
    } finally {
      mocks.compileBusy = false;
    }
    expect(mocks.setMainDocCmd).toHaveBeenCalledWith("project", "other.tex");
    expect(useFilesStore.getState().mainDoc).toBe("other.tex");
  });

  it("leaves a running compile alone when the main document stays the same", async () => {
    useFilesStore.setState({ projectId: "project", mainDoc: "main.tex", engine: LATEX_ENGINE, engineLoaded: true });
    mocks.compileBusy = true;
    mocks.stopCompile.mockClear();
    mocks.setMainDocCmd.mockResolvedValue({ main_doc: "main.tex", engine: "latex" });
    mocks.getProjectEngine.mockResolvedValue(LATEX_ENGINE);
    try {
      await useFilesStore.getState().setMainDoc("main.tex");
    } finally {
      mocks.compileBusy = false;
    }
    expect(mocks.stopCompile).not.toHaveBeenCalled();
  });

  it("does not apply a main document response after a project switch", async () => {
    useFilesStore.setState({ projectId: "project", engine: LATEX_ENGINE, engineLoaded: true });
    const pending = deferred<{ main_doc: string; engine: string }>();
    mocks.setMainDocCmd.mockReturnValue(pending.promise);
    const changing = useFilesStore.getState().setMainDoc("main.typ");
    useFilesStore.setState({ projectId: "replacement", mainDoc: "main.md" });
    pending.resolve({ main_doc: "main.typ", engine: "typst" });
    await changing;
    expect(mocks.getProjectEngine).not.toHaveBeenCalled();
    expect(useFilesStore.getState().projectId).toBe("replacement");
    expect(useFilesStore.getState().mainDoc).toBe("main.md");
  });

  it("does not apply engine metadata after a project switch", async () => {
    useFilesStore.setState({ projectId: "project", engine: LATEX_ENGINE, engineLoaded: true });
    mocks.setMainDocCmd.mockResolvedValue({ main_doc: "main.typ", engine: "typst" });
    const pending = deferred<typeof LATEX_ENGINE>();
    mocks.getProjectEngine.mockReturnValue(pending.promise);
    const changing = useFilesStore.getState().setMainDoc("main.typ");
    await vi.waitFor(() => expect(mocks.getProjectEngine).toHaveBeenCalled());
    expect(useFilesStore.getState().mainDoc).toBe("main.typ");
    expect(useFilesStore.getState().engineLoaded).toBe(false);
    useFilesStore.setState({ projectId: "replacement", mainDoc: "main.md" });
    pending.resolve(LATEX_ENGINE);
    await changing;
    expect(useFilesStore.getState().projectId).toBe("replacement");
    expect(useFilesStore.getState().mainDoc).toBe("main.md");
  });

  it("publishes shell-escape consent only after the backend commits it", async () => {
    const pending = deferred<{ allow_shell_escape: boolean }>();
    mocks.setProjectShellEscapeCmd.mockReturnValue(pending.promise);
    useFilesStore.setState({
      projectId: "project",
      engine: { ...LATEX_ENGINE, id: "latexmk", allow_shell_escape: false },
      engineLoaded: true,
    });

    const changing = useFilesStore.getState().setShellEscape(true);
    await vi.waitFor(() =>
      expect(mocks.setProjectShellEscapeCmd).toHaveBeenCalledWith("project", true),
    );
    expect(useFilesStore.getState().engine.allow_shell_escape).toBe(false);
    expect(mocks.resetCompile).not.toHaveBeenCalled();

    pending.resolve({ allow_shell_escape: true });
    await changing;

    expect(mocks.resetCompile).toHaveBeenCalledOnce();
    expect(useFilesStore.getState().engine.allow_shell_escape).toBe(true);
  });

  it("keeps shell escape off and logs nothing when the person cancels the shared project warning", async () => {
    const declined = `${APP_ERROR_PREFIX}${JSON.stringify({
      code: "project.shell_escape_declined",
      params: {},
      detail: null,
    })}`;
    mocks.setProjectShellEscapeCmd.mockRejectedValue(declined);
    useFilesStore.setState({
      projectId: "project",
      engine: { ...LATEX_ENGINE, id: "latexmk", allow_shell_escape: false },
      engineLoaded: true,
    });

    await expect(useFilesStore.getState().setShellEscape(true)).rejects.toBe(declined);

    expect(mocks.logError).not.toHaveBeenCalled();
    expect(mocks.resetCompile).not.toHaveBeenCalled();
    expect(useFilesStore.getState().engine.allow_shell_escape).toBe(false);
  });
});


describe("external project mutation lease", () => {
  it("locks synchronously, flushes visual and source edits, and reconciles before unlocking", async () => {
    seedProjectMetadata();
    useFilesStore.setState({ files: { "main.tex": { content: "Before", dirty: false } }, activePath: "main.tex" });
    const native = deferred<{ projectState: Awaited<ReturnType<typeof mocks.gitRestore>> }>();
    const order: string[] = [];
    const unregister = registerEditorMutationOwner({
      projectId: () => "project",
      setLocked: (locked) => order.push(locked ? "lock" : "unlock"),
      reconcile: () => {
        expect(isEditorMutationLocked("project")).toBe(true);
        expect(useFilesStore.getState().files["main.tex"].content).toBe("Applied");
        order.push("reconcile");
      },
    });
    mocks.flushWysiwygPendingEdits.mockImplementationOnce(() => {
      expect(isEditorMutationLocked("project")).toBe(true);
      useFilesStore.getState().setContent("main.tex", "Unsaved visual edit");
    });
    const action = vi.fn(async () => {
      expect(mocks.writeFileContent).toHaveBeenCalledWith("project", "main.tex", "Unsaved visual edit", 0);
      expect(useFilesStore.getState().files["main.tex"].dirty).toBe(false);
      order.push("apply");
      return native.promise;
    });
    try {
      const applying = useFilesStore.getState().runExternalProjectMutation("project", action);
      expect(isEditorMutationLocked("project")).toBe(true);
      await vi.waitFor(() => expect(action).toHaveBeenCalledOnce());
      const closing = useFilesStore.getState().closeProject();
      expect(useFilesStore.getState().projectId).toBe("project");
      mocks.readFileContent.mockResolvedValue("Applied");
      native.resolve({ projectState: await mocks.gitRestore() });
      await applying;
      await closing;
      expect(order).toEqual(["lock", "apply", "reconcile", "unlock"]);
      expect(isEditorMutationLocked("project")).toBe(false);
    } finally {
      unregister();
    }
  });

  it("keeps failed saves dirty and never invokes the native mutation", async () => {
    seedProjectMetadata();
    useFilesStore.setState({ files: { "main.tex": { content: "Unsaved", dirty: true } } });
    mocks.writeFileContent.mockRejectedValue(new Error("disk full"));
    const action = vi.fn();
    await expect(useFilesStore.getState().runExternalProjectMutation("project", action)).rejects.toThrow("disk full");
    expect(action).not.toHaveBeenCalled();
    expect(useFilesStore.getState().files["main.tex"]).toEqual({ content: "Unsaved", dirty: true });
    expect(isEditorMutationLocked("project")).toBe(false);
    mocks.writeFileContent.mockResolvedValue(undefined);
  });

  it("reloads a partially applied stash before unlocking the editor", async () => {
    seedProjectMetadata();
    useFilesStore.setState({
      files: { "main.tex": { content: "Original", dirty: false } },
      activePath: "main.tex",
      openTabs: ["main.tex"],
    });
    const reconcile = vi.fn(() => {
      expect(isEditorMutationLocked("project")).toBe(true);
      expect(useFilesStore.getState().files["main.tex"].content).toBe("Stashed work");
    });
    const unregister = registerEditorMutationOwner({ projectId: () => "project", reconcile });
    try {
      const result = await useFilesStore.getState().runExternalProjectMutation("project", async () => {
        mocks.readFileContent.mockResolvedValue("Stashed work");
        return {
          outcome: "failed",
          message: "could not restore untracked files from stash",
          projectState: { ...await mocks.gitRestore(), reason: "git-stash-pop" },
        };
      });
      expect(result.outcome).toBe("failed");
      expect(reconcile).toHaveBeenCalledOnce();
      expect(isEditorMutationLocked("project")).toBe(false);
      useFilesStore.getState().setContent("main.tex", "Stashed work plus next edit");
      await useFilesStore.getState().saveFile("main.tex");
      expect(mocks.writeFileContent).toHaveBeenLastCalledWith("project", "main.tex", "Stashed work plus next edit", 1, expect.any(String));
    } finally {
      unregister();
    }
  });

  it("times out preparation without allowing its late completion to apply", async () => {
    seedProjectMetadata();
    useFilesStore.setState({ files: {} });
    const pending = deferred<number>();
    mocks.projectMutationGeneration.mockReturnValue(pending.promise);
    const action = vi.fn();
    vi.useFakeTimers();
    try {
      const applying = useFilesStore.getState().runExternalProjectMutation("project", action);
      const rejected = expect(applying).rejects.toThrow("took too long");
      await vi.advanceTimersByTimeAsync(15_001);
      await rejected;
      expect(isEditorMutationLocked("project")).toBe(false);
      pending.resolve(0);
      await vi.advanceTimersByTimeAsync(0);
      expect(action).not.toHaveBeenCalled();
    } finally {
      pending.resolve(0);
      vi.useRealTimers();
    }
  });

  it("does not release the lease on the preparation deadline after native admission", async () => {
    seedProjectMetadata();
    useFilesStore.setState({ files: {} });
    const pending = deferred<{ projectState: Awaited<ReturnType<typeof mocks.gitRestore>> }>();
    const action = vi.fn(() => pending.promise);
    vi.useFakeTimers();
    try {
      const applying = useFilesStore.getState().runExternalProjectMutation("project", action);
      await vi.advanceTimersByTimeAsync(0);
      expect(action).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(30_000);
      expect(isEditorMutationLocked("project")).toBe(true);
      pending.resolve({ projectState: await mocks.gitRestore() });
      await applying;
      expect(isEditorMutationLocked("project")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("allows owner synchronization but excludes a second concurrent lease", () => {
    const lease = acquireEditorMutationLease("project");
    try {
      expect(() => acquireEditorMutationLease("project")).toThrow("still in progress");
    } finally {
      lease.release();
    }
  });
});


it("releases every owner even if one cleanup callback fails", () => {
  const first = registerEditorMutationOwner({ projectId: () => "project", setLocked: (locked) => { if (!locked) throw new Error("stale view"); } });
  const states: boolean[] = [];
  const second = registerEditorMutationOwner({ projectId: () => "project", setLocked: (locked) => { states.push(locked); } });
  const lease = acquireEditorMutationLease("project");
  expect(() => lease.release()).not.toThrow();
  expect(states).toEqual([true, false]);
  first();
  second();
});

it("removes stale clean buffers after an applied file cannot be reloaded", async () => {
  seedProjectMetadata();
  useFilesStore.setState({ files: { "main.tex": { content: "Before", dirty: false } }, activePath: "main.tex", openTabs: ["main.tex"] });
  mocks.readFileContent.mockRejectedValue(new Error("read failed"));
  const action = vi.fn(async () => ({ projectState: await mocks.gitRestore() }));
  await expect(useFilesStore.getState().runExternalProjectMutation("project", action)).rejects.toThrow("could not be reloaded");
  expect(action).toHaveBeenCalledOnce();
  expect(useFilesStore.getState().activePath).toBeNull();
  expect(useFilesStore.getState().files).toEqual({});
  expect(isEditorMutationLocked("project")).toBe(false);
  expect(mocks.logError).toHaveBeenCalledWith("reload project after external change", expect.any(Error));
  expect(mocks.toastErrorUnique).not.toHaveBeenCalled();
  expect(mocks.notifyError).not.toHaveBeenCalled();
});

describe("main document detection state", () => {
  it("starts every opened project with automatic compiles allowed", async () => {
    mocks.getProjectEngine.mockResolvedValue(LATEX_ENGINE);
    useFilesStore.setState({ mainDecision: "no_main" });
    await useFilesStore.getState().openProject("project");
    expect(useFilesStore.getState()).toMatchObject({ projectId: "project", mainDecision: "auto" });
  });

  it("forgets the detection state when the project closes", async () => {
    useFilesStore.setState({ projectId: "project", mainDecision: "ask" });
    await useFilesStore.getState().closeProject();
    expect(useFilesStore.getState()).toMatchObject({ projectId: null, mainDecision: "auto" });
  });

  it("allows automatic compiles again once a main document is set", async () => {
    useFilesStore.setState({ projectId: "project", engine: LATEX_ENGINE, engineLoaded: true, mainDecision: "ask" });
    mocks.setMainDocCmd.mockResolvedValue({ main_doc: "paper/main.tex", engine: "xetex" });
    mocks.getProjectEngine.mockResolvedValue(LATEX_ENGINE);
    await useFilesStore.getState().setMainDoc("paper/main.tex");
    expect(useFilesStore.getState()).toMatchObject({ mainDoc: "paper/main.tex", mainDecision: "auto" });
  });

  it("keeps the detection state when the main document cannot be set", async () => {
    useFilesStore.setState({ projectId: "project", engine: LATEX_ENGINE, engineLoaded: true, mainDecision: "no_main" });
    mocks.setMainDocCmd.mockRejectedValue(new Error("refused"));
    mocks.getProjectEngine.mockResolvedValue(LATEX_ENGINE);
    await expect(useFilesStore.getState().setMainDoc("figure.png")).rejects.toThrow("refused");
    expect(useFilesStore.getState().mainDecision).toBe("no_main");
  });
});
