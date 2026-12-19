// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const recompile = vi.hoisted(() => vi.fn(async () => undefined));
const reattach = vi.hoisted(() => vi.fn(async () => undefined));
const windows = vi.hoisted(() => ({
  openPreviewWindow: vi.fn(async () => undefined),
  showInPreviewWindow: vi.fn(async () => undefined),
  logError: vi.fn(async () => undefined),
}));
const WINDOW_STATE = vi.hoisted(() => ({ status: "success" }));
vi.mock("@/lib/preview-window", () => ({
  reattachPreviewWindow: reattach,
  openPreviewWindow: windows.openPreviewWindow,
}));
vi.mock("@/lib/preview-state", () => ({ mainPreviewWindowState: () => WINDOW_STATE }));
vi.mock("@/lib/reveal-preview", () => ({ showInPreviewWindow: windows.showInPreviewWindow }));
vi.mock("@/lib/log", () => ({ logError: windows.logError }));

vi.mock("@/store/files", async () => {
  const { create } = await import("zustand");
  return {
    useFilesStore: create(() => ({ projectId: "p1" as string | null, projectName: "Thesis" as string | null })),
  };
});
vi.mock("@/store/compile", async () => {
  const { create } = await import("zustand");
  return { useCompileStore: create(() => ({ recompile, pdfBytes: null as Uint8Array | null })) };
});

import { useSettingsStore } from "@/store/settings";
import { usePreviewDetachedStore } from "@/store/preview-detached";
import { useZenStore } from "@/store/zen";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import {
  canDetachPreview,
  detachPreview,
  dockPreview,
  recompileWithPreview,
  revealPreviewForCompile,
  showCompileLog,
  showCompileOptions,
  showPreviewInWindow,
  subscribeCompileLogRequests,
  subscribeCompileOptionsRequests,
  takeCompileLogRequest,
  togglePane,
  togglePreviewPane,
} from "./compile-preview";

function startZen() {
  useZenStore.getState().begin({
    projectId: "p1",
    snapshot: {
      showTree: true,
      railTab: "files",
      assistantOpen: false,
      workspaceHidden: false,
      viewMode: "editor",
      terminalOpen: false,
    },
    pdfVisibleAtStart: false,
    fullscreen: "none",
  });
}

beforeEach(() => {
  recompile.mockClear();
  reattach.mockClear();
  windows.openPreviewWindow.mockClear();
  windows.showInPreviewWindow.mockClear();
  windows.logError.mockClear();
  takeCompileLogRequest();
  useFilesStore.setState({ projectId: "p1", projectName: "Thesis" });
  useCompileStore.setState({ pdfBytes: null });
  useZenStore.getState().end();
  usePreviewDetachedStore.setState({ projectId: null });
  useSettingsStore.setState({ viewMode: "editor", workspaceHidden: false, zenShowPdfOnCompile: true });
});

describe("showing the preview in the window", () => {
  it("opens the preview beside an editor-only view", () => {
    showPreviewInWindow();
    expect(useSettingsStore.getState().viewMode).toBe("split");
    expect(reattach).not.toHaveBeenCalled();
  });

  it("shows a hidden workspace and keeps the PDF alone when that is the view", () => {
    useSettingsStore.setState({ viewMode: "pdf", workspaceHidden: true });
    showPreviewInWindow();
    expect(useSettingsStore.getState()).toMatchObject({ viewMode: "pdf", workspaceHidden: false });
  });

  it("brings a detached preview back into the window", async () => {
    usePreviewDetachedStore.setState({ projectId: "p1" });
    showPreviewInWindow();
    expect(useSettingsStore.getState().viewMode).toBe("split");
    await vi.waitFor(() => expect(reattach).toHaveBeenCalledOnce());
  });

  it("shows the preview even in Zen mode when it is set not to show on compile", () => {
    startZen();
    useSettingsStore.setState({ zenShowPdfOnCompile: false });
    showPreviewInWindow();
    expect(useSettingsStore.getState().viewMode).toBe("split");
  });
});

describe("toggling the PDF preview", () => {
  it("shows the PDF beside the editor and hides it again", () => {
    expect(togglePreviewPane()).toBe(true);
    expect(useSettingsStore.getState().viewMode).toBe("split");
    expect(togglePreviewPane()).toBe(true);
    expect(useSettingsStore.getState().viewMode).toBe("editor");
  });

  it("keeps the PDF when it is the only pane, and opens it alone over a hidden workspace", () => {
    useSettingsStore.setState({ viewMode: "pdf", assistantOpen: false });
    togglePreviewPane();
    expect(useSettingsStore.getState().viewMode).toBe("pdf");
    useSettingsStore.setState({ viewMode: "split", workspaceHidden: true });
    togglePreviewPane();
    expect(useSettingsStore.getState()).toMatchObject({ viewMode: "pdf", workspaceHidden: false });
  });

  it("opens and closes the editor beside the PDF, and leaves the assistant alone when it closes the last document", () => {
    useSettingsStore.setState({ viewMode: "pdf", workspaceHidden: false, assistantOpen: true });
    togglePane("editor");
    expect(useSettingsStore.getState().viewMode).toBe("split");
    togglePane("editor");
    expect(useSettingsStore.getState().viewMode).toBe("pdf");
    togglePane("pdf");
    expect(useSettingsStore.getState()).toMatchObject({ assistantOpen: true, workspaceHidden: true });
    togglePane("assistant");
    expect(useSettingsStore.getState()).toMatchObject({ assistantOpen: false, workspaceHidden: false });
  });

  it("does nothing without a project or while the PDF is in its own window", () => {
    usePreviewDetachedStore.setState({ projectId: "p1" });
    expect(togglePreviewPane()).toBe(false);
    expect(useSettingsStore.getState().viewMode).toBe("editor");
    usePreviewDetachedStore.setState({ projectId: null });
    useFilesStore.setState({ projectId: null });
    expect(togglePreviewPane()).toBe(false);
    useFilesStore.setState({ projectId: "p1" });
  });
});

describe("revealing the preview for a compile", () => {
  it("opens the preview beside an editor-only view", () => {
    revealPreviewForCompile();
    expect(useSettingsStore.getState().viewMode).toBe("split");
  });

  it("leaves a detached preview alone", () => {
    usePreviewDetachedStore.setState({ projectId: "p1" });
    revealPreviewForCompile();
    expect(useSettingsStore.getState().viewMode).toBe("editor");
  });

  it("opens the preview in Zen mode when it is set to show on compile", () => {
    startZen();
    revealPreviewForCompile();
    expect(useSettingsStore.getState().viewMode).toBe("split");
  });

  it("keeps the editor alone in Zen mode when it is set not to show on compile", () => {
    startZen();
    useSettingsStore.setState({ zenShowPdfOnCompile: false });
    revealPreviewForCompile();
    expect(useSettingsStore.getState().viewMode).toBe("editor");
    void recompileWithPreview();
    expect(useSettingsStore.getState().viewMode).toBe("editor");
    expect(recompile).toHaveBeenCalledOnce();
  });

  it("still reveals the preview outside Zen mode when that setting is off", () => {
    useSettingsStore.setState({ zenShowPdfOnCompile: false });
    revealPreviewForCompile();
    expect(useSettingsStore.getState().viewMode).toBe("split");
  });
});

describe("moving the preview into its own window", () => {
  it("allows it only once a PDF exists and the preview is still in the window", () => {
    expect(canDetachPreview("p1")).toBe(false);
    useCompileStore.setState({ pdfBytes: new Uint8Array([37, 80, 68, 70]) });
    expect(canDetachPreview("p1")).toBe(true);
    expect(canDetachPreview(null)).toBe(false);
    usePreviewDetachedStore.setState({ projectId: "p1" });
    expect(canDetachPreview("p1")).toBe(false);
  });

  it("opens the preview window for the project with the current compile state", async () => {
    await detachPreview();
    expect(windows.openPreviewWindow).toHaveBeenCalledWith("p1", "Thesis", WINDOW_STATE);
  });

  it("opens the preview window with an empty title for a project without a name", async () => {
    useFilesStore.setState({ projectName: undefined });
    await detachPreview();
    expect(windows.openPreviewWindow).toHaveBeenCalledWith("p1", "", WINDOW_STATE);
  });

  it("does nothing without a project", async () => {
    useFilesStore.setState({ projectId: null });
    await detachPreview();
    expect(windows.openPreviewWindow).not.toHaveBeenCalled();
  });

  it("logs a preview window that would not open", async () => {
    const failure = new Error("window refused");
    windows.openPreviewWindow.mockRejectedValueOnce(failure);
    await detachPreview();
    expect(windows.logError).toHaveBeenCalledWith("open preview window", failure);
  });

  it("logs a preview window that would not come back", async () => {
    const failure = new Error("window gone");
    reattach.mockRejectedValueOnce(failure);
    usePreviewDetachedStore.setState({ projectId: "p1" });
    dockPreview();
    await vi.waitFor(() =>
      expect(windows.logError).toHaveBeenCalledWith("bring the PDF preview back into the window", failure),
    );
  });
});

describe("asking for the compile log", () => {
  it("shows the preview beside the editor and hands the request to the log once", () => {
    const listener = vi.fn();
    const stop = subscribeCompileLogRequests(listener);
    showCompileLog();
    stop();
    expect(listener).toHaveBeenCalledOnce();
    expect(useSettingsStore.getState().viewMode).toBe("split");
    expect(takeCompileLogRequest()).toBe(true);
    expect(takeCompileLogRequest()).toBe(false);
  });

  it("shows the log tab in the preview window when the preview is detached", async () => {
    const listener = vi.fn();
    const stop = subscribeCompileLogRequests(listener);
    usePreviewDetachedStore.setState({ projectId: "p1" });
    showCompileLog();
    stop();
    await vi.waitFor(() => expect(windows.showInPreviewWindow).toHaveBeenCalledWith("p1", "logs", true));
    expect(listener).not.toHaveBeenCalled();
    expect(takeCompileLogRequest()).toBe(false);
    expect(useSettingsStore.getState().viewMode).toBe("editor");
  });

  it("logs a preview window that could not show the log", async () => {
    const failure = new Error("no window");
    windows.showInPreviewWindow.mockRejectedValueOnce(failure);
    usePreviewDetachedStore.setState({ projectId: "p1" });
    showCompileLog();
    await vi.waitFor(() =>
      expect(windows.logError).toHaveBeenCalledWith("show the compile log in the PDF window", failure),
    );
  });
});

describe("asking for the compile options", () => {
  it("tells every listener", () => {
    const listener = vi.fn();
    const stop = subscribeCompileOptionsRequests(listener);
    showCompileOptions();
    stop();
    showCompileOptions();
    expect(listener).toHaveBeenCalledOnce();
  });
});
