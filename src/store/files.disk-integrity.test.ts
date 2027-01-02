import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LATEX_ENGINE } from "@/lib/document-engine";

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
  copyFile: vi.fn(),
  renameFile: vi.fn(),
  renameProjectCmd: vi.fn(),
  projectTexStatus: vi.fn(),
  tlmgrInstall: vi.fn(),
  mcpSetActiveProject: vi.fn(async () => {}),
  logError: vi.fn(),
  notifyError: vi.fn(),
  toastInfo: vi.fn(),
  toastInfoUnique: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastErrorUnique: vi.fn(),
  toastDismiss: vi.fn(),
  resetCompile: vi.fn(),
  flushWysiwygPendingEdits: vi.fn(),
  invalidateWysiwygProjectSession: vi.fn(),
  notifyProjectFilesChanged: vi.fn(),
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
  copyFile: mocks.copyFile,
  renameFile: mocks.renameFile,
  renameProjectCmd: mocks.renameProjectCmd,
  projectTexStatus: mocks.projectTexStatus,
  tlmgrInstall: mocks.tlmgrInstall,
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
    error: mocks.toastError,
    errorUnique: mocks.toastErrorUnique,
    dismiss: mocks.toastDismiss,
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

import type { ProjectMeta, ProjectStateChanged } from "@oleafly/backend-port";
import { useFilesStore } from "./files";
import { useLegacyFilesStore } from "./legacy-files";
import { isEditorMutationLocked } from "@/lib/editor-mutation-lease";
import { diskHash } from "@/lib/disk-hash";

const ENCODING_ERROR =
  "This file uses an unsupported text encoding. Save a copy as UTF-8 before editing it in Oleafly. The original file has not been changed.";

const META = {
  id: "project",
  name: "Paper",
  kind: "latex",
  main_doc: "main.tex",
  path: "/tmp/p",
  engine: "latexmk",
  allow_shell_escape: false,
  checkpoints: "inherit",
} as unknown as ProjectMeta;

beforeEach(async () => {
  await useFilesStore.getState().closeProject();
  for (const fn of Object.values(mocks)) fn.mockReset();
  mocks.projectMutationGeneration.mockResolvedValue(3);
  mocks.writeFileContent.mockResolvedValue({ generation: 9 });
  mocks.listFiles.mockResolvedValue([{ path: "main.tex", is_dir: false }]);
  mocks.readFileContent.mockResolvedValue("");
  mocks.mcpSetActiveProject.mockResolvedValue(undefined);
  mocks.getProjectEngine.mockResolvedValue(LATEX_ENGINE);
  mocks.projectTexStatus.mockResolvedValue(null);
  useFilesStore.setState({
    projectId: "project",
    projectName: "Paper",
    mainDoc: "main.tex",
    engine: LATEX_ENGINE,
    engineLoaded: true,
    tree: [{ path: "main.tex", is_dir: false }, { path: "kapitola.tex", is_dir: false }],
    files: {},
    openTabs: [],
    activePath: null,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("line endings", () => {
  it("keeps CRLF line endings when a CRLF file is edited and saved", async () => {
    mocks.readFileContent.mockResolvedValue("\\section{Úvod}\r\nPrvní řádek.\r\nDruhý řádek.\r\n");
    await useFilesStore.getState().openFile("main.tex");
    const loaded = useFilesStore.getState().files["main.tex"].content;
    expect(loaded).toBe("\\section{Úvod}\nPrvní řádek.\nDruhý řádek.\n");
    useFilesStore.getState().setContent("main.tex", `${loaded}Třetí řádek.\n`);
    await useFilesStore.getState().saveFile("main.tex");
    expect(mocks.writeFileContent.mock.calls.at(-1)?.[2]).toBe(
      "\\section{Úvod}\r\nPrvní řádek.\r\nDruhý řádek.\r\nTřetí řádek.\r\n",
    );
  });

  it("keeps LF and mixed files as LF", async () => {
    mocks.readFileContent.mockResolvedValue("a\r\nb\nc\n");
    await useFilesStore.getState().openFile("main.tex");
    useFilesStore.getState().setContent("main.tex", "a\nb\nc\nd\n");
    await useFilesStore.getState().saveFile("main.tex");
    expect(mocks.writeFileContent.mock.calls.at(-1)?.[2]).toBe("a\nb\nc\nd\n");
  });

  it("keeps CRLF when an external write replaces the file", async () => {
    mocks.readFileContent.mockResolvedValue("one\r\ntwo\r\n");
    await useFilesStore.getState().openFile("main.tex");
    await useFilesStore.getState().writeProjectFile("project", "main.tex", "one\ntwo\nthree\n");
    expect(mocks.writeFileContent.mock.calls.at(-1)?.[2]).toBe("one\r\ntwo\r\nthree\r\n");
  });

  it("keeps the line endings of a file that was never opened", async () => {
    mocks.readFileContent.mockResolvedValue("one:\r\n  a: 1\r\n");
    await useFilesStore.getState().writeProjectFile("project", "refs.yml", "one:\n  a: 1\ntwo:\n");
    expect(mocks.writeFileContent.mock.calls.at(-1)?.[2]).toBe("one:\r\n  a: 1\r\ntwo:\r\n");
    expect(mocks.readFileContent).toHaveBeenCalledWith("project", "refs.yml", true);
    mocks.readFileContent.mockClear();
    await useFilesStore.getState().writeProjectFile("project", "refs.yml", "two:\n");
    expect(mocks.writeFileContent.mock.calls.at(-1)?.[2]).toBe("two:\r\n");
    expect(mocks.readFileContent).not.toHaveBeenCalled();
  });

  it("still writes a file that can't be read first", async () => {
    mocks.readFileContent.mockRejectedValue(ENCODING_ERROR);
    await useFilesStore.getState().writeProjectFile("project", "refs.yml", "two:\n");
    expect(mocks.writeFileContent.mock.calls.at(-1)?.[2]).toBe("two:\n");
    expect(mocks.logError).toHaveBeenCalledWith("read line endings", ENCODING_ERROR);
  });

  it("asks the backend to check the disk hash only when the caller gives one", async () => {
    mocks.readFileContent.mockResolvedValue("one\n");
    await useFilesStore.getState().openFile("main.tex");
    await useFilesStore.getState().writeProjectFile("project", "main.tex", "two\n", { expectedHash: "abc" });
    expect(mocks.writeFileContent.mock.calls.at(-1)?.[4]).toBe("abc");
    await useFilesStore.getState().writeProjectFile("project", "main.tex", "three\n");
    expect(mocks.writeFileContent.mock.calls.at(-1)).toHaveLength(4);
  });
});

describe("text that did not change", () => {
  it("keeps an unchanged file clean and never writes it back", async () => {
    mocks.readFileContent.mockResolvedValue("Úvod.\r\nPůvodní věta.\r\n");
    await useFilesStore.getState().openFile("main.tex");
    const loaded = useFilesStore.getState().files["main.tex"].content;
    vi.useFakeTimers();
    expect(useFilesStore.getState().setContent("main.tex", loaded)).toBe(true);
    expect(useFilesStore.getState().files["main.tex"]).toMatchObject({ content: loaded, dirty: false });
    await vi.runAllTimersAsync();
    expect(mocks.writeFileContent).not.toHaveBeenCalled();
  });

  it("treats an edit undone before autosave as clean and never writes it back", async () => {
    mocks.readFileContent.mockResolvedValue("Úvod.\r\nPůvodní věta.\r\n");
    await useFilesStore.getState().openFile("main.tex");
    const loaded = useFilesStore.getState().files["main.tex"].content;
    vi.useFakeTimers();
    useFilesStore.getState().setContent("main.tex", `Just ${loaded}`);
    expect(useFilesStore.getState().files["main.tex"].dirty).toBe(true);
    useFilesStore.getState().setContent("main.tex", loaded);
    expect(useFilesStore.getState().files["main.tex"]).toMatchObject({ content: loaded, dirty: false });
    await vi.runAllTimersAsync();
    await useFilesStore.getState().saveActive();
    expect(mocks.writeFileContent).not.toHaveBeenCalled();
  });

  it("writes the original text back once an edit of it reached the disk", async () => {
    mocks.readFileContent.mockResolvedValue("one\n");
    await useFilesStore.getState().openFile("main.tex");
    useFilesStore.getState().setContent("main.tex", "one\ntwo\n");
    await useFilesStore.getState().saveFile("main.tex");
    useFilesStore.getState().setContent("main.tex", "one\n");
    expect(useFilesStore.getState().files["main.tex"].dirty).toBe(true);
    await useFilesStore.getState().saveFile("main.tex");
    expect(mocks.writeFileContent.mock.calls.map((call) => call[2])).toEqual(["one\ntwo\n", "one\n"]);
  });

  it("keeps an undo dirty while the edit is still being written", async () => {
    mocks.readFileContent.mockResolvedValue("one\n");
    await useFilesStore.getState().openFile("main.tex");
    let finishWrite!: (value: { generation: number }) => void;
    mocks.writeFileContent.mockImplementationOnce(() => new Promise((resolve) => { finishWrite = resolve; }));
    useFilesStore.getState().setContent("main.tex", "one\ntwo\n");
    const first = useFilesStore.getState().saveFile("main.tex");
    await vi.waitFor(() => expect(mocks.writeFileContent).toHaveBeenCalledTimes(1));
    useFilesStore.getState().setContent("main.tex", "one\n");
    expect(useFilesStore.getState().files["main.tex"].dirty).toBe(true);
    finishWrite({ generation: 10 });
    await first;
    await useFilesStore.getState().saveFile("main.tex");
    expect(mocks.writeFileContent.mock.calls.at(-1)?.[2]).toBe("one\n");
  });

  it("does not treat text matching an outside edit as saved while that edit is unresolved", async () => {
    const CONFLICT = "file changed on disk: main.tex was changed outside Oleafly after it was loaded";
    mocks.readFileContent.mockResolvedValue("old\n");
    await useFilesStore.getState().openFile("main.tex");
    mocks.writeFileContent.mockRejectedValueOnce(CONFLICT);
    useFilesStore.getState().setContent("main.tex", "mine\n");
    await expect(useFilesStore.getState().saveFile("main.tex")).rejects.toMatch("file changed on disk");
    useFilesStore.getState().setContent("main.tex", "old\n");
    expect(useFilesStore.getState().files["main.tex"].dirty).toBe(true);
  });

  it("still saves a real edit made after an unchanged update", async () => {
    mocks.readFileContent.mockResolvedValue("one\n");
    await useFilesStore.getState().openFile("main.tex");
    useFilesStore.getState().setContent("main.tex", "one\n");
    useFilesStore.getState().setContent("main.tex", "one\ntwo\n");
    expect(useFilesStore.getState().files["main.tex"].dirty).toBe(true);
    await useFilesStore.getState().saveFile("main.tex");
    expect(mocks.writeFileContent.mock.calls.at(-1)?.[2]).toBe("one\ntwo\n");
  });
});

describe("files that cannot be opened", () => {
  beforeEach(() => useLegacyFilesStore.getState().close());

  it("offers to convert a Windows-1250 file instead of opening it", async () => {
    mocks.readFileContent.mockRejectedValue(ENCODING_ERROR);
    await useFilesStore.getState().openFile("kapitola.tex");
    expect(useFilesStore.getState().openTabs).toEqual([]);
    expect(useLegacyFilesStore.getState().request).toEqual({ projectId: "project", path: "kapitola.tex" });
    expect(mocks.toastErrorUnique).not.toHaveBeenCalled();
  });

  it("uses the general message for other read failures", async () => {
    mocks.readFileContent.mockRejectedValue("Could not read /tmp/p/kapitola.tex: permission denied");
    await useFilesStore.getState().openFile("kapitola.tex");
    const [, message] = mocks.toastErrorUnique.mock.calls[0];
    expect(message).toContain("kapitola.tex");
    expect(message).not.toContain("UTF-8");
  });

  it("offers to convert when a project's main.tex is ISO-8859-2", async () => {
    await useFilesStore.getState().closeProject();
    mocks.getProject.mockResolvedValue(META);
    mocks.readFileContent.mockRejectedValue(ENCODING_ERROR);
    await useFilesStore.getState().openProject("project");
    expect(useFilesStore.getState().projectId).toBe("project");
    expect(useLegacyFilesStore.getState().request?.path).toBe("main.tex");
  });

  it("stays quiet when a newer open replaced the failed one", async () => {
    let fail!: (reason: unknown) => void;
    mocks.readFileContent.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    const first = useFilesStore.getState().openFile("kapitola.tex");
    useFilesStore.getState().closeTab("kapitola.tex");
    fail(ENCODING_ERROR);
    await first;
    expect(mocks.toastErrorUnique).not.toHaveBeenCalled();
    expect(useLegacyFilesStore.getState().request).toBeNull();
  });
});

describe("git pull and restore", () => {
  it("locks the editor while the pull runs and shows the pulled text afterwards", async () => {
    mocks.readFileContent.mockResolvedValue("local line\n");
    await useFilesStore.getState().openFile("main.tex");
    let finishPull!: (value: unknown) => void;
    mocks.gitPull.mockImplementation(() => new Promise((resolve) => { finishPull = resolve; }));
    const pull = useFilesStore.getState().pullFromGit("project");
    await vi.waitFor(() => expect(mocks.gitPull).toHaveBeenCalled());
    expect(isEditorMutationLocked("project")).toBe(true);
    mocks.readFileContent.mockResolvedValue("coauthor line\nlocal line\n");
    const event = {
      projectId: "project",
      revision: Date.now(),
      reason: "git-pull",
      filesChanged: true,
      mutationGeneration: 20,
      project: { ...META },
      engine: LATEX_ENGINE,
    } as unknown as ProjectStateChanged;
    finishPull({ state: event, conflicts: [], message: "ok" });
    const result = await pull;
    expect(result.conflicts).toEqual([]);
    expect(isEditorMutationLocked("project")).toBe(false);
    expect(useFilesStore.getState().files["main.tex"]).toEqual({ content: "coauthor line\nlocal line\n", dirty: false });
  });

  it("releases the editor when the pull fails", async () => {
    mocks.readFileContent.mockResolvedValue("local line\n");
    await useFilesStore.getState().openFile("main.tex");
    mocks.gitPull.mockRejectedValue(new Error("network down"));
    await expect(useFilesStore.getState().pullFromGit("project")).rejects.toThrow("network down");
    expect(isEditorMutationLocked("project")).toBe(false);
  });

  it("locks the editor while a restore runs", async () => {
    mocks.readFileContent.mockResolvedValue("v2\n");
    await useFilesStore.getState().openFile("main.tex");
    let locked = false;
    mocks.gitRestore.mockImplementation(async () => {
      locked = isEditorMutationLocked("project");
      return {
        projectId: "project",
        revision: Date.now(),
        reason: "git-restore",
        filesChanged: true,
        mutationGeneration: 21,
        project: { ...META },
        engine: LATEX_ENGINE,
      };
    });
    mocks.readFileContent.mockResolvedValue("v1\n");
    await useFilesStore.getState().restoreFromGit("project", "abc");
    expect(locked).toBe(true);
    expect(useFilesStore.getState().files["main.tex"].content).toBe("v1\n");
  });
});

describe("a changed file in a folder opened in place", () => {
  const CONFLICT = "file changed on disk: main.tex was changed outside Oleafly after it was loaded";

  async function conflicted() {
    useFilesStore.setState({ manifestHome: "device" });
    mocks.readFileContent.mockResolvedValue("old\n");
    await useFilesStore.getState().openFile("main.tex");
    mocks.writeFileContent.mockRejectedValueOnce(CONFLICT);
    useFilesStore.getState().setContent("main.tex", "mine\n");
    await expect(useFilesStore.getState().saveFile("main.tex")).rejects.toMatch("file changed on disk");
    const { reportFileSaveFailure } = await import("./files");
    reportFileSaveFailure("autosave", "project", "main.tex", CONFLICT);
  }

  it("offers the changed-on-disk choice instead of a toast", async () => {
    await conflicted();

    expect(mocks.toastErrorUnique).not.toHaveBeenCalled();
    expect(useFilesStore.getState().changedOnDisk).toEqual(["main.tex"]);
    expect(useFilesStore.getState().files["main.tex"]).toMatchObject({ content: "mine\n", dirty: true });
  });

  it("keeps my version by writing over the file on disk", async () => {
    await conflicted();

    await useFilesStore.getState().keepLocalVersion("main.tex");

    expect(mocks.writeFileContent.mock.calls.at(-1)).toHaveLength(4);
    expect(mocks.writeFileContent.mock.calls.at(-1)?.[2]).toBe("mine\n");
    expect(useFilesStore.getState().files["main.tex"].dirty).toBe(false);
    expect(useFilesStore.getState().changedOnDisk).toEqual([]);
  });

  it("reloads the version on disk and clears the choice", async () => {
    await conflicted();
    mocks.readFileContent.mockResolvedValue("theirs\n");

    await useFilesStore.getState().reloadFromDisk("main.tex");

    expect(useFilesStore.getState().files["main.tex"]).toEqual({ content: "theirs\n", dirty: false });
    expect(useFilesStore.getState().changedOnDisk).toEqual([]);
  });

  it("forgets the choice when the project closes", async () => {
    await conflicted();
    await useFilesStore.getState().closeProject();
    expect(useFilesStore.getState().changedOnDisk).toEqual([]);
  });

  it("names a file in another tab when a save the user asked for is blocked", async () => {
    await conflicted();
    useFilesStore.setState({ activePath: null });
    const { reportFileSaveFailure } = await import("./files");

    reportFileSaveFailure("save before agent prompt", "project", "main.tex", CONFLICT, true);

    expect(mocks.toastErrorUnique).toHaveBeenCalledTimes(1);
    const [, message, action] = mocks.toastErrorUnique.mock.calls[0];
    expect(message).toContain("main.tex");
    action.onClick();
    await vi.waitFor(() => expect(useFilesStore.getState().activePath).toBe("main.tex"));
  });

  it("leaves the banner to explain a blocked save of the file on screen", async () => {
    await conflicted();
    const { reportFileSaveFailure } = await import("./files");

    reportFileSaveFailure("editor save", "project", "main.tex", CONFLICT, true);

    expect(useFilesStore.getState().activePath).toBe("main.tex");
    expect(mocks.toastErrorUnique).not.toHaveBeenCalled();
  });
});

describe("edits made on disk by other programs", () => {
  const CONFLICT = "file changed on disk: main.tex was changed outside Oleafly after it was loaded";

  it("sends the hash of the loaded bytes so the backend can refuse a stale save", async () => {
    mocks.readFileContent.mockResolvedValue("Úvod.\r\nPůvodní věta.\r\n");
    await useFilesStore.getState().openFile("main.tex");
    const buffer = useFilesStore.getState().files["main.tex"].content;
    useFilesStore.getState().setContent("main.tex", `${buffer}x`);
    await useFilesStore.getState().saveFile("main.tex");
    const call = mocks.writeFileContent.mock.calls.at(-1) ?? [];
    expect(call[4]).toBe(diskHash("Úvod.\r\nPůvodní věta.\r\n"));

    useFilesStore.getState().setContent("main.tex", `${buffer}xy`);
    await useFilesStore.getState().saveFile("main.tex");
    expect(mocks.writeFileContent.mock.calls.at(-1)?.[4]).toBe(diskHash(call[2]));
  });

  it("keeps the edit in the editor, offers the changed-on-disk choice, and reloads the disk version on request", async () => {
    mocks.readFileContent.mockResolvedValue("Úvod.\nPůvodní věta.\n");
    await useFilesStore.getState().openFile("main.tex");
    mocks.writeFileContent.mockRejectedValue(CONFLICT);
    const buffer = useFilesStore.getState().files["main.tex"].content;
    useFilesStore.getState().setContent("main.tex", `${buffer}x`);
    await expect(useFilesStore.getState().saveFile("main.tex")).rejects.toMatch("file changed on disk");
    const { reportFileSaveFailure } = await import("./files");
    reportFileSaveFailure("autosave", "project", "main.tex", CONFLICT);
    reportFileSaveFailure("autosave", "project", "main.tex", CONFLICT);
    expect(useFilesStore.getState().files["main.tex"]).toMatchObject({ content: `${buffer}x`, dirty: true });
    expect(mocks.toastErrorUnique).not.toHaveBeenCalled();
    expect(useFilesStore.getState().changedOnDisk).toEqual(["main.tex"]);

    mocks.readFileContent.mockResolvedValue("Úvod.\nOpravená věta od agenta.\n");
    await useFilesStore.getState().reloadFromDisk("main.tex");
    expect(useFilesStore.getState().files["main.tex"]).toEqual({
      content: "Úvod.\nOpravená věta od agenta.\n",
      dirty: false,
    });
    expect(useFilesStore.getState().changedOnDisk).toEqual([]);
  });

  it("overwrites the disk version only on an explicit save after the warning", async () => {
    mocks.readFileContent.mockResolvedValue("old\n");
    await useFilesStore.getState().openFile("main.tex");
    mocks.writeFileContent.mockRejectedValueOnce(CONFLICT);
    useFilesStore.getState().setContent("main.tex", "mine\n");
    await expect(useFilesStore.getState().saveFile("main.tex")).rejects.toMatch("file changed on disk");
    mocks.writeFileContent.mockRejectedValueOnce(CONFLICT);
    await expect(useFilesStore.getState().saveFile("main.tex")).rejects.toMatch("file changed on disk");
    expect(mocks.writeFileContent.mock.calls.at(-1)?.[4]).toBe(diskHash("old\n"));

    mocks.writeFileContent.mockRejectedValueOnce(CONFLICT);
    await expect(useFilesStore.getState().saveActive({ overwrite: true })).rejects.toMatch("file changed on disk");
    expect(mocks.writeFileContent.mock.calls.at(-1)?.[4]).toBe(diskHash("old\n"));
    const { reportFileSaveFailure } = await import("./files");
    reportFileSaveFailure("editor save", "project", "main.tex", CONFLICT, true);
    expect(useFilesStore.getState().changedOnDisk).toEqual(["main.tex"]);

    await useFilesStore.getState().saveActive({ overwrite: true });
    expect(mocks.writeFileContent.mock.calls.at(-1)).toHaveLength(4);
    expect(useFilesStore.getState().files["main.tex"].dirty).toBe(false);
  });

  it("points at the file again when the user retries an action the conflict blocks in another tab", async () => {
    mocks.readFileContent.mockResolvedValue("old\n");
    await useFilesStore.getState().openFile("main.tex");
    mocks.writeFileContent.mockRejectedValueOnce(CONFLICT);
    useFilesStore.getState().setContent("main.tex", "mine\n");
    await expect(useFilesStore.getState().saveFile("main.tex")).rejects.toMatch("file changed on disk");
    const { reportFileSaveFailure } = await import("./files");
    reportFileSaveFailure("autosave", "project", "main.tex", CONFLICT);
    reportFileSaveFailure("autosave", "project", "main.tex", CONFLICT);
    expect(mocks.toastErrorUnique).not.toHaveBeenCalled();
    useFilesStore.setState({ activePath: null });
    reportFileSaveFailure("save before agent prompt", "project", "main.tex", CONFLICT, true);
    reportFileSaveFailure("save before agent prompt", "project", "main.tex", CONFLICT, true);
    expect(mocks.toastErrorUnique).toHaveBeenCalledTimes(2);
    expect(mocks.toastErrorUnique.mock.calls[1][0]).toBe(mocks.toastErrorUnique.mock.calls[0][0]);
  });

  it("adopts the new disk hash after an external reload of a clean buffer", async () => {
    mocks.readFileContent.mockResolvedValue("before\n");
    await useFilesStore.getState().openFile("main.tex");
    expect(useFilesStore.getState().applyExternalReload("project", "main.tex", "after\n")).toBe(true);
    useFilesStore.getState().setContent("main.tex", "after!\n");
    await useFilesStore.getState().saveFile("main.tex");
    expect(mocks.writeFileContent.mock.calls.at(-1)?.[4]).toBe(diskHash("after\n"));
  });
});
