import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  logError: vi.fn(),
  releaseBootSplash: vi.fn(),
  toastInfo: vi.fn(),
  openProject: vi.fn(),
  openFile: vi.fn(),
  openProjectLocation: vi.fn(),
  caret: { line: null as number | null },
  restore: null as unknown,
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@/lib/log", () => ({ logError: mocks.logError }));
vi.mock("@/lib/toast", () => ({ toast: { info: mocks.toastInfo } }));
vi.mock("@/lib/open-location", () => ({ openProjectLocation: mocks.openProjectLocation }));
vi.mock("@/lib/boot-telemetry", () => ({ holdBootSplash: vi.fn(), releaseBootSplash: mocks.releaseBootSplash }));
vi.mock("@/components/editor/cm/controller", () => ({
  getEditorView: () =>
    mocks.caret.line === null
      ? null
      : {
          state: {
            selection: { main: { head: 0 } },
            doc: { lineAt: () => ({ number: mocks.caret.line }) },
          },
        },
}));
vi.mock("@/store/files", async () => {
  const { create } = await import("zustand");
  return {
    useFilesStore: create(() => ({
      projectId: null as string | null,
      activePath: null as string | null,
      openTabs: [] as string[],
      openProject: mocks.openProject,
      openFile: mocks.openFile,
    })),
  };
});

import { i18n } from "@/i18n";
import { useFilesStore } from "@/store/files";
import { startStuckWindowRestore } from "./stuck-window-restore";

type Reason = "unresponsive" | "unresponsive_again" | "crashed" | "crashed_again" | "reloaded" | "reloaded_again";
type Location = { projectId: string; path: string | null; openTabs: string[]; line: number | null } | null;

function notes(): Location[] {
  return mocks.invoke.mock.calls
    .filter(([command]) => command === "web_process_note_location")
    .map(([, args]) => (args as { location: Location }).location);
}

function answer(reason: Reason, location: Partial<NonNullable<Location>> & { projectId: string } | null) {
  mocks.restore = { reason, location: location ? { path: null, openTabs: [], ...location } : null };
}

async function restoreOnce(): Promise<void> {
  (await startStuckWindowRestore())();
}

const reloaded = () => i18n.t(($) => $.shell.stuckWindow.reloaded);
const reloadedAgain = () => i18n.t(($) => $.shell.stuckWindow.reloadedAgain);
const crashedAgain = () => i18n.t(($) => $.shell.stuckWindow.crashedAgain);

beforeEach(() => {
  mocks.restore = null;
  mocks.invoke
    .mockReset()
    .mockImplementation(async (command: string) => (command === "web_process_take_restore" ? mocks.restore : undefined));
  mocks.logError.mockReset().mockResolvedValue(undefined);
  for (const mock of [mocks.releaseBootSplash, mocks.toastInfo, mocks.openProjectLocation]) mock.mockReset();
  mocks.openProject.mockReset().mockImplementation(async (id: string) => {
    useFilesStore.setState({ projectId: id, activePath: "main.tex", openTabs: ["main.tex"] });
  });
  mocks.openFile.mockReset().mockImplementation(async (path: string) => {
    const { openTabs } = useFilesStore.getState();
    useFilesStore.setState({ activePath: path, openTabs: openTabs.includes(path) ? openTabs : [...openTabs, path] });
  });
  mocks.caret.line = null;
  useFilesStore.setState({ projectId: null, activePath: null, openTabs: [] });
});

describe("telling Rust where the window is", () => {
  let stop: (() => void) | null = null;

  afterEach(() => {
    stop?.();
    stop = null;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("notes each change of project, file or tabs once", async () => {
    stop = await startStuckWindowRestore();

    useFilesStore.setState({ projectId: "p2", activePath: "main.tex", openTabs: ["main.tex"] });
    useFilesStore.setState({ projectId: "p2", activePath: "main.tex", openTabs: ["main.tex"] });
    useFilesStore.setState({ activePath: "refs.bib", openTabs: ["main.tex", "refs.bib"] });
    useFilesStore.setState({ openTabs: ["refs.bib", "main.tex"] });
    useFilesStore.setState({ projectId: null, activePath: null, openTabs: [] });

    expect(notes()).toEqual([
      null,
      { projectId: "p2", path: "main.tex", openTabs: ["main.tex"], line: null },
      { projectId: "p2", path: "refs.bib", openTabs: ["main.tex", "refs.bib"], line: null },
      { projectId: "p2", path: "refs.bib", openTabs: ["refs.bib", "main.tex"], line: null },
      null,
    ]);
  });

  it("checks the caret line every few seconds and notes it only when it moved", async () => {
    vi.useFakeTimers();
    useFilesStore.setState({ projectId: "p1", activePath: "main.typ", openTabs: ["main.typ"] });
    mocks.caret.line = 3;
    stop = await startStuckWindowRestore();
    vi.advanceTimersByTime(5_000);
    mocks.caret.line = 40;
    vi.advanceTimersByTime(4_999);
    expect(notes().map((location) => location?.line)).toEqual([3]);
    vi.advanceTimersByTime(1);
    expect(notes().map((location) => location?.line)).toEqual([3, 40]);

    stop();
    stop = null;
    mocks.caret.line = 41;
    vi.advanceTimersByTime(10_000);
    expect(notes()).toHaveLength(2);
  });

  it("notes nothing more once the test fixture has asked for a fresh reload", async () => {
    vi.useFakeTimers();
    useFilesStore.setState({ projectId: "p1", activePath: "main.typ", openTabs: ["main.typ"] });
    mocks.caret.line = 3;
    stop = await startStuckWindowRestore();
    vi.stubGlobal("__E2E_RELOAD_PENDING__", true);
    mocks.caret.line = 40;
    vi.advanceTimersByTime(5_000);
    useFilesStore.setState({ activePath: "refs.bib" });
    expect(notes().map((location) => location?.line)).toEqual([3]);
  });

  it("keeps noting when Rust cannot be told", async () => {
    mocks.invoke.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("no state"));
    stop = await startStuckWindowRestore();
    await vi.waitFor(() =>
      expect(mocks.logError).toHaveBeenCalledWith("remember where the window is", expect.any(Error)),
    );
    useFilesStore.setState({ projectId: "p3", activePath: null, openTabs: [] });
    expect(notes().at(-1)).toEqual({ projectId: "p3", path: null, openTabs: [], line: null });
  });
});

describe("reopening the work after the window was reloaded", () => {
  it("reopens the project and file that were open when the watchdog reloaded the window", async () => {
    answer("unresponsive", { projectId: "p1", path: "refs.bib", openTabs: ["main.tex", "notes.md", "refs.bib"] });

    await restoreOnce();

    expect(mocks.toastInfo).toHaveBeenCalledExactlyOnceWith(reloaded(), undefined, true);
    expect(reloaded()).toContain("stopped responding for 30 seconds");
    expect(mocks.openProject).toHaveBeenCalledWith("p1");
    expect(mocks.openFile.mock.calls.map(([path]) => path)).toEqual(["notes.md", "refs.bib"]);
    expect(useFilesStore.getState()).toMatchObject({ activePath: "refs.bib", openTabs: ["main.tex", "notes.md", "refs.bib"] });
    expect(mocks.releaseBootSplash).toHaveBeenCalledWith("reload");
    expect(notes()[0]).toMatchObject({ projectId: "p1", path: "refs.bib" });
  });

  it("quietly reopens the project, tabs and caret line after a crash or a plain reload", async () => {
    for (const reason of ["crashed", "reloaded"] as const) {
      mocks.openProjectLocation.mockReset();
      answer(reason, { projectId: "p1", path: "chapters/intro.typ", openTabs: ["main.typ", "chapters/intro.typ"], line: 42 });

      await restoreOnce();

      expect(mocks.openProjectLocation).toHaveBeenCalledExactlyOnceWith({ path: "chapters/intro.typ", line: 42 });
    }
    expect(mocks.toastInfo).not.toHaveBeenCalled();
  });

  it("opens the library after a crash loop and offers to open the project from the notice", async () => {
    answer("crashed_again", { projectId: "p1", path: "main.tex" });

    await restoreOnce();

    expect(mocks.openProject).not.toHaveBeenCalled();
    const [message, action, sticky] = mocks.toastInfo.mock.calls[0];
    expect([message, sticky]).toEqual([crashedAgain(), true]);
    expect(crashedAgain()).toContain("twice in a row");
    expect(action.label).toBe(i18n.t(($) => $.library.projects.openProject));
    action.onClick();
    await vi.waitFor(() => expect(mocks.openProject).toHaveBeenCalledWith("p1"));

    mocks.openProject.mockRejectedValueOnce(new Error("project not found"));
    action.onClick();
    await vi.waitFor(() =>
      expect(mocks.logError).toHaveBeenCalledWith("reopen the project after the window crashed", expect.any(Error)),
    );
  });

  it("stays on the library after a hang or reload loop", async () => {
    answer("unresponsive_again", null);
    await restoreOnce();
    expect(mocks.toastInfo).toHaveBeenCalledWith(reloadedAgain(), undefined, true);
    answer("reloaded_again", { projectId: "p1" });
    await restoreOnce();
    expect(mocks.toastInfo).toHaveBeenCalledOnce();
    expect(mocks.openProject).not.toHaveBeenCalled();
    expect(mocks.releaseBootSplash).not.toHaveBeenCalled();
  });

  it("keeps reopening the other tabs when one is gone, and stops when another project takes over", async () => {
    answer("crashed", { projectId: "p1", path: "main.tex", openTabs: ["deleted.tex", "notes.md"] });
    mocks.openFile.mockRejectedValueOnce(new Error("file not found"));
    await restoreOnce();
    expect(mocks.logError).toHaveBeenCalledWith("reopen a tab after the window was reloaded", expect.any(Error));
    expect(mocks.openFile).toHaveBeenCalledWith("notes.md");

    mocks.openFile.mockReset().mockImplementationOnce(async () => {
      useFilesStore.setState({ projectId: "other", activePath: null, openTabs: [] });
    });
    answer("crashed", { projectId: "p1", path: "b.tex", openTabs: ["a.tex", "b.tex"] });
    await restoreOnce();
    expect(mocks.openFile.mock.calls.map(([path]) => path)).toEqual(["a.tex"]);
  });

  it("lets the splash go and still notes the window when the project cannot be reopened", async () => {
    answer("crashed", { projectId: "gone" });
    mocks.openProject.mockRejectedValueOnce(new Error("project not found"));
    await restoreOnce();
    expect(mocks.logError).toHaveBeenCalledWith("reopen the project after the window was reloaded", expect.any(Error));
    expect(mocks.releaseBootSplash).toHaveBeenCalledWith("reload");
    expect(notes()).toEqual([null]);
  });
});
