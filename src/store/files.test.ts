import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LATEX_ENGINE } from "@/lib/document-engine";

const mocks = vi.hoisted(() => ({
  getProject: vi.fn(),
  getProjectEngine: vi.fn(),
  projectMutationGeneration: vi.fn(),
  listFiles: vi.fn(),
  listFileTree: vi.fn(),
  existingProjectFiles: vi.fn(),
  readFileContent: vi.fn(),
  writeFileContent: vi.fn(),
  createFile: vi.fn(),
  deleteFile: vi.fn(),
  importPathsIntoProject: vi.fn(),
  setMainDocCmd: vi.fn(),
  setProjectEngineCmd: vi.fn(),
  setProjectTypstVersion: vi.fn(),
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
  projectManifestHome: vi.fn(),
  saveProjectSettingsToFolder: vi.fn(),
  projectTexStatus: vi.fn(),
  tlmgrInstall: vi.fn(),
  mcpSetActiveProject: vi.fn(async () => {}),
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn(),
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
  createProject: vi.fn(),
  createTypstProject: vi.fn(),
  createMarkdownProject: vi.fn(),
}));

vi.mock("@/lib/tauri", () => ({
  getProject: mocks.getProject,
  getProjectEngine: mocks.getProjectEngine,
  projectMutationGeneration: mocks.projectMutationGeneration,
  listFiles: mocks.listFiles,
  listFileTree: mocks.listFileTree,
  existingProjectFiles: mocks.existingProjectFiles,
  readFileContent: mocks.readFileContent,
  writeFileContent: mocks.writeFileContent,
  createFile: mocks.createFile,
  deleteFile: mocks.deleteFile,
  importPathsIntoProject: mocks.importPathsIntoProject,
  setMainDocCmd: mocks.setMainDocCmd,
  setProjectEngineCmd: mocks.setProjectEngineCmd,
  setProjectTypstVersion: mocks.setProjectTypstVersion,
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
  projectManifestHome: mocks.projectManifestHome,
  saveProjectSettingsToFolder: mocks.saveProjectSettingsToFolder,
  projectTexStatus: mocks.projectTexStatus,
  tlmgrInstall: mocks.tlmgrInstall,
  listProjects: vi.fn(async () => []),
  mcpSetActiveProject: mocks.mcpSetActiveProject,
  createProject: mocks.createProject,
  createTypstProject: mocks.createTypstProject,
  createMarkdownProject: mocks.createMarkdownProject,
}));
vi.mock("@/lib/log", () => ({
  logError: mocks.logError,
  logInfo: mocks.logInfo,
  logWarning: mocks.logWarning,
}));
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
  compileIsBusy: () => false,
  useCompileStore: { getState: () => ({ reset: mocks.resetCompile }) },
}));
vi.mock("@/components/editor/wysiwyg/controller", () => ({
  flushWysiwygPendingEdits: mocks.flushWysiwygPendingEdits,
  invalidateWysiwygProjectSession: mocks.invalidateWysiwygProjectSession,
}));

import enCore from "@/i18n/locales/en/core.json" with { type: "json" };
import enErrors from "@/i18n/locales/en/errors.json" with { type: "json" };
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import type { ProjectMeta, ProjectStateChanged } from "@oleafly/backend-port";
import { i18n } from "@/i18n";
import { engineHintDismissed } from "@/store/engine-picker";
import { openMainWhenItArrives } from "@/lib/main-arrives-later";
import {
  collectOpenBuffersForCopy,
  detectDiskChange,
  engineErrorMessage,
  type EntryRenamedEvent,
  onEntryRenamed,
  onSaveBlockedSettled,
  projectCompatibilityFindings,
  reportFileSaveFailure,
  saveFailureToastKey,
  texDistributionGapNotice,
  useFilesStore,
} from "./files";
import { useProjectAvailabilityStore } from "@/store/project-availability";
import { useFolderAccessStore } from "@/store/folder-access";
import { useSettingsStore } from "@/store/settings";

const MAIN_ONLY = [{ path: "main.tex", is_dir: false }];
const WITH_BIB = [
  { path: "main.tex", is_dir: false },
  { path: "references.bib", is_dir: false },
];

beforeEach(async () => {
  await useFilesStore.getState().closeProject();
  for (const fn of Object.values(mocks)) fn.mockReset();
  mocks.projectMutationGeneration.mockResolvedValue(3);
  mocks.projectManifestHome.mockResolvedValue("library");
  mocks.writeFileContent.mockResolvedValue({ path: "references.bib", generation: 9 });
  mocks.listFiles.mockResolvedValue(WITH_BIB);
  mocks.listFileTree.mockImplementation(async (projectId: string) => ({
    entries: await mocks.listFiles(projectId),
    truncated: false,
  }));
  mocks.readFileContent.mockResolvedValue("");
  mocks.mcpSetActiveProject.mockResolvedValue(undefined);
  useFilesStore.setState({
    projectId: "project",
    projectName: "Paper",
    mainDoc: "main.tex",
    engine: LATEX_ENGINE,
    engineLoaded: true,
    tree: MAIN_ONLY,
    files: {},
    openTabs: [],
    activePath: null,
  });
});

describe("a file that can't be opened", () => {
  const missing = "Could not read /papers/refs.bib: The system cannot find the file specified. (os error 2)";

  it("says a file that left the folder is gone, and stops listing it", async () => {
    useFilesStore.setState({ tree: WITH_BIB });
    mocks.listFiles.mockResolvedValue(MAIN_ONLY);
    mocks.readFileContent.mockRejectedValue(missing);

    await useFilesStore.getState().openFile("references.bib");

    expect(mocks.toastErrorUnique).toHaveBeenCalledWith(
      "open-file:project\0references.bib",
      '"references.bib" is no longer in the project folder. It might have been moved or deleted.',
    );
    await vi.waitFor(() => expect(useFilesStore.getState().tree).toEqual(MAIN_ONLY));
    expect(mocks.logWarning).toHaveBeenCalledWith("open file", missing);
    expect(mocks.logError).not.toHaveBeenCalled();
    expect(useFilesStore.getState().openTabs).toEqual([]);
  });

  it("logs an error when the listing after it fails too", async () => {
    mocks.listFiles.mockRejectedValue("no listing");
    mocks.readFileContent.mockRejectedValue(missing);

    await useFilesStore.getState().openFile("references.bib");

    await vi.waitFor(() =>
      expect(mocks.logError).toHaveBeenCalledWith("list files after one was gone", "no listing"),
    );
  });

  it("points to the log for any other failure", async () => {
    const denied = "Could not read /papers/refs.bib: Access is denied. (os error 5)";
    mocks.readFileContent.mockRejectedValue(denied);

    await useFilesStore.getState().openFile("references.bib");

    expect(mocks.logError).toHaveBeenCalledWith("open file", denied);
    expect(mocks.toastErrorUnique).toHaveBeenCalledWith(
      "open-file:project\0references.bib",
      'Could not open "references.bib". See the app log for details.',
    );
    expect(mocks.listFileTree).not.toHaveBeenCalled();
  });
});

describe("writeProjectFile", () => {
  it("writes through the backend and refreshes the tree", async () => {
    await useFilesStore.getState().writeProjectFile(
      "project",
      "references.bib",
      "@book{a,title={A}}\n",
    );

    expect(mocks.writeFileContent).toHaveBeenCalledWith(
      "project",
      "references.bib",
      "@book{a,title={A}}\n",
      3,
    );
    expect(mocks.listFiles).toHaveBeenCalledWith("project");
    expect(useFilesStore.getState().tree).toEqual(WITH_BIB);
  });

  it("keeps CRLF line endings when the caller asks for them", async () => {
    await useFilesStore.getState().writeProjectFile("project", "main.tex", "a\nb\n", { crlf: true });

    expect(mocks.writeFileContent).toHaveBeenCalledWith("project", "main.tex", "a\r\nb\r\n", 3);
  });

  it("leaves a closed file closed", async () => {
    await useFilesStore.getState().writeProjectFile(
      "project",
      "references.bib",
      "@book{a,title={A}}\n",
    );

    const state = useFilesStore.getState();
    expect(state.files["references.bib"]).toBeUndefined();
    expect(state.openTabs).toEqual([]);
    expect(state.activePath).toBeNull();
  });

  it("updates a buffer that is already open and marks it clean", async () => {
    useFilesStore.setState({
      files: { "references.bib": { content: "old\n", dirty: false } },
      openTabs: ["references.bib"],
      activePath: "references.bib",
    });

    await useFilesStore.getState().writeProjectFile(
      "project",
      "references.bib",
      "@book{a,title={A}}\n",
    );

    const state = useFilesStore.getState();
    expect(state.files["references.bib"]).toEqual({
      content: "@book{a,title={A}}\n",
      dirty: false,
    });
    expect(state.openTabs).toEqual(["references.bib"]);
  });

  it("remembers the generation the backend returned", async () => {
    await useFilesStore.getState().writeProjectFile(
      "project",
      "references.bib",
      "@book{a,title={A}}\n",
    );
    useFilesStore.setState((s) => ({
      files: { ...s.files, "main.tex": { content: "hello\n", dirty: true } },
    }));

    await useFilesStore.getState().saveFile("main.tex");

    expect(mocks.writeFileContent).toHaveBeenNthCalledWith(
      2,
      "project",
      "main.tex",
      "hello\n",
      9,
    );
  });

  function deferBibWrite() {
    let release: (value: { path: string; generation: number }) => void = () => {};
    const started = new Promise<void>((resolveStarted) => {
      mocks.writeFileContent.mockImplementationOnce(() => {
        resolveStarted();
        return new Promise<{ path: string; generation: number }>((resolve) => {
          release = resolve;
        });
      });
    });
    return {
      started,
      release: () => release({ path: "references.bib", generation: 9 }),
    };
  }

  function openBib() {
    useFilesStore.setState({
      tree: WITH_BIB,
      files: { "references.bib": { content: "old\n", dirty: false } },
      openTabs: ["references.bib"],
      activePath: "references.bib",
    });
  }

  function deferGeneration() {
    let release: (value: number) => void = () => {};
    const started = new Promise<void>((resolveStarted) => {
      mocks.projectMutationGeneration.mockImplementationOnce(() => {
        resolveStarted();
        return new Promise<number>((resolve) => {
          release = resolve;
        });
      });
    });
    return { started, release: () => release(3) };
  }

  it("keeps an edit that landed while the generation was being looked up", async () => {
    openBib();
    const deferred = deferGeneration();

    const write = useFilesStore.getState().writeProjectFile(
      "project",
      "references.bib",
      "@book{a,title={A}}\n",
    );
    await deferred.started;
    useFilesStore.getState().setContent("references.bib", "old\nmine\n");
    deferred.release();
    await write;

    expect(mocks.writeFileContent).toHaveBeenCalledWith(
      "project",
      "references.bib",
      "@book{a,title={A}}\n",
      3,
    );
    expect(useFilesStore.getState().files["references.bib"]).toEqual({
      content: "old\nmine\n",
      dirty: true,
      edits: 1,
    });
  });

  it("still autosaves an edit made during the generation lookup", async () => {
    vi.useFakeTimers();
    try {
      openBib();
      const deferred = deferGeneration();

      const write = useFilesStore.getState().writeProjectFile(
        "project",
        "references.bib",
        "@book{a,title={A}}\n",
      );
      await deferred.started;
      useFilesStore.getState().setContent("references.bib", "old\nmine\n");
      deferred.release();
      await write;
      await vi.advanceTimersByTimeAsync(2000);

      expect(mocks.writeFileContent).toHaveBeenLastCalledWith(
        "project",
        "references.bib",
        "old\nmine\n",
        9,
        expect.any(String),
      );
      expect(useFilesStore.getState().files["references.bib"]).toEqual({
        content: "old\nmine\n",
        dirty: false,
        edits: 1,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps an edit that landed while the write was in flight", async () => {
    openBib();
    const deferred = deferBibWrite();

    const write = useFilesStore.getState().writeProjectFile(
      "project",
      "references.bib",
      "@book{a,title={A}}\n",
    );
    await deferred.started;
    useFilesStore.getState().setContent("references.bib", "old\nmine\n");
    deferred.release();
    await write;

    expect(useFilesStore.getState().files["references.bib"]).toEqual({
      content: "old\nmine\n",
      dirty: true,
      edits: 1,
    });
  });

  it("leaves the pending save of an edit that outran the write in place", async () => {
    vi.useFakeTimers();
    try {
      openBib();
      const deferred = deferBibWrite();

      const write = useFilesStore.getState().writeProjectFile(
        "project",
        "references.bib",
        "@book{a,title={A}}\n",
      );
      await deferred.started;
      useFilesStore.getState().setContent("references.bib", "old\nmine\n");
      deferred.release();
      await write;
      await vi.advanceTimersByTimeAsync(2000);

      expect(mocks.writeFileContent).toHaveBeenLastCalledWith(
        "project",
        "references.bib",
        "old\nmine\n",
        9,
        expect.any(String),
      );
      expect(useFilesStore.getState().files["references.bib"]).toEqual({
        content: "old\nmine\n",
        dirty: false,
        edits: 1,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps an edit that preparation flushed and lets it win on disk", async () => {
    vi.useFakeTimers();
    try {
      const disk = new Map<string, string>([["references.bib", "old\n"]]);
      mocks.writeFileContent.mockImplementation(
        async (_projectId: string, path: string, content: string) => {
          disk.set(path, content);
          return { path, generation: 9 };
        },
      );
      openBib();
      useFilesStore.getState().setContent("references.bib", "old\nmine\n");

      await useFilesStore.getState().writeProjectFile(
        "project",
        "references.bib",
        "@book{a,title={A}}\n",
      );

      expect(disk.get("references.bib")).toBe("@book{a,title={A}}\n");
      expect(useFilesStore.getState().files["references.bib"]).toEqual({
        content: "old\nmine\n",
        dirty: true,
        edits: 1,
      });

      await vi.advanceTimersByTimeAsync(2000);

      expect(useFilesStore.getState().files["references.bib"]).toEqual({
        content: "old\nmine\n",
        dirty: false,
        edits: 1,
      });
      expect(disk.get("references.bib")).toBe("old\nmine\n");
    } finally {
      vi.useRealTimers();
    }
  });

  it("announces the changed path to the other windows without naming a tab to open", async () => {
    await useFilesStore.getState().writeProjectFile(
      "project",
      "references.bib",
      "@book{a,title={A}}\n",
    );

    expect(mocks.notifyProjectFilesChanged).toHaveBeenCalledWith("project", [
      "references.bib",
    ]);
  });

  it("announces an overwrite the same way, so no window opens a tab for it", async () => {
    useFilesStore.setState({ tree: WITH_BIB });

    await useFilesStore.getState().writeProjectFile(
      "project",
      "references.bib",
      "@book{a,title={A}}\n",
    );

    expect(mocks.notifyProjectFilesChanged).toHaveBeenCalledWith("project", [
      "references.bib",
    ]);
  });

  const IMPORTED = "@book{a,title={A}}\n";

  function diskBackedWrites(disk: Map<string, string>, held: string) {
    let release: () => void = () => {};
    let markStarted: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    mocks.writeFileContent.mockImplementation(
      (_projectId: string, path: string, content: string) => {
        if (content !== held) {
          disk.set(path, content);
          return Promise.resolve({ path, generation: 9 });
        }
        markStarted();
        return new Promise<{ path: string; generation: number }>((resolve) => {
          release = () => {
            disk.set(path, content);
            resolve({ path, generation: 9 });
          };
        });
      },
    );
    mocks.readFileContent.mockImplementation(
      async (_projectId: string, path: string) => disk.get(path) ?? "",
    );
    return { started, release: () => release() };
  }

  it("adopts the written content into a file opened clean while the write was in flight", async () => {
    vi.useFakeTimers();
    try {
      const disk = new Map<string, string>([["references.bib", "old\n"]]);
      const deferred = diskBackedWrites(disk, IMPORTED);
      useFilesStore.setState({ tree: WITH_BIB });
      const docVersion = useFilesStore.getState().docVersion;

      const write = useFilesStore.getState().writeProjectFile(
        "project",
        "references.bib",
        IMPORTED,
      );
      await deferred.started;
      await useFilesStore.getState().openFile("references.bib");
      expect(useFilesStore.getState().files["references.bib"]).toEqual({
        content: "old\n",
        dirty: false,
      });
      deferred.release();
      await write;

      const state = useFilesStore.getState();
      expect(state.files["references.bib"]).toEqual({
        content: IMPORTED,
        dirty: false,
      });
      expect(state.openTabs).toEqual(["references.bib"]);
      expect(state.activePath).toBe("references.bib");
      expect(state.docVersion).toBe(docVersion + 1);

      await vi.advanceTimersByTimeAsync(2000);

      expect(mocks.writeFileContent).toHaveBeenCalledTimes(1);
      expect(disk.get("references.bib")).toBe(IMPORTED);
    } finally {
      vi.useRealTimers();
    }
  });

  it("adopts the written content into a buffer that was open before and untouched throughout", async () => {
    vi.useFakeTimers();
    try {
      const disk = new Map<string, string>([["references.bib", "old\n"]]);
      const deferred = diskBackedWrites(disk, IMPORTED);
      openBib();
      const docVersion = useFilesStore.getState().docVersion;

      const write = useFilesStore.getState().writeProjectFile(
        "project",
        "references.bib",
        IMPORTED,
      );
      await deferred.started;
      await useFilesStore.getState().openFile("references.bib");
      expect(useFilesStore.getState().files["references.bib"]).toEqual({
        content: "old\n",
        dirty: false,
      });
      deferred.release();
      await write;

      const state = useFilesStore.getState();
      expect(state.files["references.bib"]).toEqual({
        content: IMPORTED,
        dirty: false,
      });
      expect(state.openTabs).toEqual(["references.bib"]);
      expect(state.docVersion).toBe(docVersion + 1);

      await vi.advanceTimersByTimeAsync(2000);

      expect(mocks.writeFileContent).toHaveBeenCalledTimes(1);
      expect(disk.get("references.bib")).toBe(IMPORTED);
    } finally {
      vi.useRealTimers();
    }
  });

  it("re-queues a buffer that was dirty before the write so its content wins on disk", async () => {
    vi.useFakeTimers();
    try {
      const disk = new Map<string, string>([["references.bib", "old\n"]]);
      const deferred = diskBackedWrites(disk, IMPORTED);
      openBib();
      useFilesStore.getState().setContent("references.bib", "old\nmine\n");

      const write = useFilesStore.getState().writeProjectFile(
        "project",
        "references.bib",
        IMPORTED,
      );
      await deferred.started;
      expect(disk.get("references.bib")).toBe("old\nmine\n");
      expect(useFilesStore.getState().files["references.bib"]).toEqual({
        content: "old\nmine\n",
        dirty: false,
        edits: 1,
      });
      deferred.release();
      await write;

      expect(disk.get("references.bib")).toBe(IMPORTED);
      expect(useFilesStore.getState().files["references.bib"]).toEqual({
        content: "old\nmine\n",
        dirty: true,
        edits: 1,
      });

      await vi.advanceTimersByTimeAsync(2000);

      expect(
        mocks.writeFileContent.mock.calls.map((call) => call[2]),
      ).toEqual(["old\nmine\n", IMPORTED, "old\nmine\n"]);
      expect(useFilesStore.getState().files["references.bib"]).toEqual({
        content: "old\nmine\n",
        dirty: false,
        edits: 1,
      });
      expect(disk.get("references.bib")).toBe("old\nmine\n");
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves a file opened and edited during the write alone and keeps its own save", async () => {
    vi.useFakeTimers();
    try {
      const disk = new Map<string, string>([["references.bib", "old\n"]]);
      const deferred = diskBackedWrites(disk, IMPORTED);
      useFilesStore.setState({ tree: WITH_BIB });

      const write = useFilesStore.getState().writeProjectFile(
        "project",
        "references.bib",
        IMPORTED,
      );
      await deferred.started;
      await useFilesStore.getState().openFile("references.bib");
      useFilesStore.getState().setContent("references.bib", "old\nmine\n");
      await vi.advanceTimersByTimeAsync(1000);
      deferred.release();
      await write;

      expect(useFilesStore.getState().files["references.bib"]).toEqual({
        content: "old\nmine\n",
        dirty: true,
        edits: 1,
      });
      expect(disk.get("references.bib")).toBe(IMPORTED);

      await vi.advanceTimersByTimeAsync(500);

      expect(
        mocks.writeFileContent.mock.calls.map((call) => call[2]),
      ).toEqual([IMPORTED, "old\nmine\n"]);
      expect(useFilesStore.getState().files["references.bib"]).toEqual({
        content: "old\nmine\n",
        dirty: false,
        edits: 1,
      });
      expect(disk.get("references.bib")).toBe("old\nmine\n");

      await vi.advanceTimersByTimeAsync(2000);

      expect(mocks.writeFileContent).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps text typed into the target while preparation was flushing another file", async () => {
    vi.useFakeTimers();
    try {
      const disk = new Map<string, string>([
        ["main.tex", "hello\n"],
        ["references.bib", "old\n"],
      ]);
      const flush = diskBackedWrites(disk, "hello\nmore\n");
      useFilesStore.setState({
        tree: WITH_BIB,
        files: { "main.tex": { content: "hello\n", dirty: false } },
        openTabs: ["main.tex"],
        activePath: "main.tex",
      });
      useFilesStore.getState().setContent("main.tex", "hello\nmore\n");

      const write = useFilesStore.getState().writeProjectFile(
        "project",
        "references.bib",
        IMPORTED,
      );
      await flush.started;
      await useFilesStore.getState().openFile("references.bib");
      useFilesStore.getState().setContent("references.bib", "old\nmine\n");
      flush.release();
      await write;

      expect(disk.get("main.tex")).toBe("hello\nmore\n");
      expect(useFilesStore.getState().files["references.bib"]).toEqual({
        content: "old\nmine\n",
        dirty: true,
        edits: 1,
      });

      await vi.advanceTimersByTimeAsync(2000);

      expect(
        mocks.writeFileContent.mock.calls.map((call) => [call[1], call[2]]),
      ).toEqual([
        ["main.tex", "hello\nmore\n"],
        ["references.bib", "old\nmine\n"],
        ["references.bib", IMPORTED],
        ["references.bib", "old\nmine\n"],
      ]);
      expect(useFilesStore.getState().files["references.bib"]).toEqual({
        content: "old\nmine\n",
        dirty: false,
        edits: 1,
      });
      expect(disk.get("references.bib")).toBe(
        useFilesStore.getState().files["references.bib"]?.content,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a buffer the user edited and saved earlier, whatever its dirty flag says", async () => {
    vi.useFakeTimers();
    try {
      const disk = new Map<string, string>([["references.bib", "old\n"]]);
      diskBackedWrites(disk, "");
      openBib();
      useFilesStore.getState().setContent("references.bib", "old\nmine\n");
      await useFilesStore.getState().saveFile("references.bib");
      expect(useFilesStore.getState().files["references.bib"]).toEqual({
        content: "old\nmine\n",
        dirty: false,
        edits: 1,
      });

      await useFilesStore.getState().writeProjectFile(
        "project",
        "references.bib",
        IMPORTED,
      );

      expect(disk.get("references.bib")).toBe(IMPORTED);
      expect(useFilesStore.getState().files["references.bib"]).toEqual({
        content: "old\nmine\n",
        dirty: true,
        edits: 1,
      });

      await vi.advanceTimersByTimeAsync(2000);

      expect(disk.get("references.bib")).toBe("old\nmine\n");
      expect(useFilesStore.getState().files["references.bib"]?.dirty).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("adopts the written content into a buffer that was reloaded and never typed into", async () => {
    const disk = new Map<string, string>([["references.bib", "old\n"]]);
    diskBackedWrites(disk, "");
    openBib();
    useFilesStore.getState().setContent("references.bib", "old\nmine\n");
    await useFilesStore.getState().saveFile("references.bib");
    expect(
      useFilesStore.getState().applyExternalReload("project", "references.bib", "theirs\n"),
    ).toBe(true);
    expect(useFilesStore.getState().files["references.bib"]).toEqual({
      content: "theirs\n",
      dirty: false,
    });

    await useFilesStore.getState().writeProjectFile(
      "project",
      "references.bib",
      IMPORTED,
    );

    expect(useFilesStore.getState().files["references.bib"]).toEqual({
      content: IMPORTED,
      dirty: false,
    });
    expect(disk.get("references.bib")).toBe(IMPORTED);
  });

  it("refuses to write into a project that is no longer open", async () => {
    await expect(
      useFilesStore.getState().writeProjectFile("other", "references.bib", "x\n"),
    ).rejects.toThrow(/Project changed/);
    expect(mocks.writeFileContent).not.toHaveBeenCalled();
  });
});

const core = enCore;
const LATEXMK_ENGINE = { ...LATEX_ENGINE, id: "latexmk", label: "latexmk" };
const META = {
  id: "opened",
  name: "Opened",
  kind: "latex",
  main_doc: "main.tex",
  path: "/tmp/opened",
  engine: "latexmk",
  allow_shell_escape: false,
  checkpoints: "inherit",
} as unknown as ProjectMeta;

function texStatus(over: Record<string, unknown> = {}) {
  return {
    missing_packages: [],
    can_install_missing: false,
    pinned_label: null,
    local_label: null,
    distribution_differs: false,
    ...over,
  };
}

function primeOpen(engine = LATEXMK_ENGINE) {
  mocks.getProject.mockResolvedValue(META);
  mocks.projectMutationGeneration.mockResolvedValue(7);
  mocks.listFiles.mockResolvedValue(MAIN_ONLY);
  mocks.getProjectEngine.mockResolvedValue(engine);
  mocks.readFileContent.mockResolvedValue("");
  mocks.mcpSetActiveProject.mockResolvedValue(undefined);
}

async function settle() {
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

function expectNoToasts() {
  for (const toastMock of [
    mocks.toastInfo,
    mocks.toastInfoUnique,
    mocks.toastSuccess,
    mocks.toastError,
    mocks.toastErrorUnique,
  ]) {
    expect(toastMock).not.toHaveBeenCalled();
  }
}

async function until(ready: () => boolean) {
  for (let i = 0; i < 200 && !ready(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  expect(ready()).toBe(true);
}

describe("createFile", () => {
  it("does not refresh or open a created file after the project changes", async () => {
    let releaseCreate: (value: {
      status: "created";
      path: string;
      generation: number;
    }) => void = () => {};
    const started = new Promise<void>((resolveStarted) => {
      mocks.createFile.mockImplementationOnce(() => {
        resolveStarted();
        return new Promise((resolve) => {
          releaseCreate = resolve;
        });
      });
    });

    const creation = useFilesStore.getState().createFile("notes.tex", false);
    await started;
    useFilesStore.setState({
      projectId: "next-project",
      tree: [{ path: "notes.tex", is_dir: false }],
      files: {},
      openTabs: [],
      activePath: null,
    });
    releaseCreate({ status: "created", path: "notes.tex", generation: 4 });
    await creation;

    expect(mocks.listFiles).not.toHaveBeenCalled();
    expect(mocks.readFileContent).not.toHaveBeenCalled();
    expect(useFilesStore.getState().activePath).toBeNull();
  });
});

describe("engineErrorMessage", () => {
  it("names both engine failures", () => {
    expect(engineErrorMessage("loadFailed")).toBe(core.engine.error.loadFailed);
    expect(engineErrorMessage("renameReloadFailed")).toBe(
      core.engine.error.renameReloadFailed,
    );
  });
});

describe("opening a folder with files that live only in the cloud", () => {
  it("reads the main document but no placeholder bibliography or source", async () => {
    primeOpen(LATEX_ENGINE);
    mocks.projectTexStatus.mockResolvedValue(null);
    mocks.listFiles.mockResolvedValue([
      { path: "chapters", is_dir: true },
      { path: "chapters/evicted.tex", is_dir: false, placeholder: true },
      { path: "chapters/local.tex", is_dir: false },
      { path: "evicted.bib", is_dir: false, placeholder: true },
      { path: "local.bib", is_dir: false },
      { path: ".latexmkrc", is_dir: false, placeholder: true },
      { path: "main.tex", is_dir: false, placeholder: true },
    ]);

    await useFilesStore.getState().openProject("opened");
    await until(() =>
      mocks.readFileContent.mock.calls.some(([, path]) => path === "chapters/local.tex"),
    );
    await settle();

    const read = mocks.readFileContent.mock.calls.map(([, path]) => path);
    expect(read).toContain("main.tex");
    expect(read).toContain("local.bib");
    expect(read).not.toContain("evicted.bib");
    expect(read).not.toContain("chapters/evicted.tex");
    expect(read).not.toContain(".latexmkrc");
  });
});

describe("openProject", () => {
  it("reports a project that will not open", async () => {
    primeOpen();
    mocks.getProject.mockRejectedValue(new Error("no such project"));

    await useFilesStore.getState().openProject("opened");

    expect(mocks.notifyError).toHaveBeenCalledWith(
      "open project",
      expect.anything(),
      core.project.openFailed,
    );
    expect(useFilesStore.getState().projectId).toBeNull();
  });

  it("retries an engine that will not load and leaves the report to the toolbar", async () => {
    primeOpen();
    mocks.getProjectEngine.mockRejectedValue(new Error("engine gone"));
    mocks.projectTexStatus.mockResolvedValue(texStatus());

    await useFilesStore.getState().openProject("opened");
    await settle();

    expect(mocks.getProjectEngine).toHaveBeenCalledTimes(3);
    expect(useFilesStore.getState().engineError).toBe("loadFailed");
    expect(mocks.logError).toHaveBeenCalledWith("load document engine", expect.any(Error));
    expect(mocks.notifyError).not.toHaveBeenCalled();
    expectNoToasts();
  });

  it("recovers from an engine load hiccup without telling anyone", async () => {
    primeOpen();
    mocks.getProjectEngine
      .mockRejectedValueOnce(new Error("ipc busy"))
      .mockResolvedValue(LATEXMK_ENGINE);
    mocks.projectTexStatus.mockResolvedValue(texStatus());

    await useFilesStore.getState().openProject("opened");

    expect(mocks.getProjectEngine).toHaveBeenCalledTimes(2);
    expect(useFilesStore.getState()).toMatchObject({
      engine: LATEXMK_ENGINE,
      engineLoaded: true,
      engineError: null,
    });
    expect(mocks.logError).not.toHaveBeenCalledWith("load document engine", expect.anything());
    expectNoToasts();
  });

  it("logs pinned packages this machine lacks and leaves the install offer to the compile", async () => {
    primeOpen();
    mocks.projectTexStatus.mockResolvedValue(
      texStatus({ missing_packages: ["tools", "pgf"], can_install_missing: true }),
    );

    await useFilesStore.getState().openProject("opened");
    await until(() =>
      mocks.logWarning.mock.calls.some(([scope]) => scope === "tex pin status"),
    );

    expect(mocks.logWarning).toHaveBeenCalledWith(
      "tex pin status",
      "2 pinned packages are not installed: pgf,tools",
    );
    expect(mocks.tlmgrInstall).not.toHaveBeenCalled();
    expect(texDistributionGapNotice("opened")).toBeNull();
    expectNoToasts();
  });

  it("remembers a huge gap for the compile instead of announcing it on open", async () => {
    primeOpen();
    mocks.projectTexStatus.mockResolvedValue(
      texStatus({
        missing_packages: Array.from({ length: 40 }, (_, i) => `pkg${i}`),
        can_install_missing: true,
        pinned_label: "TeX Live 2026",
        local_label: "TinyTeX",
      }),
    );

    await useFilesStore.getState().openProject("opened");
    await until(() => texDistributionGapNotice("opened") !== null);

    expect(texDistributionGapNotice("opened")).toBe(
      core.tex.distributionGap
        .replace("{{pinned}}", "TeX Live 2026")
        .replace("{{local}}", "TinyTeX")
        .replace("{{count}}", "40"),
    );
    expectNoToasts();

    mocks.projectTexStatus.mockResolvedValue(texStatus());
    await useFilesStore.getState().openProject("opened");
    await until(() => texDistributionGapNotice("opened") === null);
  });

  it("logs a differing local distribution without a toast", async () => {
    primeOpen();
    mocks.projectTexStatus.mockResolvedValue(
      texStatus({
        distribution_differs: true,
        pinned_label: "TeX Live 2026",
        local_label: "TinyTeX",
      }),
    );

    await useFilesStore.getState().openProject("opened");
    await until(() =>
      mocks.logWarning.mock.calls.some(([scope]) => scope === "tex pin status"),
    );

    expect(mocks.logWarning).toHaveBeenCalledWith(
      "tex pin status",
      "pinned with TeX Live 2026, compiling with TinyTeX",
    );
    expectNoToasts();
  });

  it("keeps the previous project open when its buffers cannot be saved", async () => {
    primeOpen(LATEX_ENGINE);
    useFilesStore.setState({
      projectId: "project",
      files: { "main.tex": { content: "dirty\n", dirty: true } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });
    mocks.writeFileContent.mockRejectedValue(new Error("read only volume"));

    await useFilesStore.getState().openProject("opened");

    expect(mocks.notifyError).not.toHaveBeenCalled();
    expect(useFilesStore.getState().projectId).toBe("project");
    expect(useFilesStore.getState().saveBlocked).toEqual({
      action: "switch",
      targetProjectId: "opened",
      failures: [{ path: "main.tex", reason: "read only volume" }],
    });
    expect(useFilesStore.getState().files["main.tex"]?.dirty).toBe(true);
  });

  it("switches after the user discards the unsaved changes that blocked it", async () => {
    primeOpen(LATEX_ENGINE);
    useFilesStore.setState({
      projectId: "project",
      files: { "main.tex": { content: "dirty\n", dirty: true } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });
    mocks.writeFileContent.mockRejectedValue(new Error("read only volume"));
    await useFilesStore.getState().openProject("opened");
    expect(useFilesStore.getState().saveBlocked?.action).toBe("switch");

    await useFilesStore.getState().discardUnsavedAndLeave();

    expect(useFilesStore.getState().saveBlocked).toBeNull();
    expect(useFilesStore.getState().projectId).toBe("opened");
  });
});

describe("closeProject", () => {
  it("stays open when a dirty buffer cannot be saved", async () => {
    useFilesStore.setState({
      projectId: "project",
      files: { "main.tex": { content: "dirty\n", dirty: true } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });
    mocks.writeFileContent.mockRejectedValue(new Error("read only volume"));

    await useFilesStore.getState().closeProject();

    expect(mocks.notifyError).not.toHaveBeenCalled();
    expect(useFilesStore.getState().projectId).toBe("project");
    expect(useFilesStore.getState().saveBlocked).toEqual({
      action: "close",
      targetProjectId: null,
      failures: [{ path: "main.tex", reason: "read only volume" }],
    });
  });

  it("names every file that failed and brings the first one to the front", async () => {
    useFilesStore.setState({
      projectId: "project",
      files: {
        "main.tex": { content: "ok\n", dirty: true },
        "project.json": { content: "{}", dirty: true },
        "notes/todo.tex": { content: "x\n", dirty: true },
      },
      openTabs: ["main.tex", "project.json", "notes/todo.tex"],
      activePath: "main.tex",
    });
    mocks.writeFileContent.mockImplementation(async (_project: string, path: string) => {
      if (path === "project.json") {
        throw new Error("project.json is managed by Oleafly and cannot be changed as a project file");
      }
      if (path === "notes/todo.tex") throw new Error("disk full");
      return { generation: 1 };
    });

    await useFilesStore.getState().closeProject();

    const blocked = useFilesStore.getState().saveBlocked;
    expect(blocked?.failures.map((failure) => failure.path)).toEqual([
      "project.json",
      "notes/todo.tex",
    ]);
    expect(blocked?.failures[0]?.reason).toContain("managed by Oleafly");
    expect(useFilesStore.getState().activePath).toBe("project.json");
    expect(useFilesStore.getState().files["main.tex"]?.dirty).toBe(false);
  });

  it("closes after the user discards the unsaved changes that blocked it", async () => {
    useFilesStore.setState({
      projectId: "project",
      files: { "project.json": { content: "{}", dirty: true } },
      openTabs: ["project.json"],
      activePath: "project.json",
    });
    mocks.writeFileContent.mockRejectedValue(new Error("managed by Oleafly"));
    await useFilesStore.getState().closeProject();
    const blocked = useFilesStore.getState().saveBlocked;
    expect(blocked?.action).toBe("close");
    const settled = vi.fn(() => {
      expect(useFilesStore.getState().projectId).toBeNull();
    });
    const stop = onSaveBlockedSettled(settled);

    await useFilesStore.getState().discardUnsavedAndLeave();

    expect(useFilesStore.getState().saveBlocked).toBeNull();
    expect(useFilesStore.getState().projectId).toBeNull();
    expect(settled).toHaveBeenCalledExactlyOnceWith(blocked, true);
    stop();
  });

  it("dismissing the blocked dialog keeps the project and its unsaved buffer", async () => {
    useFilesStore.setState({
      projectId: "project",
      files: { "project.json": { content: "{}", dirty: true } },
      openTabs: ["project.json"],
      activePath: "project.json",
    });
    mocks.writeFileContent.mockRejectedValue(new Error("managed by Oleafly"));
    await useFilesStore.getState().closeProject();
    const blocked = useFilesStore.getState().saveBlocked;
    const settled = vi.fn();
    const stop = onSaveBlockedSettled(settled);

    useFilesStore.getState().dismissSaveBlocked();
    stop();
    useFilesStore.getState().dismissSaveBlocked();

    expect(settled).toHaveBeenCalledExactlyOnceWith(blocked, false);
    expect(useFilesStore.getState().saveBlocked).toBeNull();
    expect(useFilesStore.getState().projectId).toBe("project");
    expect(useFilesStore.getState().files["project.json"]?.dirty).toBe(true);
  });
});

describe("setContent", () => {
  it("never marks a file the backend manages as dirty", () => {
    useFilesStore.setState({
      projectId: "project",
      files: { "project.json": { content: "{}", dirty: false } },
      openTabs: ["project.json"],
      activePath: "project.json",
    });

    useFilesStore.getState().setContent("project.json", "{\"main\": \"x\"}");

    expect(useFilesStore.getState().files["project.json"]).toEqual({
      content: "{}",
      dirty: false,
    });
  });

  it("never marks a file that links outside the folder as dirty", () => {
    useFilesStore.setState({
      projectId: "project",
      manifestHome: "device",
      tree: [
        { path: "refs.bib", is_dir: false, read_only: true },
        { path: "main.tex", is_dir: false },
      ],
      files: { "refs.bib": { content: "@misc{a}", dirty: false } },
      openTabs: ["refs.bib"],
      activePath: "refs.bib",
    });

    useFilesStore.getState().setContent("refs.bib", "@misc{b}");
    useFilesStore.getState().setContent("main.tex", "edited");

    expect(useFilesStore.getState().files["refs.bib"]).toEqual({
      content: "@misc{a}",
      dirty: false,
    });
    expect(useFilesStore.getState().files["main.tex"]?.dirty).toBe(true);
  });
});

describe("read-only folders", () => {
  function setFolderReadOnly(projectId: string, readOnly: boolean): void {
    useFolderAccessStore.setState({
      projectId,
      status: { read_only: readOnly, synced_with: null },
    });
  }

  beforeEach(() => {
    useFilesStore.setState({
      manifestHome: "folder",
      tree: WITH_BIB,
      files: { "main.tex": { content: "Hello", dirty: false } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });
  });

  afterEach(() => {
    useFolderAccessStore.getState().reset(null);
  });

  it("never marks a file dirty while its folder is read-only", () => {
    setFolderReadOnly("project", true);

    expect(useFilesStore.getState().setContent("main.tex", "Hello, typed")).toBe(false);
    expect(useFilesStore.getState().setContent("notes.tex", "new")).toBe(false);

    expect(useFilesStore.getState().files).toEqual({
      "main.tex": { content: "Hello", dirty: false },
    });
  });

  it("takes edits again once the folder is writable", () => {
    setFolderReadOnly("project", true);
    useFilesStore.getState().setContent("main.tex", "Hello, typed");
    setFolderReadOnly("project", false);

    expect(useFilesStore.getState().setContent("main.tex", "Hello, typed")).toBe(true);
    expect(useFilesStore.getState().files["main.tex"]).toMatchObject({
      content: "Hello, typed",
      dirty: true,
    });
  });

  it("ignores the read-only status of a different folder", () => {
    setFolderReadOnly("other", true);

    expect(useFilesStore.getState().setContent("main.tex", "Hello, typed")).toBe(true);
    expect(useFilesStore.getState().files["main.tex"]?.dirty).toBe(true);
  });

  it("refuses to write a file with the read-only folder message", async () => {
    setFolderReadOnly("project", true);

    await expect(
      useFilesStore.getState().writeProjectFile("project", "references.bib", "@book{a,title={A}}\n"),
    ).rejects.toThrow(enShell.openedFolder.readOnly.banner);

    expect(mocks.writeFileContent).not.toHaveBeenCalled();
    expect(mocks.projectMutationGeneration).not.toHaveBeenCalled();
  });
});

describe("importProject", () => {
  it("lets the opened project confirm the import", async () => {
    primeOpen(LATEX_ENGINE);
    mocks.importOverleafProjectCmd.mockResolvedValue("opened");
    mocks.projectTexStatus.mockResolvedValue(texStatus());

    await expect(useFilesStore.getState().importProject("/tmp/paper.zip")).resolves.toBe(
      "opened",
    );
    await settle();

    expect(useFilesStore.getState().projectId).toBe("opened");
    expectNoToasts();
  });
});

describe("file mutation failures", () => {
  it("names the file a copy could not be made of", async () => {
    mocks.copyFile.mockRejectedValue(new Error("disk full"));

    await useFilesStore.getState().copyEntry("main.tex");

    expect(mocks.notifyError).toHaveBeenCalledWith(
      "copy file",
      expect.anything(),
      core.project.copyFailed.replace("{{path}}", "main.tex"),
    );
  });

  it("reports a failed import of outside files", async () => {
    mocks.importPathsIntoProject.mockRejectedValue(new Error("denied"));

    await useFilesStore.getState().importPaths("", ["/tmp/figure.png"]);

    expect(mocks.notifyError).toHaveBeenCalledWith(
      "import files",
      expect.anything(),
      core.project.importFailed,
    );
  });
});

describe("external changes", () => {
  it("keeps a local edit that an external write raced without a toast", async () => {
    useFilesStore.setState({
      files: { "main.tex": { content: "mine\n", dirty: true } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });
    mocks.writeFileContent.mockResolvedValue({ path: "main.tex", generation: 11 });

    expect(
      useFilesStore.getState().applyExternalWrite("project", "main.tex", "theirs\n"),
    ).toBe(false);
    expect(mocks.logError).toHaveBeenCalledWith("external write kept local edit", "main.tex");
    expectNoToasts();
  });

  it("logs a local edit that could not be written back and queues it for autosave", async () => {
    useFilesStore.setState({
      files: { "main.tex": { content: "mine\n", dirty: true } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });
    mocks.writeFileContent.mockRejectedValue(new Error("read only volume"));

    useFilesStore.getState().applyExternalWrite("project", "main.tex", "theirs\n");
    await until(() =>
      mocks.logError.mock.calls.some(([scope]) => scope === "preserve local file change"),
    );

    expect(useFilesStore.getState().files["main.tex"]?.dirty).toBe(true);
    expect(mocks.notifyError).not.toHaveBeenCalled();
    expectNoToasts();
  });

  it("restores unsaved edits that an external delete removed without a toast", async () => {
    useFilesStore.setState({
      files: { "main.tex": { content: "mine\n", dirty: true } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });
    mocks.writeFileContent.mockResolvedValue({ path: "main.tex", generation: 11 });

    expect(useFilesStore.getState().applyExternalDelete("project", "main.tex")).toBe(
      false,
    );
    expect(mocks.logError).toHaveBeenCalledWith("external delete kept unsaved files", "main.tex");
    expectNoToasts();
  });

  it("logs an unsaved edit that could not be restored after a delete", async () => {
    useFilesStore.setState({
      files: { "main.tex": { content: "mine\n", dirty: true } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });
    mocks.writeFileContent.mockRejectedValue(new Error("read only volume"));

    useFilesStore.getState().applyExternalDelete("project", "main.tex");
    await until(() =>
      mocks.logError.mock.calls.some(
        ([scope]) => scope === "restore local file after external delete",
      ),
    );

    expect(mocks.notifyError).not.toHaveBeenCalled();
    expectNoToasts();
  });
});

describe("applyProjectStateChanged", () => {
  const event = (revision: number): ProjectStateChanged =>
    ({
      projectId: "project",
      revision,
      reason: "settings",
      filesChanged: true,
      mutationGeneration: 4,
      project: { ...META, name: "Paper" },
      engine: LATEX_ENGINE,
    }) as ProjectStateChanged;

  it("reports files it could not reload in one keyed toast", async () => {
    mocks.listFiles
      .mockRejectedValueOnce(new Error("tree unavailable"))
      .mockResolvedValueOnce(MAIN_ONLY)
      .mockRejectedValueOnce(new Error("tree unavailable"))
      .mockResolvedValue(MAIN_ONLY);

    const first = await useFilesStore
      .getState()
      .applyProjectStateChanged(event(Date.now()));
    const second = await useFilesStore
      .getState()
      .applyProjectStateChanged(event(Date.now() + 1));

    expect([first, second]).toEqual([false, false]);
    expect(mocks.notifyError).not.toHaveBeenCalled();
    expect(mocks.logError).toHaveBeenCalledWith(
      "reload project after external change",
      expect.any(Error),
    );
    expect(mocks.toastErrorUnique).toHaveBeenCalledTimes(2);
    for (const call of mocks.toastErrorUnique.mock.calls) {
      expect(call).toEqual(["project-reload:project", core.externalChange.reloadFailed]);
    }
  });

  it("restores unsaved files a project update removed without a toast", async () => {
    useFilesStore.setState({
      files: { "gone.tex": { content: "mine\n", dirty: true } },
      openTabs: ["gone.tex"],
      activePath: "gone.tex",
    });
    mocks.listFiles.mockResolvedValue(MAIN_ONLY);
    mocks.readFileContent.mockResolvedValue("");
    mocks.writeFileContent.mockResolvedValue({ path: "gone.tex", generation: 12 });

    await useFilesStore.getState().applyProjectStateChanged(event(Date.now() + 2));

    expect(mocks.logError).toHaveBeenCalledWith(
      "restore unsaved files after project update",
      "gone.tex",
    );
    expect(useFilesStore.getState().files["gone.tex"]).toMatchObject({ content: "mine\n" });
    expectNoToasts();
  });

  it("counts as a reload of the open file only when that file's text changed", async () => {
    useFilesStore.setState({
      files: { "main.tex": { content: "main\n", dirty: false }, "notes.md": { content: "notes\n", dirty: false } },
      openTabs: ["main.tex", "notes.md"],
      activePath: "notes.md",
    });
    const onDisk: Record<string, string> = { "main.tex": "pulled\n", "notes.md": "notes\n" };
    mocks.listFiles.mockResolvedValue([...MAIN_ONLY, { path: "notes.md", is_dir: false }]);
    mocks.readFileContent.mockImplementation(async (_id: string, path: string) => onDisk[path]);
    const { reloadVersion } = useFilesStore.getState();

    await useFilesStore.getState().applyProjectStateChanged(event(Date.now() + 3));
    expect(useFilesStore.getState().files["main.tex"].content).toBe("pulled\n");
    expect(useFilesStore.getState().reloadVersion).toBe(reloadVersion);

    onDisk["notes.md"] = "pulled notes\n";
    await useFilesStore.getState().applyProjectStateChanged(event(Date.now() + 4));
    expect(useFilesStore.getState().files["notes.md"].content).toBe("pulled notes\n");
    expect(useFilesStore.getState().reloadVersion).toBe(reloadVersion + 1);
  });
});

describe("a folder listing that stops before every open file", () => {
  const event = (revision: number): ProjectStateChanged =>
    ({
      projectId: "project",
      revision,
      reason: "settings",
      filesChanged: true,
      mutationGeneration: 4,
      project: { ...META, name: "Paper" },
      engine: LATEX_ENGINE,
    }) as ProjectStateChanged;

  function openFiles(manifestHome: "library" | "device") {
    useFilesStore.setState({
      manifestHome,
      files: {
        "main.tex": { content: "main\n", dirty: false },
        "paper/deep.tex": { content: "deep\n", dirty: false },
        "paper/draft.tex": { content: "mine\n", dirty: true },
        "gone.tex": { content: "old\n", dirty: false },
      },
      openTabs: ["main.tex", "paper/deep.tex", "paper/draft.tex", "gone.tex"],
      activePath: "paper/deep.tex",
    });
  }

  it("asks the disk before closing tabs the listing never reached", async () => {
    openFiles("device");
    mocks.projectManifestHome.mockResolvedValue("device");
    mocks.listFileTree.mockResolvedValue({ entries: MAIN_ONLY, truncated: true });
    mocks.existingProjectFiles.mockResolvedValue(["paper/deep.tex", "paper/draft.tex"]);
    mocks.readFileContent.mockImplementation(async (_id: string, path: string) =>
      path === "paper/deep.tex" ? "deep, restored\n" : "main\n",
    );

    await useFilesStore.getState().applyProjectStateChanged(event(Date.now() + 10));

    const state = useFilesStore.getState();
    expect(mocks.existingProjectFiles).toHaveBeenCalledWith(
      "project",
      expect.arrayContaining(["paper/deep.tex", "paper/draft.tex", "gone.tex"]),
    );
    expect(state.openTabs).toEqual(["main.tex", "paper/deep.tex", "paper/draft.tex"]);
    expect(state.activePath).toBe("paper/deep.tex");
    expect(state.files["paper/deep.tex"]).toEqual({ content: "deep, restored\n", dirty: false });
    expect(state.files["paper/draft.tex"]).toEqual({ content: "mine\n", dirty: true });
    expect(state.files["gone.tex"]).toBeUndefined();
    expect(mocks.logError).not.toHaveBeenCalledWith(
      "restore unsaved files after project update",
      expect.anything(),
    );
  });

  it("keeps trusting a complete library listing", async () => {
    openFiles("library");
    mocks.listFileTree.mockResolvedValue({ entries: MAIN_ONLY, truncated: false });
    mocks.writeFileContent.mockResolvedValue({ path: "paper/draft.tex", generation: 12 });

    await useFilesStore.getState().applyProjectStateChanged(event(Date.now() + 11));

    expect(mocks.existingProjectFiles).not.toHaveBeenCalled();
    expect(useFilesStore.getState().openTabs).toEqual(["main.tex", "paper/draft.tex"]);
  });
});

describe("import compatibility findings", () => {
  const MINTED = String.raw`\usepackage{minted}\usepackage{glossaries}\makeglossaries`;
  const BIBLATEX = String.raw`\usepackage[backend=biber,style=authoryear]{biblatex}`;
  const BIBLATEX_AND_SHELL = `${BIBLATEX}\n\\write18{ls}`;

  function primeScan(id: string, content: string) {
    mocks.getProject.mockResolvedValue({ ...META, id, main_doc: "main.tex" });
    mocks.projectMutationGeneration.mockResolvedValue(7);
    mocks.listFiles.mockResolvedValue(MAIN_ONLY);
    mocks.getProjectEngine.mockResolvedValue(LATEX_ENGINE);
    mocks.readFileContent.mockResolvedValue(content);
    mocks.mcpSetActiveProject.mockResolvedValue(undefined);
  }

  it("remembers blockers for the compile instead of prompting on open", async () => {
    primeScan("blockers", MINTED);

    await useFilesStore.getState().openProject("blockers");
    await until(() => projectCompatibilityFindings("blockers").length > 0);

    const ids = projectCompatibilityFindings("blockers").map((finding) => finding.id);
    expect(ids).toContain("minted");
    expect(mocks.logInfo).toHaveBeenCalledWith(
      "project compatibility",
      expect.stringContaining("minted"),
    );
    expectNoToasts();
  });

  it("forgets remembered blockers once the user keeps the bundled engine", async () => {
    primeScan("kept", MINTED);

    await useFilesStore.getState().openProject("kept");
    await until(() => projectCompatibilityFindings("kept").length > 0);
    localStorage.setItem(
      "oleafly.engineHint.kept",
      projectCompatibilityFindings("kept").map((finding) => finding.id).join(","),
    );

    expect(projectCompatibilityFindings("kept")).toEqual([]);
  });

  it("logs the single biblatex note and remembers it as seen", async () => {
    primeScan("biblatex", BIBLATEX);

    await useFilesStore.getState().openProject("biblatex");
    await until(() =>
      mocks.logInfo.mock.calls.some(([scope]) => scope === "project compatibility"),
    );

    expect(mocks.logInfo).toHaveBeenCalledWith(
      "project compatibility",
      "import notes found on open: biblatex-biber",
    );
    expect(
      engineHintDismissed("biblatex", [
        { id: "biblatex-biber", level: "warning", title: "", detail: "" },
      ]),
    ).toBe(true);
    expect(projectCompatibilityFindings("biblatex")).toEqual([]);
    expectNoToasts();
  });

  it("logs several import notes together", async () => {
    primeScan("notes", BIBLATEX_AND_SHELL);

    await useFilesStore.getState().openProject("notes");
    await until(() =>
      mocks.logInfo.mock.calls.some(([scope]) => scope === "project compatibility"),
    );

    const [, detail] =
      mocks.logInfo.mock.calls.find(([scope]) => scope === "project compatibility") ?? [];
    expect(detail).toContain("biblatex-biber");
    expect(String(detail).split(", ")).toHaveLength(2);
    expectNoToasts();
  });
});

describe("external write over a queued save", () => {
  it("logs an external update that could not be persisted and keeps it dirty", async () => {
    let release: (value: { path: string; generation: number }) => void = () => {};
    const started = new Promise<void>((resolveStarted) => {
      mocks.writeFileContent.mockImplementationOnce(() => {
        resolveStarted();
        return new Promise<{ path: string; generation: number }>((resolve) => {
          release = resolve;
        });
      });
    });
    mocks.writeFileContent.mockRejectedValue(new Error("read only volume"));
    useFilesStore.setState({
      tree: WITH_BIB,
      files: { "references.bib": { content: "mine\n", dirty: true } },
      openTabs: ["references.bib"],
      activePath: "references.bib",
    });

    const write = useFilesStore.getState().saveFile("references.bib");
    await started;
    useFilesStore.setState({
      files: { "references.bib": { content: "mine\n", dirty: false } },
    });

    expect(
      useFilesStore.getState().applyExternalWrite("project", "references.bib", "theirs\n"),
    ).toBe(true);

    release({ path: "references.bib", generation: 9 });
    await write;
    await until(() =>
      mocks.logError.mock.calls.some(
        ([label]) => label === "preserve external file change",
      ),
    );
    expect(useFilesStore.getState().files["references.bib"]).toEqual({
      content: "theirs\n",
      dirty: true,
    });
    expect(mocks.notifyError).not.toHaveBeenCalled();
    expectNoToasts();
  });
});


describe("a project folder that goes away", () => {
  const AUTOSAVE_MS = 1_500;
  const missing = `@oleafly/error:${JSON.stringify({
    code: "project.linked_missing",
    params: { folder: "thesis" },
    detail: null,
  })}`;

  beforeEach(() => {
    useFilesStore.setState({
      projectId: "linked-a",
      files: { "main.tex": { content: "start\n", dirty: false } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });
    useProjectAvailabilityStore.getState().reset("linked-a");
  });

  afterEach(async () => {
    useFilesStore.setState({ files: {}, saveBlocked: null });
    await useFilesStore.getState().closeProject();
    useProjectAvailabilityStore.getState().reset(null);
  });

  it("stops autosaving without a toast, keeps the edit, and saves it once the folder is back", async () => {
    vi.useFakeTimers();
    try {
      mocks.writeFileContent.mockRejectedValue(missing);
      useFilesStore.getState().setContent("main.tex", "typed\n");
      await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
      await vi.waitFor(() =>
        expect(useProjectAvailabilityStore.getState().availability).toBe("missing"),
      );
      expect(mocks.toastErrorUnique).not.toHaveBeenCalled();
      expect(mocks.toastError).not.toHaveBeenCalled();

      useFilesStore.getState().setContent("main.tex", "typed more\n");
      await vi.advanceTimersByTimeAsync(AUTOSAVE_MS * 4);
      expect(mocks.writeFileContent).toHaveBeenCalledTimes(1);
      expect(useFilesStore.getState().files["main.tex"]).toMatchObject({
        content: "typed more\n",
        dirty: true,
      });

      mocks.writeFileContent.mockResolvedValue({ path: "main.tex", generation: 9 });
      useProjectAvailabilityStore.getState().report("linked-a", "ok");
      useFilesStore.getState().resumeAutosave("linked-a");
      await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
      await vi.waitFor(() => expect(useFilesStore.getState().files["main.tex"]?.dirty).toBe(false));
      expect(mocks.writeFileContent).toHaveBeenLastCalledWith(
        "linked-a",
        "main.tex",
        "typed more\n",
        expect.any(Number),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a save the user asked for quiet when the folder is gone", () => {
    reportFileSaveFailure("editor save", "linked-a", "main.tex", missing, true);
    expect(useProjectAvailabilityStore.getState().availability).toBe("missing");
    expect(mocks.toastErrorUnique).not.toHaveBeenCalled();
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it("opens nothing and says so once, through the folder notice, when the folder is gone", async () => {
    mocks.readFileContent.mockRejectedValue(missing);
    await useFilesStore.getState().openFile("intro.tex");
    expect(useProjectAvailabilityStore.getState().availability).toBe("missing");
    expect(mocks.logWarning).toHaveBeenCalledWith("open file", missing);
    expect(mocks.logError).not.toHaveBeenCalled();
    expect(mocks.toastErrorUnique).not.toHaveBeenCalled();
  });

  it("blocks closing with unsaved edits without writing to the missing folder", async () => {
    useFilesStore.setState({ files: { "main.tex": { content: "typed\n", dirty: true } } });
    useProjectAvailabilityStore.getState().report("linked-a", "missing");
    await useFilesStore.getState().closeProject();
    expect(mocks.writeFileContent).not.toHaveBeenCalled();
    expect(useFilesStore.getState().projectId).toBe("linked-a");
    expect(useFilesStore.getState().saveBlocked).toEqual({
      action: "close",
      targetProjectId: null,
      failures: [{ path: "main.tex", reason: enCore.folderUnavailable.saveReason }],
    });
    expect(useFilesStore.getState().files["main.tex"]).toMatchObject({
      content: "typed\n",
      dirty: true,
    });
  });

  it("refreshes nothing while the folder is gone and reports a folder that vanishes during a refresh", async () => {
    useProjectAvailabilityStore.getState().report("linked-a", "missing");
    await useFilesStore.getState().refreshTree();
    expect(mocks.listFiles).not.toHaveBeenCalled();

    useProjectAvailabilityStore.getState().report("linked-a", "ok");
    mocks.listFiles.mockRejectedValueOnce(missing);
    await expect(useFilesStore.getState().refreshTree()).resolves.toBe(false);
    expect(useProjectAvailabilityStore.getState().availability).toBe("missing");
  });

  it("copies every open text buffer with its line endings and skips managed files", async () => {
    useProjectAvailabilityStore.getState().report("linked-a", "missing");
    useFilesStore.setState({ files: {} });
    mocks.readFileContent.mockResolvedValue("one\r\ntwo\r\n");
    await useFilesStore.getState().openFile("main.tex");
    useFilesStore.getState().setContent("main.tex", "one\ntwo\nthree\n");
    useFilesStore.setState((state) => ({
      files: {
        ...state.files,
        "refs.bib": { content: "@misc{a}\n", dirty: false },
        ".oleafly/build/main.log": { content: "log", dirty: false },
      },
    }));
    expect(collectOpenBuffersForCopy("linked-a")).toEqual([
      { path: "main.tex", content: "one\r\ntwo\r\nthree\r\n" },
      { path: "refs.bib", content: "@misc{a}\n" },
    ]);
    expect(collectOpenBuffersForCopy("other")).toEqual([]);
  });
});

describe("folder listings that stop early", () => {
  it("remembers when the backend stopped listing a large folder", async () => {
    mocks.listFileTree.mockResolvedValueOnce({ entries: MAIN_ONLY, truncated: true });
    await useFilesStore.getState().refreshTree();
    expect(useFilesStore.getState().tree).toEqual(MAIN_ONLY);
    expect(useFilesStore.getState().treeTruncated).toBe(true);

    await useFilesStore.getState().refreshTree();
    expect(useFilesStore.getState().tree).toEqual(WITH_BIB);
    expect(useFilesStore.getState().treeTruncated).toBe(false);
  });

  it("keeps unreadable entries in the tree", async () => {
    const tree = [
      { path: "locked", is_dir: true, unreadable: true },
      { path: "main.tex", is_dir: false },
    ];
    mocks.listFileTree.mockResolvedValueOnce({ entries: tree, truncated: false });
    await useFilesStore.getState().refreshTree();
    expect(useFilesStore.getState().tree).toEqual(tree);
  });

  it("keeps an unchanged tree when a flag is absent on one side and false on the other", async () => {
    const tree = [
      { path: "locked", is_dir: true, unreadable: true },
      { path: "main.tex", is_dir: false, placeholder: false, read_only: true, partial: false },
    ];
    useFilesStore.setState({ tree, treeTruncated: false });
    mocks.listFileTree.mockResolvedValueOnce({
      entries: [
        { path: "locked", is_dir: true, unreadable: true, placeholder: false, read_only: false },
        { path: "main.tex", is_dir: false, unreadable: false, read_only: true },
      ],
      truncated: false,
    });
    await expect(useFilesStore.getState().refreshTree({ keepUnchanged: true })).resolves.toBe(
      false,
    );
    expect(useFilesStore.getState().tree).toBe(tree);
  });

  it.each([
    "unreadable",
    "placeholder",
    "read_only",
    "partial",
  ] as const)("replaces an unchanged-looking tree when %s flips", async (flag) => {
    const tree = [{ path: "main.tex", is_dir: false }];
    const flipped = [{ path: "main.tex", is_dir: false, [flag]: true }];
    useFilesStore.setState({ tree, treeTruncated: false });
    mocks.listFileTree.mockResolvedValueOnce({ entries: flipped, truncated: false });
    await expect(useFilesStore.getState().refreshTree({ keepUnchanged: true })).resolves.toBe(true);
    expect(useFilesStore.getState().tree).toEqual(flipped);

    mocks.listFileTree.mockResolvedValueOnce({ entries: tree, truncated: false });
    await expect(useFilesStore.getState().refreshTree({ keepUnchanged: true })).resolves.toBe(true);
    expect(useFilesStore.getState().tree).toEqual(tree);
  });
});

describe("autosave failures", () => {
  const AUTOSAVE_MS = 1_500;
  let projectRun = 0;
  let projectId = "";

  function autosaveFailedCopy() {
    return i18n.t(($) => $.core.project.autosaveFailed);
  }

  function autosaveLogs() {
    return mocks.logError.mock.calls.filter(([scope]) => scope === "autosave").length;
  }

  beforeEach(() => {
    projectRun += 1;
    projectId = `autosave-project-${projectRun}`;
    useFilesStore.setState({
      projectId,
      files: { "main.tex": { content: "start\n", dirty: false } },
      openTabs: ["main.tex"],
      activePath: "main.tex",
    });
    mocks.toastErrorUnique.mockReturnValue(41);
  });

  afterEach(async () => {
    useFilesStore.setState({ files: {}, saveBlocked: null });
    await useFilesStore.getState().closeProject();
  });

  it("shows one sticky error for automatic saves and does not raise it again after a save lands", async () => {
    vi.useFakeTimers();
    try {
      mocks.writeFileContent.mockRejectedValue(new Error("disk full"));
      for (const content of ["a\n", "ab\n", "abc\n"]) {
        useFilesStore.getState().setContent("main.tex", content);
        await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
      }
      await vi.waitFor(() => expect(mocks.writeFileContent).toHaveBeenCalledTimes(3));
      await vi.waitFor(() => expect(autosaveLogs()).toBe(3));

      expect(mocks.toastErrorUnique).toHaveBeenCalledTimes(1);
      expect(mocks.toastErrorUnique).toHaveBeenCalledWith(
        saveFailureToastKey(projectId),
        autosaveFailedCopy(),
        undefined,
        true,
      );
      expect(mocks.notifyError).not.toHaveBeenCalled();

      mocks.writeFileContent.mockResolvedValue({ path: "main.tex", generation: 9 });
      useFilesStore.getState().setContent("main.tex", "abcd\n");
      await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
      await vi.waitFor(() => expect(mocks.toastDismiss).toHaveBeenCalledWith(41));
      expect(useFilesStore.getState().files["main.tex"]?.dirty).toBe(false);

      for (let cycle = 1; cycle <= 3; cycle++) {
        mocks.writeFileContent.mockRejectedValue(new Error("disk full"));
        useFilesStore.getState().setContent("main.tex", `failed ${cycle}\n`);
        await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
        await vi.waitFor(() => expect(autosaveLogs()).toBe(3 + cycle));

        mocks.writeFileContent.mockResolvedValue({ path: "main.tex", generation: 9 });
        useFilesStore.getState().setContent("main.tex", `saved ${cycle}\n`);
        await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
        await vi.waitFor(() =>
          expect(useFilesStore.getState().files["main.tex"]).toMatchObject({
            content: `saved ${cycle}\n`,
            dirty: false,
          }),
        );
      }

      expect(mocks.toastErrorUnique).toHaveBeenCalledTimes(1);
      expect(mocks.notifyError).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stays quiet about automatic saves after the project is closed and opened again", async () => {
    vi.useFakeTimers();
    try {
      mocks.writeFileContent.mockRejectedValue(new Error("disk full"));
      useFilesStore.getState().setContent("main.tex", "typed\n");
      await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
      await vi.waitFor(() => expect(mocks.toastErrorUnique).toHaveBeenCalledTimes(1));

      useFilesStore.setState({ files: { "main.tex": { content: "typed\n", dirty: false } } });
      await useFilesStore.getState().closeProject();
      useFilesStore.setState({
        projectId,
        files: { "main.tex": { content: "start\n", dirty: false } },
        openTabs: ["main.tex"],
        activePath: "main.tex",
      });
      useFilesStore.getState().setContent("main.tex", "typed again\n");
      await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
      await vi.waitFor(() => expect(autosaveLogs()).toBe(2));

      expect(mocks.toastErrorUnique).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the error up while another file still fails to save", async () => {
    vi.useFakeTimers();
    try {
      useFilesStore.setState({
        files: {
          "main.tex": { content: "start\n", dirty: false },
          "notes.tex": { content: "notes\n", dirty: false },
        },
        openTabs: ["main.tex", "notes.tex"],
      });
      mocks.writeFileContent.mockImplementation(async (_project: string, path: string) => {
        if (path === "notes.tex") throw new Error("permission denied");
        return { path, generation: 9 };
      });

      useFilesStore.getState().setContent("notes.tex", "notes, edited\n");
      await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
      await vi.waitFor(() => expect(mocks.toastErrorUnique).toHaveBeenCalledTimes(1));

      useFilesStore.getState().setContent("main.tex", "main, edited\n");
      await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
      await vi.waitFor(() =>
        expect(useFilesStore.getState().files["main.tex"]?.dirty).toBe(false),
      );

      expect(useFilesStore.getState().files["notes.tex"]?.dirty).toBe(true);
      expect(mocks.toastDismiss).not.toHaveBeenCalled();
      expect(mocks.toastErrorUnique).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("retries a generation conflict quietly", async () => {
    vi.useFakeTimers();
    try {
      mocks.writeFileContent
        .mockRejectedValueOnce(
          new Error("mutation conflict at generation 8: the target changed after expectedGeneration"),
        )
        .mockResolvedValue({ path: "main.tex", generation: 9 });

      useFilesStore.getState().setContent("main.tex", "typed\n");
      await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
      await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
      await vi.waitFor(() =>
        expect(useFilesStore.getState().files["main.tex"]?.dirty).toBe(false),
      );

      expect(mocks.writeFileContent).toHaveBeenCalledTimes(2);
      expect(mocks.logError).toHaveBeenCalledWith("autosave", expect.any(Error));
      expect(mocks.notifyError).not.toHaveBeenCalled();
      expectNoToasts();
    } finally {
      vi.useRealTimers();
    }
  });

  it("answers every explicit save that fails, but not repeated autosaves", async () => {
    vi.useFakeTimers();
    try {
      const failure = new Error("disk full");
      mocks.writeFileContent.mockRejectedValue(failure);
      useFilesStore.getState().setContent("main.tex", "typed\n");
      await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
      await vi.waitFor(() => expect(mocks.toastErrorUnique).toHaveBeenCalledTimes(1));

      reportFileSaveFailure("editor save", projectId, "main.tex", failure, true);
      reportFileSaveFailure("editor save", projectId, "main.tex", failure, true);
      expect(mocks.toastErrorUnique).toHaveBeenCalledTimes(3);
      expect(mocks.toastErrorUnique).toHaveBeenLastCalledWith(
        saveFailureToastKey(projectId),
        autosaveFailedCopy(),
        undefined,
        true,
      );

      useFilesStore.getState().setContent("main.tex", "typed more\n");
      await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
      await vi.waitFor(() => expect(mocks.writeFileContent).toHaveBeenCalledTimes(2));
      expect(mocks.toastErrorUnique).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops the error once the failing file no longer has unsaved changes", async () => {
    vi.useFakeTimers();
    try {
      mocks.writeFileContent.mockRejectedValue(new Error("disk full"));
      useFilesStore.getState().setContent("main.tex", "typed\n");
      await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
      await vi.waitFor(() => expect(mocks.toastErrorUnique).toHaveBeenCalledTimes(1));

      useFilesStore.setState({ files: {}, openTabs: [], activePath: null });

      expect(mocks.toastDismiss).toHaveBeenCalledWith(41);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops the error when the project closes", async () => {
    vi.useFakeTimers();
    try {
      mocks.writeFileContent.mockRejectedValue(new Error("disk full"));
      useFilesStore.getState().setContent("main.tex", "typed\n");
      await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
      await vi.waitFor(() => expect(mocks.toastErrorUnique).toHaveBeenCalledTimes(1));

      useFilesStore.setState({ files: { "main.tex": { content: "typed\n", dirty: false } } });
      await useFilesStore.getState().closeProject();

      expect(mocks.toastDismiss).toHaveBeenCalledWith(41);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("engine setting failures", () => {
  beforeEach(() => {
    useFilesStore.setState({ engine: LATEX_ENGINE, engineLoaded: true, engineError: null });
  });

  it("logs a refused main document, reloads the unchanged engine and leaves the report to the caller", async () => {
    const failure = new Error("not a source file");
    mocks.setMainDocCmd.mockRejectedValue(failure);
    mocks.getProjectEngine.mockResolvedValue(LATEX_ENGINE);

    await expect(useFilesStore.getState().setMainDoc("figure.png")).rejects.toBe(failure);

    expect(useFilesStore.getState()).toMatchObject({
      mainDoc: "main.tex",
      engine: LATEX_ENGINE,
      engineLoaded: true,
      engineError: null,
    });
    expect(mocks.logError).toHaveBeenCalledWith("set main document", failure);
    expect(mocks.notifyError).not.toHaveBeenCalled();
    expectNoToasts();
  });

  it("logs a refused engine switch and keeps the project compilable", async () => {
    const failure = new Error("latexmk is not installed");
    mocks.setProjectEngineCmd.mockRejectedValue(failure);
    mocks.getProjectEngine.mockResolvedValue(LATEX_ENGINE);

    await expect(useFilesStore.getState().setEngine("latexmk")).rejects.toBe(failure);

    expect(useFilesStore.getState()).toMatchObject({
      engine: LATEX_ENGINE,
      engineLoaded: true,
      engineError: null,
    });
    expect(mocks.logError).toHaveBeenCalledWith("set compile engine", failure);
    expect(mocks.notifyError).not.toHaveBeenCalled();
    expectNoToasts();
  });

  it("marks the engine unavailable when it cannot be reloaded after a refused switch", async () => {
    const failure = new Error("latexmk is not installed");
    mocks.setProjectEngineCmd.mockRejectedValue(failure);
    mocks.getProjectEngine.mockRejectedValue(new Error("engine gone"));

    await expect(useFilesStore.getState().setEngine("latexmk")).rejects.toBe(failure);

    expect(mocks.getProjectEngine).toHaveBeenCalledTimes(3);
    expect(useFilesStore.getState()).toMatchObject({
      engineLoaded: false,
      engineError: "loadFailed",
    });
    expect(mocks.logError).toHaveBeenCalledWith("load document engine", expect.any(Error));
    expectNoToasts();
  });

  it("pins a Typst version, resets the compile and loads the new descriptor", async () => {
    const typst = {
      ...LATEX_ENGINE,
      id: "typst" as const,
      source_format: "typst" as const,
      typst_version: "0.13.1",
      typst_resolved: { version: "0.13.1", source: "downloaded" as const },
      typst_missing: null,
    };
    mocks.setProjectTypstVersion.mockResolvedValue({ main_doc: "main.typ" });
    mocks.getProjectEngine.mockResolvedValue(typst);

    await useFilesStore.getState().setTypstVersion("0.13.1");

    expect(mocks.setProjectTypstVersion).toHaveBeenCalledExactlyOnceWith("project", "0.13.1");
    expect(mocks.resetCompile).toHaveBeenCalled();
    expect(useFilesStore.getState()).toMatchObject({ engine: typst, engineLoaded: true, engineError: null });
    expectNoToasts();
  });

  it("logs a refused Typst version and keeps the project compilable", async () => {
    const failure = new Error("not a Typst project");
    mocks.setProjectTypstVersion.mockRejectedValue(failure);
    mocks.getProjectEngine.mockResolvedValue(LATEX_ENGINE);

    await expect(useFilesStore.getState().setTypstVersion(null)).rejects.toBe(failure);

    expect(mocks.setProjectTypstVersion).toHaveBeenCalledExactlyOnceWith("project", null);
    expect(useFilesStore.getState()).toMatchObject({ engine: LATEX_ENGINE, engineLoaded: true, engineError: null });
    expect(mocks.logError).toHaveBeenCalledWith("set Typst version", failure);
    expectNoToasts();
  });

  it("logs a refused external command setting and leaves the report to the picker", async () => {
    const failure = new Error("project.json is read only");
    mocks.setProjectShellEscapeCmd.mockRejectedValue(failure);

    await expect(useFilesStore.getState().setShellEscape(true)).rejects.toBe(failure);

    expect(mocks.logError).toHaveBeenCalledWith("allow external TeX commands", failure);
    expect(mocks.notifyError).not.toHaveBeenCalled();
    expectNoToasts();
  });

  it("retries the engine after the main document is renamed and only logs a lasting failure", async () => {
    mocks.renameFile.mockResolvedValue("paper.tex");
    mocks.getProjectEngine.mockRejectedValue(new Error("engine gone"));

    await expect(useFilesStore.getState().renameEntry("main.tex", "paper.tex")).resolves.toBe(
      "paper.tex",
    );

    expect(mocks.getProjectEngine).toHaveBeenCalledTimes(3);
    expect(useFilesStore.getState()).toMatchObject({
      mainDoc: "paper.tex",
      engineLoaded: false,
      engineError: "renameReloadFailed",
    });
    expect(mocks.logError).toHaveBeenCalledWith("rename main document", expect.any(Error));
    expect(mocks.notifyError).not.toHaveBeenCalled();
    expectNoToasts();
  });

  it("recovers the engine after the main document is renamed through a brief failure", async () => {
    mocks.renameFile.mockResolvedValue("paper.tex");
    mocks.getProjectEngine
      .mockRejectedValueOnce(new Error("ipc busy"))
      .mockResolvedValue(LATEX_ENGINE);

    await useFilesStore.getState().renameEntry("main.tex", "paper.tex");

    expect(useFilesStore.getState()).toMatchObject({
      mainDoc: "paper.tex",
      engine: LATEX_ENGINE,
      engineLoaded: true,
      engineError: null,
    });
    expectNoToasts();
  });
});

describe("refreshEngine", () => {
  it("picks up the engine a newly trusted folder may now use, without reopening", async () => {
    primeOpen(LATEX_ENGINE);
    await useFilesStore.getState().openProject("linked-0123");
    mocks.getProjectEngine.mockResolvedValue(LATEXMK_ENGINE);
    await useFilesStore.getState().refreshEngine();
    expect(useFilesStore.getState()).toMatchObject({
      engine: LATEXMK_ENGINE,
      engineLoaded: true,
      engineError: null,
    });
    expectNoToasts();
  });

  it("does nothing without an open project", async () => {
    await useFilesStore.getState().closeProject();
    mocks.getProjectEngine.mockClear();
    await useFilesStore.getState().refreshEngine();
    expect(mocks.getProjectEngine).not.toHaveBeenCalled();
  });
});

describe("an opened folder without its main document", () => {
  it("opens on the file tree without trying to open the missing main", async () => {
    primeOpen(LATEX_ENGINE);
    mocks.projectManifestHome.mockResolvedValue("device");
    mocks.listFiles.mockResolvedValue([
      { path: "notes", is_dir: true },
      { path: "notes/draft.md", is_dir: false },
    ]);
    await useFilesStore.getState().openProject("linked-0123");
    await settle();
    expect(mocks.readFileContent).not.toHaveBeenCalledWith("linked-0123", "main.tex");
    expect(useFilesStore.getState()).toMatchObject({
      projectId: "linked-0123",
      activePath: null,
      openTabs: [],
      loading: false,
    });
    expectNoToasts();
  });

  it("still opens a library project's main document as before", async () => {
    primeOpen(LATEX_ENGINE);
    mocks.listFiles.mockResolvedValue([]);
    await useFilesStore.getState().openProject("paper");
    await settle();
    expect(mocks.readFileContent).toHaveBeenCalledWith("paper", "main.tex");
  });
});

describe("a project opened live before its files arrive", () => {
  it("opens the main document once the live session puts it in the folder, with no error first", async () => {
    primeOpen(LATEX_ENGINE);
    mocks.listFiles.mockResolvedValue([{ path: "project.json", is_dir: false }]);
    openMainWhenItArrives("paper");
    await useFilesStore.getState().openProject("paper");
    await settle();
    expect(mocks.readFileContent).not.toHaveBeenCalledWith("paper", "main.tex");
    expect(mocks.toastErrorUnique).not.toHaveBeenCalled();
    expect(useFilesStore.getState().activePath).toBeNull();

    mocks.listFiles.mockResolvedValue([
      { path: "project.json", is_dir: false },
      { path: "main.tex", is_dir: false },
    ]);
    await useFilesStore.getState().refreshTree();
    await settle();
    expect(mocks.readFileContent).toHaveBeenCalledWith("paper", "main.tex");
  });

  it("stops waiting for the main document once you open another file", async () => {
    primeOpen(LATEX_ENGINE);
    mocks.listFiles.mockResolvedValue([
      { path: "project.json", is_dir: false },
      { path: "notes.tex", is_dir: false },
    ]);
    openMainWhenItArrives("paper");
    await useFilesStore.getState().openProject("paper");
    await settle();
    await useFilesStore.getState().openFile("notes.tex");
    mocks.readFileContent.mockClear();
    mocks.listFiles.mockResolvedValue([
      { path: "project.json", is_dir: false },
      { path: "notes.tex", is_dir: false },
      { path: "main.tex", is_dir: false },
    ]);
    await useFilesStore.getState().refreshTree();
    await settle();
    expect(mocks.readFileContent).not.toHaveBeenCalledWith("paper", "main.tex");
  });

  it("leaves a file already in front when the main document arrives later", async () => {
    primeOpen(LATEX_ENGINE);
    mocks.listFiles.mockResolvedValue([
      { path: "project.json", is_dir: false },
      { path: "notes.tex", is_dir: false },
    ]);
    openMainWhenItArrives("paper");
    await useFilesStore.getState().openProject("paper");
    await settle();
    useFilesStore.setState({ activePath: "notes.tex" });
    mocks.readFileContent.mockClear();
    mocks.listFiles.mockResolvedValue([
      { path: "project.json", is_dir: false },
      { path: "notes.tex", is_dir: false },
      { path: "main.tex", is_dir: false },
    ]);
    await useFilesStore.getState().refreshTree();
    await settle();
    expect(mocks.readFileContent).not.toHaveBeenCalledWith("paper", "main.tex");
  });
});

describe("project.json in an opened folder", () => {
  it("opens a folder without a main document on its file tree and stays quiet", async () => {
    primeOpen(LATEX_ENGINE);
    mocks.projectManifestHome.mockResolvedValue("device");
    mocks.listFiles.mockResolvedValue([
      { path: "alpha/report.tex", is_dir: false },
      { path: "beta/report.tex", is_dir: false },
    ]);
    mocks.readFileContent.mockRejectedValue(new Error("main.tex: not found"));

    await useFilesStore.getState().openProject("linked-0123");
    await settle();

    expect(mocks.readFileContent).not.toHaveBeenCalledWith("linked-0123", "main.tex", expect.anything());
    expect(useFilesStore.getState()).toMatchObject({
      projectId: "linked-0123",
      openTabs: [],
      activePath: null,
    });
    expect(mocks.toastErrorUnique).not.toHaveBeenCalled();
  });

  it("still reports a library project whose main document is missing", async () => {
    primeOpen(LATEX_ENGINE);
    mocks.listFiles.mockResolvedValue([{ path: "notes.tex", is_dir: false }]);
    mocks.readFileContent.mockRejectedValue(new Error("main.tex: not found"));

    await useFilesStore.getState().openProject("library-1");
    await settle();

    expect(mocks.toastErrorUnique).toHaveBeenCalled();
  });

  it("follows where the open project keeps its settings", async () => {
    primeOpen(LATEX_ENGINE);
    mocks.projectManifestHome.mockResolvedValue("device_foreign");
    await useFilesStore.getState().openProject("linked-0123");
    expect(mocks.projectManifestHome).toHaveBeenCalledWith("linked-0123");
    expect(useFilesStore.getState().manifestHome).toBe("device_foreign");
    useFilesStore.setState({ files: { "project.json": { content: "{}", dirty: true } } });
    expect(collectOpenBuffersForCopy("linked-0123").map((file) => file.path)).toEqual([
      "project.json",
    ]);

    mocks.projectManifestHome.mockResolvedValue("folder");
    await useFilesStore.getState().refreshManifestHome();
    expect(collectOpenBuffersForCopy("linked-0123")).toEqual([]);
  });

  it("keeps project.json read-only when the settings location cannot be read", async () => {
    primeOpen(LATEX_ENGINE);
    mocks.projectManifestHome.mockRejectedValue(new Error("folder unavailable"));
    await useFilesStore.getState().openProject("linked-0123");
    expect(useFilesStore.getState().manifestHome).toBe("library");
  });

  it("follows project.json being created, deleted or imported at the folder root", async () => {
    useFilesStore.setState({ projectId: "linked-0123", manifestHome: "device" });
    mocks.createFile.mockResolvedValue({ path: "project.json", generation: 8 });
    mocks.projectManifestHome.mockResolvedValue("device_foreign");
    await useFilesStore.getState().createFile("project.json", false);
    expect(useFilesStore.getState().manifestHome).toBe("device_foreign");

    useFilesStore.setState({ files: {}, openTabs: [], activePath: null });
    mocks.deleteFile.mockResolvedValue({ generation: 9 });
    mocks.projectManifestHome.mockResolvedValue("device");
    await useFilesStore.getState().deleteEntry("project.json");
    expect(useFilesStore.getState().manifestHome).toBe("device");

    mocks.importPathsIntoProject.mockResolvedValue({ paths: ["project.json"], generation: 10 });
    mocks.projectManifestHome.mockResolvedValue("folder");
    await useFilesStore.getState().importPaths("", ["/elsewhere/project.json"]);
    expect(useFilesStore.getState().manifestHome).toBe("folder");

    mocks.projectManifestHome.mockClear();
    mocks.createFile.mockResolvedValue({ path: "notes/project.json", generation: 11 });
    await useFilesStore.getState().createFile("notes/project.json", false);
    expect(mocks.projectManifestHome).not.toHaveBeenCalled();
  });

  it("takes the settings a hand-written project.json declares and where they now live", async () => {
    useFilesStore.setState({ projectId: "linked-0123", manifestHome: "device" });
    mocks.projectManifestHome.mockResolvedValue("folder");
    await useFilesStore.getState().applyProjectStateChanged({
      projectId: "linked-0123",
      revision: Date.now() + 100,
      reason: "project-settings-file-changed",
      filesChanged: false,
      mutationGeneration: 12,
      project: { ...META, name: "Thesis", main_doc: "paper.tex" },
      engine: LATEX_ENGINE,
    } as ProjectStateChanged);
    await settle();
    expect(useFilesStore.getState()).toMatchObject({
      projectName: "Thesis",
      mainDoc: "paper.tex",
      engine: LATEX_ENGINE,
      manifestHome: "folder",
    });
  });

  it("saves project settings to the folder once and reports it once", async () => {
    useFilesStore.setState({ projectId: "linked-0123", manifestHome: "device" });
    mocks.saveProjectSettingsToFolder.mockResolvedValue(META);
    mocks.projectManifestHome.mockResolvedValue("folder");
    await useFilesStore.getState().saveSettingsToFolder();
    expect(mocks.saveProjectSettingsToFolder).toHaveBeenCalledWith("linked-0123");
    expect(useFilesStore.getState().manifestHome).toBe("folder");
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(1);
  });

  it("reports a refused save once and claims nothing", async () => {
    useFilesStore.setState({ projectId: "linked-0123", manifestHome: "device" });
    mocks.saveProjectSettingsToFolder.mockRejectedValue(new Error("exists"));
    await useFilesStore.getState().saveSettingsToFolder();
    expect(mocks.notifyError).toHaveBeenCalledTimes(1);
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
  });

  it("reports a failed save in the app's language when the backend gives no reason code", async () => {
    useFilesStore.setState({ projectId: "linked-0123", manifestHome: "device" });
    const failure = "failed to read project.json: Permission denied (os error 13)";
    mocks.saveProjectSettingsToFolder.mockRejectedValue(failure);
    await useFilesStore.getState().saveSettingsToFolder();
    expect(mocks.notifyError).toHaveBeenCalledWith(
      "save project settings to folder",
      failure,
      enErrors.project.settings_write_failed,
    );

    const refused = `@oleafly/error:${JSON.stringify({ code: "project.settings_file_exists", params: {} })}`;
    mocks.saveProjectSettingsToFolder.mockRejectedValue(refused);
    await useFilesStore.getState().saveSettingsToFolder();
    expect(mocks.notifyError).toHaveBeenLastCalledWith(
      "save project settings to folder",
      refused,
      undefined,
    );
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
  });
});

describe("editor tab bookkeeping", () => {
  const CLEAN = { content: "x\n", dirty: false };

  function openThree(extra: Record<string, unknown> = {}) {
    useFilesStore.setState({
      files: { "a.tex": CLEAN, "b.tex": CLEAN, "c.tex": CLEAN },
      openTabs: ["a.tex", "b.tex", "c.tex"],
      tabOrder: { "a.tex": 1, "b.tex": 2, "c.tex": 3 },
      assistantTabs: [],
      activePath: "b.tex",
      ...extra,
    });
  }

  it("closes several tabs at once and keeps the active tab when it stays open", () => {
    openThree();

    useFilesStore.getState().closeTabs(["a.tex", "c.tex"]);

    const state = useFilesStore.getState();
    expect(state.openTabs).toEqual(["b.tex"]);
    expect(state.tabOrder).toEqual({ "b.tex": 2 });
    expect(state.activePath).toBe("b.tex");
    expect(state.files["a.tex"]).toEqual(CLEAN);
  });

  it("falls back to the last remaining tab when the active tab closes, like closeTab", () => {
    openThree();
    useFilesStore.getState().closeTabs(["b.tex", "c.tex"]);
    expect(useFilesStore.getState().activePath).toBe("a.tex");

    openThree();
    useFilesStore.getState().closeTab("b.tex");
    expect(useFilesStore.getState()).toMatchObject({
      openTabs: ["a.tex", "c.tex"],
      activePath: "c.tex",
    });

    useFilesStore.getState().closeTabs(["a.tex", "c.tex"]);
    expect(useFilesStore.getState()).toMatchObject({ openTabs: [], activePath: null });
  });

  it("marks a tab the assistant opens, but not one the user already had open", async () => {
    openThree({ openTabs: ["a.tex"], tabOrder: { "a.tex": 1 }, activePath: "a.tex" });

    await useFilesStore.getState().openFile("b.tex", { opener: "assistant" });
    await useFilesStore.getState().openFile("a.tex", { opener: "assistant" });

    const state = useFilesStore.getState();
    expect(state.openTabs).toEqual(["a.tex", "b.tex"]);
    expect(state.assistantTabs).toEqual(["b.tex"]);
    expect(state.activePath).toBe("a.tex");
  });

  it("never marks a tab the user opens, and clears the mark when the user opens it", async () => {
    openThree({ openTabs: [], tabOrder: {}, activePath: null });

    await useFilesStore.getState().openFile("a.tex");
    await useFilesStore.getState().openFile("b.tex", { opener: "assistant" });
    await useFilesStore.getState().openFile("c.tex", { opener: "assistant" });
    expect(useFilesStore.getState().assistantTabs).toEqual(["b.tex", "c.tex"]);

    await useFilesStore.getState().openFile("b.tex");
    expect(useFilesStore.getState().assistantTabs).toEqual(["c.tex"]);

    await useFilesStore.getState().openFile("b.tex", { opener: "assistant" });
    expect(useFilesStore.getState().assistantTabs).toEqual(["c.tex"]);
  });

  it("drops the mark when its tab closes", () => {
    openThree({ assistantTabs: ["a.tex", "c.tex"] });

    useFilesStore.getState().closeTab("a.tex");
    expect(useFilesStore.getState().assistantTabs).toEqual(["c.tex"]);

    useFilesStore.getState().closeTabs(["b.tex", "c.tex"]);
    expect(useFilesStore.getState().assistantTabs).toEqual([]);
  });

  it("forgets every mark when the project closes or another project opens", async () => {
    openThree({ assistantTabs: ["a.tex", "c.tex"] });
    await useFilesStore.getState().closeProject();
    expect(useFilesStore.getState()).toMatchObject({ openTabs: [], assistantTabs: [] });

    openThree({ assistantTabs: ["a.tex"] });
    primeOpen();
    await useFilesStore.getState().openProject("opened");
    expect(useFilesStore.getState()).toMatchObject({ projectId: "opened", assistantTabs: [] });
  });

  it("follows a renamed tab and forgets a deleted one", () => {
    openThree({ assistantTabs: ["a.tex", "c.tex"] });

    useFilesStore.getState().applyExternalRename("project", "a.tex", "intro.tex");
    expect(useFilesStore.getState().assistantTabs).toEqual(["intro.tex", "c.tex"]);

    useFilesStore.getState().applyExternalDelete("project", "c.tex");
    expect(useFilesStore.getState().assistantTabs).toEqual(["intro.tex"]);
  });

  it("stamps the open order of a tab an external write adds, and keeps an open tab's stamp", () => {
    useFilesStore.setState({
      files: { "main.tex": CLEAN },
      openTabs: ["main.tex"],
      tabOrder: { "main.tex": 5 },
      assistantTabs: [],
      activePath: "main.tex",
    });

    useFilesStore.getState().applyExternalWrite("project", "main.tex", "new\n");
    useFilesStore.getState().applyExternalWrite("project", "figure.tex", "drawn\n");

    const state = useFilesStore.getState();
    expect(state.openTabs).toEqual(["main.tex", "figure.tex"]);
    expect(state.tabOrder).toEqual({ "main.tex": 5, "figure.tex": 1 });
    expect(state.assistantTabs).toEqual([]);
  });

  it("marks a tab only when an assistant write is the one that opens it", () => {
    useFilesStore.setState({
      files: { "main.tex": CLEAN },
      openTabs: ["main.tex"],
      tabOrder: { "main.tex": 5 },
      assistantTabs: [],
      activePath: "main.tex",
    });

    useFilesStore.getState().applyExternalWrite("project", "main.tex", "edited\n", { opener: "assistant" });
    useFilesStore.getState().applyExternalWrite("project", "notes.tex", "made\n", { opener: "assistant" });

    expect(useFilesStore.getState()).toMatchObject({
      openTabs: ["main.tex", "notes.tex"],
      assistantTabs: ["notes.tex"],
      activePath: "main.tex",
    });
  });
});

describe("creating and renaming projects", () => {
  afterEach(() => {
    useSettingsStore.setState({ defaultLatexEngine: "tectonic" });
  });

  it("leaves the new project's engine to the backend, which applies the default", async () => {
    primeOpen();
    useSettingsStore.setState({ defaultLatexEngine: "latexmk" });
    mocks.createProject.mockResolvedValue("opened");

    await useFilesStore.getState().createProject("Thesis");

    expect(mocks.createProject).toHaveBeenCalledWith("Thesis");
    expect(mocks.setProjectEngineCmd).not.toHaveBeenCalled();
    expect(mocks.recordProjectTexSpec).not.toHaveBeenCalled();
    expect(useFilesStore.getState().projectId).toBe("opened");
  });

  it("creates and opens Typst and Markdown projects", async () => {
    primeOpen();
    mocks.createTypstProject.mockResolvedValue("opened");
    await useFilesStore.getState().createTypstProject("Slides");
    expect(mocks.createTypstProject).toHaveBeenCalledWith("Slides");
    expect(useFilesStore.getState().projectId).toBe("opened");

    mocks.createMarkdownProject.mockResolvedValue("opened");
    await useFilesStore.getState().createMarkdownProject("Readme");
    expect(mocks.createMarkdownProject).toHaveBeenCalledWith("Readme");
    expect(useFilesStore.getState().projectId).toBe("opened");
  });

  it("renames the open project", async () => {
    mocks.renameProjectCmd.mockResolvedValue({ ...META, name: "Renamed" });

    await useFilesStore.getState().renameProject("Renamed");

    expect(mocks.renameProjectCmd).toHaveBeenCalledWith("project", "Renamed");
    expect(useFilesStore.getState().projectName).toBe("Renamed");
  });

  it("does not rename without an open project", async () => {
    useFilesStore.setState({ projectId: null });

    await useFilesStore.getState().renameProject("Renamed");
    await useFilesStore.getState().refreshManifestHome();

    expect(mocks.renameProjectCmd).not.toHaveBeenCalled();
    expect(mocks.projectManifestHome).not.toHaveBeenCalled();
  });
});

describe("copying entries", () => {
  beforeEach(() => {
    mocks.copyFile.mockImplementation(async (_projectId: string, _from: string, to: string) => ({
      path: to,
      generation: 11,
    }));
  });

  it.each([
    ["chapters/intro.tex", false, "chapters/intro copy.tex"],
    ["notes", false, "notes copy"],
    [".latexmkrc", false, ".latexmkrc copy"],
    ["release/v1.0", true, "release/v1.0 copy"],
    ["v2.1", true, "v2.1 copy"],
  ])("copies %s next to itself", async (path, isDir, destination) => {
    await useFilesStore.getState().copyEntry(path, isDir);

    expect(mocks.copyFile).toHaveBeenCalledWith("project", path, destination, 3);
    expect(mocks.listFiles).toHaveBeenCalled();
  });

  it("does not copy without an open project", async () => {
    useFilesStore.setState({ projectId: null });

    await useFilesStore.getState().copyEntry("main.tex");

    expect(mocks.copyFile).not.toHaveBeenCalled();
  });
});

describe("deleting entries", () => {
  it("refuses to delete a folder that holds unsaved files and names them", async () => {
    useFilesStore.setState({
      files: {
        "chapters/a.tex": { content: "a", dirty: true },
        "chapters/b.tex": { content: "b", dirty: true },
      },
    });

    await expect(useFilesStore.getState().deleteEntry("chapters")).rejects.toThrow(
      "Save or close the unsaved files before deleting: chapters/a.tex, chapters/b.tex",
    );

    useFilesStore.setState({ files: { "chapters/a.tex": { content: "a", dirty: true } } });
    await expect(useFilesStore.getState().deleteEntry("chapters/a.tex")).rejects.toThrow(
      "Save or close the unsaved file before deleting: chapters/a.tex",
    );
    expect(mocks.deleteFile).not.toHaveBeenCalled();
  });

  it("closes the deleted folder's tabs and reopens the main document", async () => {
    mocks.deleteFile.mockResolvedValue({ generation: 12 });
    mocks.readFileContent.mockResolvedValue("\\documentclass{article}");
    useFilesStore.setState({
      tree: [...MAIN_ONLY, { path: "chapters", is_dir: true }, { path: "chapters/a.tex", is_dir: false }],
      files: { "chapters/a.tex": { content: "a", dirty: false } },
      openTabs: ["chapters/a.tex"],
      activePath: "chapters/a.tex",
    });

    await useFilesStore.getState().deleteEntry("chapters", { permanent: true });

    expect(mocks.deleteFile).toHaveBeenCalledWith("project", "chapters", 3, true);
    const state = useFilesStore.getState();
    expect(state.files).not.toHaveProperty("chapters/a.tex");
    expect(state.openTabs).toEqual(["main.tex"]);
    expect(state.activePath).toBe("main.tex");
  });

  it("keeps the other open tab active when an inactive file is deleted", async () => {
    mocks.deleteFile.mockResolvedValue({ generation: 12 });
    useFilesStore.setState({
      files: {
        "main.tex": { content: "m", dirty: false },
        "old.tex": { content: "o", dirty: false },
      },
      openTabs: ["main.tex", "old.tex"],
      activePath: "main.tex",
    });

    await useFilesStore.getState().deleteEntry("old.tex");

    expect(useFilesStore.getState()).toMatchObject({ openTabs: ["main.tex"], activePath: "main.tex" });
  });

  it("keeps the file open when the delete is refused", async () => {
    mocks.deleteFile.mockRejectedValue(new Error("permission denied"));
    useFilesStore.setState({
      files: { "old.tex": { content: "o", dirty: false } },
      openTabs: ["old.tex"],
      activePath: "old.tex",
    });

    await expect(useFilesStore.getState().deleteEntry("old.tex")).rejects.toThrow("permission denied");

    expect(useFilesStore.getState().openTabs).toEqual(["old.tex"]);
  });
});

describe("switching the compile engine", () => {
  beforeEach(() => {
    useFilesStore.setState({ engine: LATEX_ENGINE, engineLoaded: true, engineError: null });
  });

  it("records the TeX pin for latexmk and loads the new engine", async () => {
    mocks.setProjectEngineCmd.mockResolvedValue({ ...META, main_doc: "thesis.tex" });
    mocks.recordProjectTexSpec.mockResolvedValue(null);
    mocks.getProjectEngine.mockResolvedValue(LATEXMK_ENGINE);

    await useFilesStore.getState().setEngine("latexmk", "pdflatex");

    expect(mocks.setProjectEngineCmd).toHaveBeenCalledWith("project", "latexmk", "pdflatex");
    expect(mocks.recordProjectTexSpec).toHaveBeenCalledWith("project");
    expect(mocks.resetCompile).toHaveBeenCalled();
    expect(useFilesStore.getState()).toMatchObject({
      mainDoc: "thesis.tex",
      engine: LATEXMK_ENGINE,
      engineLoaded: true,
      engineError: null,
    });
  });

  it("switches back to the bundled engine without a TeX pin", async () => {
    mocks.setProjectEngineCmd.mockResolvedValue(META);
    mocks.getProjectEngine.mockResolvedValue(LATEX_ENGINE);

    await useFilesStore.getState().setEngine("tectonic");

    expect(mocks.recordProjectTexSpec).not.toHaveBeenCalled();
    expect(useFilesStore.getState().engine).toEqual(LATEX_ENGINE);
  });

  it("marks the engine unavailable when the switched engine cannot be loaded", async () => {
    vi.useFakeTimers();
    mocks.setProjectEngineCmd.mockResolvedValue(META);
    mocks.recordProjectTexSpec.mockResolvedValue(null);
    mocks.getProjectEngine.mockRejectedValue(new Error("engine gone"));

    const switching = useFilesStore.getState().setEngine("latexmk");
    const outcome = expect(switching).rejects.toThrow("engine gone");
    await vi.runAllTimersAsync();
    await outcome;
    vi.useRealTimers();

    expect(useFilesStore.getState()).toMatchObject({ engineLoaded: false, engineError: "loadFailed" });
    expect(mocks.logError).toHaveBeenCalledWith("set compile engine", expect.any(Error));
  });

  it("marks the engine unavailable when a pinned Typst version cannot be loaded", async () => {
    vi.useFakeTimers();
    mocks.setProjectTypstVersion.mockResolvedValue({ main_doc: "main.typ" });
    mocks.getProjectEngine.mockRejectedValue(new Error("engine gone"));

    const pinning = useFilesStore.getState().setTypstVersion("0.14.2");
    const outcome = expect(pinning).rejects.toThrow("engine gone");
    await vi.runAllTimersAsync();
    await outcome;
    vi.useRealTimers();

    expect(useFilesStore.getState()).toMatchObject({ engineLoaded: false, engineError: "loadFailed" });
    expect(mocks.logError).toHaveBeenCalledWith("set Typst version", expect.any(Error));
  });

  it("does nothing without an open project", async () => {
    useFilesStore.setState({ projectId: null });

    await useFilesStore.getState().setEngine("latexmk");
    await useFilesStore.getState().setTypstVersion("0.14.2");
    await useFilesStore.getState().setMainDoc("other.tex");
    await useFilesStore.getState().setShellEscape(true);

    expect(mocks.setProjectEngineCmd).not.toHaveBeenCalled();
    expect(mocks.setProjectTypstVersion).not.toHaveBeenCalled();
    expect(mocks.setMainDocCmd).not.toHaveBeenCalled();
    expect(mocks.setProjectShellEscapeCmd).not.toHaveBeenCalled();
  });

  it("applies the external-command setting to the loaded engine", async () => {
    mocks.setProjectShellEscapeCmd.mockResolvedValue({ ...META, allow_shell_escape: true });

    await useFilesStore.getState().setShellEscape(true);

    expect(mocks.resetCompile).toHaveBeenCalled();
    expect(useFilesStore.getState().engine).toMatchObject({ allow_shell_escape: true });
  });
});

describe("discarding Git changes", () => {
  it("discards a file at the current generation and applies the new project state", async () => {
    mocks.gitDiscard.mockResolvedValue({
      projectId: "project",
      revision: Number.MAX_SAFE_INTEGER - 1,
      reason: "git",
      filesChanged: true,
      mutationGeneration: 13,
      project: { ...META, id: "project", name: "Discarded" },
      engine: LATEX_ENGINE,
    } as ProjectStateChanged);

    await useFilesStore.getState().discardFromGit("project", "main.tex");

    expect(mocks.gitDiscard).toHaveBeenCalledWith("project", "main.tex", 3);
    expect(useFilesStore.getState().projectName).toBe("Discarded");
  });

  it("refuses to discard changes in a project that is no longer open", async () => {
    await expect(useFilesStore.getState().discardFromGit("other", "main.tex")).rejects.toThrow(
      "The open project changed before discarding Git changes.",
    );
    expect(mocks.gitDiscard).not.toHaveBeenCalled();
  });
});

describe("detecting changes made on disk", () => {
  async function openDirty(diskText: string) {
    mocks.readFileContent.mockResolvedValue(diskText);
    await useFilesStore.getState().openFile("main.tex");
    useFilesStore.getState().setContent("main.tex", `${diskText} edited`);
  }

  it("flags an unsaved file whose disk copy changed underneath it", async () => {
    await openDirty("original");
    mocks.readFileContent.mockResolvedValue("changed elsewhere");

    await expect(detectDiskChange("project", "main.tex")).resolves.toBe(true);

    expect(useFilesStore.getState().changedOnDisk).toEqual(["main.tex"]);
    await expect(detectDiskChange("project", "main.tex")).resolves.toBe(true);
    expect(useFilesStore.getState().changedOnDisk).toEqual(["main.tex"]);
  });

  it("does not flag a file whose disk copy is unchanged or unreadable", async () => {
    await openDirty("original");

    await expect(detectDiskChange("project", "main.tex")).resolves.toBe(false);
    mocks.readFileContent.mockRejectedValue(new Error("locked"));
    await expect(detectDiskChange("project", "main.tex")).resolves.toBe(false);
    expect(useFilesStore.getState().changedOnDisk).toEqual([]);
  });

  it("ignores files it never read and files without unsaved edits", async () => {
    await expect(detectDiskChange("project", "never-opened.tex")).resolves.toBe(false);

    mocks.readFileContent.mockResolvedValue("original");
    await useFilesStore.getState().openFile("main.tex");
    mocks.readFileContent.mockResolvedValue("changed elsewhere");
    await expect(detectDiskChange("project", "main.tex")).resolves.toBe(false);
  });
});

describe("renaming entries", () => {
  it("moves the open files of a renamed folder with it", async () => {
    mocks.renameFile.mockResolvedValue("parts");
    useFilesStore.setState({
      files: {
        "chapters/a.tex": { content: "a", dirty: false },
        "chapters/b.tex": { content: "b", dirty: false },
        "main.tex": { content: "m", dirty: false },
      },
      openTabs: ["main.tex", "chapters/a.tex", "chapters/b.tex"],
      tabOrder: { "main.tex": 1, "chapters/a.tex": 2, "chapters/b.tex": 3 },
      activePath: "chapters/a.tex",
    });

    await expect(useFilesStore.getState().renameEntry("chapters", "parts")).resolves.toBe("parts");

    const state = useFilesStore.getState();
    expect(Object.keys(state.files).sort()).toEqual(["main.tex", "parts/a.tex", "parts/b.tex"]);
    expect(state.openTabs).toEqual(["main.tex", "parts/a.tex", "parts/b.tex"]);
    expect(state.tabOrder).toEqual({ "main.tex": 1, "parts/a.tex": 2, "parts/b.tex": 3 });
    expect(state.activePath).toBe("parts/a.tex");
    expect(state.mainDoc).toBe("main.tex");
  });

  it("drops the replaced file's buffer when a rename overwrites it", async () => {
    mocks.renameFile.mockResolvedValue("final.tex");
    useFilesStore.setState({
      files: {
        "draft.tex": { content: "new text", dirty: false },
        "final.tex": { content: "old text", dirty: false },
      },
      openTabs: ["final.tex", "draft.tex"],
      tabOrder: { "final.tex": 1, "draft.tex": 2 },
      activePath: "draft.tex",
    });

    await useFilesStore.getState().renameEntry("draft.tex", "final.tex", "replace");

    expect(mocks.renameFile).toHaveBeenCalledWith("project", "draft.tex", "final.tex", "replace", 3);
    const state = useFilesStore.getState();
    expect(state.files).toEqual({ "final.tex": { content: "new text", dirty: false } });
    expect(state.openTabs).toEqual(["final.tex"]);
    expect(state.tabOrder).toEqual({ "final.tex": 2 });
    expect(state.activePath).toBe("final.tex");
  });

  it("tells rename listeners about the move with the trees on both sides", async () => {
    const before = [
      { path: "main.tex", is_dir: false },
      { path: "figures", is_dir: true },
      { path: "figures/plot.png", is_dir: false },
    ];
    const after = [
      { path: "main.tex", is_dir: false },
      { path: "images", is_dir: true },
      { path: "images/plot.png", is_dir: false },
    ];
    mocks.renameFile.mockResolvedValue("images");
    mocks.listFiles.mockResolvedValue(after);
    useFilesStore.setState({ tree: before });
    const events: EntryRenamedEvent[] = [];
    const stop = onEntryRenamed((event) => events.push(event));

    await useFilesStore.getState().renameEntry("figures", "images");
    stop();
    await useFilesStore.getState().renameEntry("figures", "images");

    expect(events).toEqual([
      {
        projectId: "project",
        from: "figures",
        to: "images",
        previousTree: before,
        tree: after,
        previousMainDoc: "main.tex",
        mainDoc: "main.tex",
      },
    ]);
  });

  it("stays quiet when the rename fails or changes nothing", async () => {
    const events: EntryRenamedEvent[] = [];
    const stop = onEntryRenamed((event) => events.push(event));
    mocks.renameFile.mockRejectedValueOnce(new Error("denied"));
    await expect(useFilesStore.getState().renameEntry("main.tex", "paper.tex")).rejects.toThrow("denied");
    mocks.renameFile.mockResolvedValueOnce("main.tex");
    await useFilesStore.getState().renameEntry("main.tex", "main.tex");
    stop();

    expect(events).toEqual([]);
  });

  it("returns the requested name without an open project", async () => {
    useFilesStore.setState({ projectId: null });

    await expect(useFilesStore.getState().renameEntry("a.tex", "b.tex")).resolves.toBe("b.tex");
    expect(mocks.renameFile).not.toHaveBeenCalled();
  });
});

describe("saving every open file", () => {
  it("saves pending visual edits and every dirty buffer, and leaves clean buffers alone", async () => {
    useFilesStore.setState({
      files: {
        "main.tex": { content: "main changes", dirty: true },
        "chapter.tex": { content: "chapter changes", dirty: true },
        "notes.md": { content: "notes", dirty: false },
        "clean.tex": { content: "clean", dirty: false },
      },
    });
    mocks.flushWysiwygPendingEdits.mockImplementation(() => {
      useFilesStore.getState().setContent("notes.md", "notes from the visual editor");
    });

    await useFilesStore.getState().saveAllDirty();

    const written = mocks.writeFileContent.mock.calls.map(([, path, content]) => [path, content]);
    expect(written).toHaveLength(3);
    expect(written).toEqual(
      expect.arrayContaining([
        ["main.tex", "main changes"],
        ["chapter.tex", "chapter changes"],
        ["notes.md", "notes from the visual editor"],
      ]),
    );
    expect(mocks.flushWysiwygPendingEdits.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.writeFileContent.mock.invocationCallOrder[0],
    );
    expect(Object.values(useFilesStore.getState().files).some((file) => file.dirty)).toBe(false);
  });

  it("does not finish before a write that was already on its way lands", async () => {
    let land: (value: { path: string; generation: number }) => void = () => {};
    mocks.writeFileContent.mockImplementationOnce(
      () =>
        new Promise<{ path: string; generation: number }>((resolve) => {
          land = resolve;
        }),
    );
    useFilesStore.setState({ files: { "main.tex": { content: "first", dirty: true } } });
    const autosave = useFilesStore.getState().saveFile("main.tex");
    useFilesStore.getState().setContent("main.tex", "second");
    let finished = false;
    const saving = useFilesStore
      .getState()
      .saveAllDirty()
      .then(() => {
        finished = true;
      });
    await vi.waitFor(() => expect(mocks.writeFileContent).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(finished).toBe(false);

    land({ path: "main.tex", generation: 9 });
    await saving;
    await autosave;

    expect(mocks.writeFileContent.mock.calls[1].slice(0, 4)).toEqual(["project", "main.tex", "second", 9]);
    expect(useFilesStore.getState().files["main.tex"].dirty).toBe(false);
  });

  it("does nothing without an open project", async () => {
    useFilesStore.setState({ projectId: null, files: { "main.tex": { content: "x", dirty: true } } });

    await useFilesStore.getState().saveAllDirty();

    expect(mocks.flushWysiwygPendingEdits).not.toHaveBeenCalled();
    expect(mocks.writeFileContent).not.toHaveBeenCalled();
  });

  it("names every file it could not save and keeps those files dirty", async () => {
    useFilesStore.setState({
      files: {
        "main.tex": { content: "main changes", dirty: true },
        "chapter.tex": { content: "chapter changes", dirty: true },
      },
    });
    mocks.writeFileContent.mockImplementation(async (_projectId: string, path: string) => {
      if (path === "chapter.tex") throw new Error("disk full");
      return { path, generation: 9 };
    });

    await expect(useFilesStore.getState().saveAllDirty()).rejects.toMatchObject({
      name: "SaveFlushError",
      failures: [{ path: "chapter.tex", reason: "disk full" }],
    });
    expect(useFilesStore.getState().files["chapter.tex"].dirty).toBe(true);
    expect(useFilesStore.getState().files["main.tex"].dirty).toBe(false);
  });

  it("saves pending visual edits before an external change runs", async () => {
    useFilesStore.setState({ files: { "notes.md": { content: "notes", dirty: false } } });
    mocks.flushWysiwygPendingEdits.mockImplementation(() => {
      useFilesStore.getState().setContent("notes.md", "notes from the visual editor");
    });

    await expect(useFilesStore.getState().prepareExternalMutation("project")).resolves.toEqual(
      expect.any(Number),
    );

    expect(mocks.writeFileContent).toHaveBeenCalledExactlyOnceWith(
      "project",
      "notes.md",
      "notes from the visual editor",
      expect.any(Number),
    );
    expect(useFilesStore.getState().files["notes.md"].dirty).toBe(false);
  });
});

describe("external project mutations", () => {
  it("refuses to prepare or run a mutation for a project that is not open", async () => {
    await expect(useFilesStore.getState().prepareExternalMutation("other")).rejects.toThrow(
      "Project changed before the external mutation could run.",
    );
    await expect(
      useFilesStore.getState().runExternalProjectMutation("other", async () => ({
        projectState: { projectId: "other" } as ProjectStateChanged,
      })),
    ).rejects.toThrow("The open project changed.");
    await expect(useFilesStore.getState().pullFromGit("other")).rejects.toThrow(
      "The open project changed before the Git pull started.",
    );
  });

  it("remembers a generation only for the open project", async () => {
    useFilesStore.getState().recordMutationGeneration("other", 50);
    useFilesStore.getState().recordMutationGeneration("project", 20);
    mocks.projectMutationGeneration.mockResolvedValue(20);
    useFilesStore.setState({ files: { "main.tex": { content: "x", dirty: true } } });

    await useFilesStore.getState().saveFile("main.tex");

    expect(mocks.writeFileContent).toHaveBeenCalledWith("project", "main.tex", "x", 20);
  });
});

describe("setting the main document", () => {
  it("marks the engine unavailable when it cannot be loaded for the new main document", async () => {
    vi.useFakeTimers();
    mocks.setMainDocCmd.mockResolvedValue({ ...META, main_doc: "thesis.tex" });
    mocks.getProjectEngine.mockRejectedValue(new Error("engine gone"));

    const setting = useFilesStore.getState().setMainDoc("thesis.tex");
    const outcome = expect(setting).rejects.toThrow("engine gone");
    await vi.runAllTimersAsync();
    await outcome;
    vi.useRealTimers();

    expect(useFilesStore.getState()).toMatchObject({
      mainDoc: "thesis.tex",
      engineLoaded: false,
      engineError: "loadFailed",
    });
    expect(mocks.logError).toHaveBeenCalledWith("set main document", expect.any(Error));
  });
});
