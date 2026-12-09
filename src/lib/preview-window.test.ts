import { describe, it, expect, beforeEach, vi } from "vitest";

const state = vi.hoisted(() => ({ tauri: true, label: "main", settled: "closed" as string, reopened: true }));
const { logError } = vi.hoisted(() => ({ logError: vi.fn() }));
const { emitTo } = vi.hoisted(() => ({ emitTo: vi.fn(async (_target: string, _event: string, _payload?: unknown) => {}) }));
const { invoke, listen, heard } = vi.hoisted(() => {
  const heard = new Map<string, (event: { payload: unknown }) => void>();
  return {
    heard,
    invoke: vi.fn(async (_command: string, _args?: unknown): Promise<unknown> => true),
    listen: vi.fn(async (event: string, handler: (event: { payload: unknown }) => void) => {
      heard.set(event, handler);
      return () => {};
    }),
  };
});
const { availableMonitors } = vi.hoisted(() => ({ availableMonitors: vi.fn() }));
const { WebviewWindow, getByLabel, once, setFocus } = vi.hoisted(() => {
  const once = vi.fn();
  const setFocus = vi.fn();
  const getByLabel = vi.fn();
  const WebviewWindow = vi.fn(
    class {
      once = once;
    },
  );
  (WebviewWindow as unknown as { getByLabel: unknown }).getByLabel = getByLabel;
  return { WebviewWindow, getByLabel, once, setFocus };
});

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => state.tauri, invoke }));
vi.mock("@tauri-apps/api/event", () => ({ emitTo, listen }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({ WebviewWindow }));
vi.mock("@tauri-apps/api/window", () => ({ availableMonitors, getCurrentWindow: () => ({ label: state.label }) }));
vi.mock("@/lib/log", () => ({ logError }));
vi.mock("@/lib/project-state-revision", () => ({
  currentProjectStateRevision: () => 7,
}));

import {
  CHILD_WINDOW_CLOSING,
  isPreviewWindowState,
  openPreviewWindow,
  reattachPreviewWindow,
  refreshPreviewWindow,
  restorePreviewWindow,
} from "./preview-window";
import { createCompileSuccessCheckpoint } from "@/lib/compile-checkpoint";
import { setPreviewDetached, usePreviewDetachedStore, wantsDetachedPreview } from "@/store/preview-detached";

beforeEach(async () => {
  state.tauri = true;
  state.label = "main";
  getByLabel.mockReset().mockResolvedValue(null);
  await restorePreviewWindow(null, "");
  localStorage.clear();
  availableMonitors.mockReset().mockResolvedValue([{ position: { x: 0, y: 0 }, size: { width: 3840, height: 2160 }, scaleFactor: 2 }]);
  logError.mockReset();
  emitTo.mockClear();
  WebviewWindow.mockClear();
  getByLabel.mockReset();
  once.mockReset();
  setFocus.mockReset();
  state.settled = "closed";
  state.reopened = true;
  invoke.mockReset().mockImplementation(async (command: string) => {
    if (command === "child_window_settle") return state.settled;
    if (command === "preview_window_reopen") return state.reopened;
    return true;
  });
});

function shown(extra: Record<string, unknown> = {}) {
  return { setFocus, once, isVisible: async () => true, isMinimized: async () => false, ...extra };
}

describe("openPreviewWindow", () => {
  it("does nothing in the browser dev server", async () => {
    state.tauri = false;
    await openPreviewWindow("p1", "Paper");
    expect(getByLabel).not.toHaveBeenCalled();
    expect(WebviewWindow).not.toHaveBeenCalled();
  });

  it("retargets and focuses an open window rather than making a second one", async () => {
    state.settled = "open";
    getByLabel.mockResolvedValue(shown());
    await openPreviewWindow("p2", "Paper");
    expect(emitTo).toHaveBeenCalledWith("preview", "preview:project", { projectId: "p2" });
    expect(setFocus).toHaveBeenCalledTimes(1);
    expect(WebviewWindow).not.toHaveBeenCalled();
  });

  it("carries the project and title into the new window", async () => {
    getByLabel.mockResolvedValue(null);
    await openPreviewWindow("p3", "Thesis");
    const [label, options] = WebviewWindow.mock.calls[0] as unknown as [
      string,
      { url: string; title: string },
    ];
    expect(label).toBe("preview");
    expect(options.url).toContain("project=p3");
    expect(options.url).toContain("owner=main");
    expect(options.url).toContain("view=preview");
    expect(options.title).toBe("Preview: Thesis");
  });

  it("falls back to the app name when the project has no title", async () => {
    getByLabel.mockResolvedValue(null);
    await openPreviewWindow("p4", "");
    const [, options] = WebviewWindow.mock.calls[0] as unknown as [
      string,
      { title: string },
    ];
    expect(options.title).toBe("Preview: Oleafly");
  });

  it("reports a window that fails to open instead of failing silently", async () => {
    getByLabel.mockResolvedValue(null);
    await openPreviewWindow("p5", "Paper");
    const [event, handler] = once.mock.calls.find(([name]) => name === "tauri://error") as unknown as [
      string,
      (e: { payload: unknown }) => void,
    ];
    expect(event).toBe("tauri://error");
    handler({ payload: "no display" });
    expect(logError).toHaveBeenCalledWith("preview-window", "no display");
  });

  it("restores saved logical bounds on a connected scaled monitor", async () => {
    const geometry = { x: 120, y: 80, width: 800, height: 600 };
    localStorage.setItem("oleafly.preview.geometry.paper", JSON.stringify(geometry));
    await openPreviewWindow("paper", "Paper");
    expect(WebviewWindow).toHaveBeenCalledWith("preview", expect.objectContaining({ ...geometry, center: false }));
  });

  it.each([
    { x: -1000, y: 0 }, { x: 2000, y: 0 }, { x: 0, y: -100 }, { x: 0, y: 1100 },
  ])("recenters saved bounds outside the current display: %j", async (position) => {
    localStorage.setItem("oleafly.preview.geometry.paper", JSON.stringify({ ...position, width: 800, height: 600 }));
    await openPreviewWindow("paper", "Paper");
    expect(WebviewWindow).toHaveBeenCalledWith("preview", expect.objectContaining({ width: 800, height: 600, center: true }));
    const [, options] = WebviewWindow.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(options).not.toHaveProperty("x");
    expect(options).not.toHaveProperty("y");
  });

  it("keeps the saved size if the monitor query fails", async () => {
    localStorage.setItem("oleafly.preview.geometry.paper", JSON.stringify({ x: 100, y: 100, width: 800, height: 600 }));
    availableMonitors.mockRejectedValue(new Error("display unavailable"));
    await openPreviewWindow("paper", "Paper");
    expect(WebviewWindow).toHaveBeenCalledWith("preview", expect.objectContaining({ width: 800, height: 600, center: true }));
  });

  it("shows the kept window again on the next detach instead of opening another one", async () => {
    state.settled = "parked";
    getByLabel.mockResolvedValue(shown());
    const geometry = { x: 120, y: 80, width: 800, height: 600 };
    localStorage.setItem("oleafly.preview.geometry.kept", JSON.stringify(geometry));
    await openPreviewWindow("kept", "Kept");
    const [, args] = invoke.mock.calls.find(([command]) => command === "preview_window_reopen") as unknown as [
      string,
      { query: string; title: string; placement: unknown },
    ];
    const query = new URLSearchParams(args.query);
    expect(Object.fromEntries(query)).toEqual({ view: "preview", project: "kept", owner: "main" });
    expect(args.title).toBe("Preview: Kept");
    expect(args.placement).toEqual(geometry);
    expect(WebviewWindow).not.toHaveBeenCalled();
    expect(emitTo).not.toHaveBeenCalled();
    expect(usePreviewDetachedStore.getState().projectId).toBe("kept");
  });

  it("keeps a kept window where it was when the saved place is off every screen", async () => {
    state.settled = "parked";
    getByLabel.mockResolvedValue(shown());
    localStorage.setItem("oleafly.preview.geometry.kept", JSON.stringify({ x: 9000, y: 0, width: 800, height: 600 }));
    await openPreviewWindow("kept", "Kept");
    expect(invoke).toHaveBeenCalledWith("preview_window_reopen", expect.objectContaining({ placement: null }));
  });

  it("opens a new window when the kept one can no longer be shown", async () => {
    state.settled = "parked";
    state.reopened = false;
    getByLabel.mockResolvedValue(shown());
    await openPreviewWindow("kept", "Kept");
    expect(WebviewWindow).toHaveBeenCalledOnce();
  });

  it("updates the saved detached preference only for the currently tracked window", async () => {
    await openPreviewWindow("first", "First");
    const created = once.mock.calls.find(([event]) => event === "tauri://created")?.[1];
    const destroyed = once.mock.calls.find(([event]) => event === "tauri://destroyed")?.[1];
    created();
    expect(wantsDetachedPreview("first")).toBe(true);
    expect(usePreviewDetachedStore.getState().projectId).toBe("first");

    once.mockClear();
    await openPreviewWindow("second", "Second");
    created();
    destroyed();
    expect(wantsDetachedPreview("first")).toBe(true);
    once.mock.calls.find(([event]) => event === "tauri://created")?.[1]();
    expect(usePreviewDetachedStore.getState().projectId).toBe("second");
    once.mock.calls.find(([event]) => event === "tauri://destroyed")?.[1]();
    expect(usePreviewDetachedStore.getState().projectId).toBeNull();
    expect(wantsDetachedPreview("second")).toBe(false);
  });
});

describe("restoring detached previews", () => {
  it("moves the open window to the next project that keeps its preview detached instead of closing it", async () => {
    state.settled = "open";
    setPreviewDetached("old", true);
    setPreviewDetached("next", true);
    const close = vi.fn(async () => {});
    getByLabel.mockResolvedValue(shown({ close }));
    await restorePreviewWindow("next", "Next");
    expect(close).not.toHaveBeenCalled();
    expect(WebviewWindow).not.toHaveBeenCalled();
    expect(emitTo).toHaveBeenCalledWith("preview", "preview:project", { projectId: "next" });
    expect(wantsDetachedPreview("old")).toBe(true);
    expect(usePreviewDetachedStore.getState().projectId).toBe("next");
  });

  it("closes the window through its close request for a project with an attached preview", async () => {
    const close = vi.fn(async () => {});
    getByLabel.mockResolvedValue({ close });
    await restorePreviewWindow("attached", "Paper");
    expect(close).toHaveBeenCalledOnce();
    expect(WebviewWindow).not.toHaveBeenCalled();
    expect(usePreviewDetachedStore.getState().projectId).toBeNull();
  });

  it("waits for a closing window to be gone before it opens a new one with the same label", async () => {
    let settle!: (state: string) => void;
    invoke.mockReturnValueOnce(new Promise((resolve) => { settle = resolve; }));
    getByLabel.mockResolvedValue(null);
    const opening = openPreviewWindow("paper", "Paper");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("child_window_settle", { label: "preview" }));
    expect(getByLabel).not.toHaveBeenCalled();
    expect(WebviewWindow).not.toHaveBeenCalled();
    settle("closed");
    await opening;
    expect(WebviewWindow).toHaveBeenCalledWith("preview", expect.objectContaining({ acceptFirstMouse: true }));
  });

  it("never reuses a window that is still closing and opens nothing when it does not go", async () => {
    invoke.mockRejectedValueOnce(new Error("the preview window is still closing"));
    getByLabel.mockResolvedValue(shown());
    await expect(openPreviewWindow("paper", "Paper")).rejects.toThrow("still closing");
    expect(getByLabel).not.toHaveBeenCalled();
    expect(setFocus).not.toHaveBeenCalled();
    expect(WebviewWindow).not.toHaveBeenCalled();
  });

  it("opens one window when two opens race, and the second finds the first", async () => {
    let settle!: (state: string) => void;
    invoke.mockReturnValueOnce(new Promise((resolve) => { settle = resolve; }));
    const created: unknown[] = [];
    getByLabel.mockImplementation(async () => (created.length > 0 ? shown() : null));
    invoke.mockImplementation(async () => (created.length > 0 ? "open" : "closed"));
    WebviewWindow.mockImplementationOnce(function (this: unknown) {
      created.push(this);
      return Object.assign(this as object, { once });
    } as never);
    const first = openPreviewWindow("paper", "Paper");
    const second = openPreviewWindow("paper", "Paper");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledOnce());
    settle("closed");
    await Promise.all([first, second]);
    expect(WebviewWindow).toHaveBeenCalledOnce();
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(setFocus).toHaveBeenCalledOnce();
  });

  it("docks the PDF back the moment its window starts closing, from the red button or Dock it back alike", async () => {
    await openPreviewWindow("paper", "Paper");
    once.mock.calls.find(([event]) => event === "tauri://created")?.[1]();
    expect(usePreviewDetachedStore.getState().projectId).toBe("paper");
    expect(listen).toHaveBeenCalledWith(CHILD_WINDOW_CLOSING, expect.any(Function), { target: { kind: "WebviewWindow", label: "main" } });
    heard.get(CHILD_WINDOW_CLOSING)?.({ payload: "preview-project-2" });
    expect(usePreviewDetachedStore.getState().projectId).toBe("paper");
    heard.get(CHILD_WINDOW_CLOSING)?.({ payload: "preview" });
    expect(usePreviewDetachedStore.getState().projectId).toBeNull();
    expect(wantsDetachedPreview("paper")).toBe(false);
    once.mock.calls.find(([event]) => event === "tauri://destroyed")?.[1]();
    expect(usePreviewDetachedStore.getState().projectId).toBeNull();
  });

  it("leaves an already tracked project window open", async () => {
    await openPreviewWindow("paper", "Paper");
    getByLabel.mockClear();
    WebviewWindow.mockClear();
    await restorePreviewWindow("paper", "Paper");
    expect(getByLabel).not.toHaveBeenCalled();
    expect(WebviewWindow).not.toHaveBeenCalled();
  });

  it("ignores a stale window lookup after a newer project switch", async () => {
    let resolveLookup!: (value: null) => void;
    getByLabel.mockReturnValueOnce(new Promise((resolve) => { resolveLookup = resolve; })).mockResolvedValue(null);
    setPreviewDetached("old", true);
    setPreviewDetached("next", true);
    const older = restorePreviewWindow("old", "Old");
    await restorePreviewWindow("next", "Next");
    resolveLookup(null);
    await older;
    expect(WebviewWindow).toHaveBeenCalledOnce();
    expect(WebviewWindow).toHaveBeenCalledWith("preview", expect.objectContaining({ title: "Preview: Next" }));
  });

  it("does not reopen a project after switching away while its old window closes", async () => {
    let finishClose!: () => void;
    const close = vi.fn(() => new Promise<void>((resolve) => { finishClose = resolve; }));
    getByLabel.mockResolvedValueOnce({ close }).mockResolvedValue(null);
    const older = restorePreviewWindow("old", "Old");
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
    await restorePreviewWindow(null, "");
    finishClose();
    await older;
    expect(WebviewWindow).not.toHaveBeenCalled();
  });

  it("does not create a window if the project changes during monitor lookup", async () => {
    let resolveMonitors!: (value: []) => void;
    availableMonitors.mockReturnValue(new Promise((resolve) => { resolveMonitors = resolve; }));
    localStorage.setItem("oleafly.preview.geometry.paper", JSON.stringify({ x: 0, y: 0, width: 800, height: 600 }));
    const opening = openPreviewWindow("paper", "Paper");
    await vi.waitFor(() => expect(availableMonitors).toHaveBeenCalledOnce());
    await restorePreviewWindow(null, "");
    resolveMonitors([]);
    await opening;
    expect(WebviewWindow).not.toHaveBeenCalled();
  });

  it("does nothing outside Tauri", async () => {
    state.tauri = false;
    await restorePreviewWindow("paper", "Paper");
    expect(getByLabel).not.toHaveBeenCalled();
  });

  it("closes the detached window when reattaching and tolerates an already closed window", async () => {
    const close = vi.fn(async () => {});
    getByLabel.mockResolvedValueOnce({ close }).mockResolvedValueOnce(null);
    await reattachPreviewWindow();
    await reattachPreviewWindow();
    expect(close).toHaveBeenCalledOnce();
  });
});

const identity = { projectId: "p1", mainDocument: "main.tex", projectRevision: 3, requestGeneration: 4 };
const checkpoint = createCompileSuccessCheckpoint({
  ...identity,
  outputKind: "standard",
  producerId: "main",
  outputRevision: 1,
  outputId: "pdf-v1:1:0123456789abcdef",
  previousCompletedAt: null,
  now: 1,
});

describe("preview window state", () => {
  it("sends a stamped refresh to the detached window", () => {
    refreshPreviewWindow({ identity, status: "compiling", checkpoint: null });
    refreshPreviewWindow();
    expect(emitTo.mock.calls).toEqual([
      ["preview", "preview:refresh", { identity, status: "compiling", checkpoint: null, projectStateRevision: 7 }],
      ["preview", "preview:refresh", undefined],
    ]);
  });

  it("sends nothing outside the desktop shell", () => {
    state.tauri = false;
    refreshPreviewWindow({ identity, status: "not_run", checkpoint: null, projectStateRevision: 2 });
    expect(emitTo).not.toHaveBeenCalled();
  });

  it("hands an initial state to an open window and to a new window", async () => {
    state.settled = "open";
    getByLabel.mockResolvedValueOnce(shown());
    const initial = { identity, status: "success" as const, checkpoint, projectStateRevision: 9 };
    await openPreviewWindow("p1", "Paper", initial);
    expect(emitTo).toHaveBeenCalledWith("preview", "preview:refresh", initial);

    state.settled = "closed";
    getByLabel.mockResolvedValueOnce(null);
    await restorePreviewWindow(null, "");
    getByLabel.mockResolvedValueOnce(null);
    await openPreviewWindow("p1", "Paper", { identity, status: "error", checkpoint: null, message: "failed" });
    const [, options] = WebviewWindow.mock.calls.at(-1) as unknown as [string, { url: string }];
    const url = new URLSearchParams(options.url.split("?")[1]);
    expect(JSON.parse(url.get("state") ?? "null")).toEqual({
      identity,
      status: "error",
      checkpoint: null,
      message: "failed",
      projectStateRevision: 7,
    });
  });

  it.each([
    ["nothing", null],
    ["a non-object", "state"],
    ["a negative revision", { projectStateRevision: -1, identity, status: "not_run", checkpoint: null }],
    ["an identity without a main document", { projectStateRevision: 1, identity: { ...identity, mainDocument: "" }, status: "not_run", checkpoint: null }],
    ["a missing identity", { projectStateRevision: 1, status: "not_run", checkpoint: null }],
    ["an unknown status", { projectStateRevision: 1, identity, status: "done", checkpoint: null }],
    ["a malformed checkpoint", { projectStateRevision: 1, identity, status: "error", checkpoint: { projectId: "p1" } }],
    ["a non-text message", { projectStateRevision: 1, identity, status: "error", checkpoint: null, message: 5 }],
    ["an overlong message", { projectStateRevision: 1, identity, status: "error", checkpoint: null, message: "x".repeat(4_097) }],
    ["a success without its checkpoint", { projectStateRevision: 1, identity, status: "success", checkpoint: null }],
    ["a checkpoint from another request", { projectStateRevision: 1, identity: { ...identity, requestGeneration: 5 }, status: "error", checkpoint }],
  ])("rejects %s", (_label, value) => {
    expect(isPreviewWindowState(value)).toBe(false);
  });

  it("accepts a success with its exact checkpoint and failures that keep it", () => {
    expect(isPreviewWindowState({ projectStateRevision: 1, identity, status: "success", checkpoint })).toBe(true);
    expect(isPreviewWindowState({ projectStateRevision: 1, identity, status: "error", checkpoint, message: "x" })).toBe(true);
  });
});

describe("a second project window's preview", () => {
  beforeEach(() => {
    state.label = "project-2";
  });

  it("opens under its own label and names its owner", async () => {
    getByLabel.mockResolvedValue(null);
    await openPreviewWindow("p6", "Second");
    expect(invoke).toHaveBeenCalledWith("child_window_settle", { label: "preview-project-2" });
    const [label, options] = WebviewWindow.mock.calls[0] as unknown as [string, { url: string }];
    expect(label).toBe("preview-project-2");
    expect(new URLSearchParams(options.url.split("?")[1]).get("owner")).toBe("project-2");
  });

  it("retargets and refreshes only its own preview", async () => {
    state.settled = "open";
    getByLabel.mockResolvedValue(shown());
    await openPreviewWindow("p6", "Second", { identity, status: "compiling", checkpoint: null });
    refreshPreviewWindow();
    expect(emitTo.mock.calls.map(([target]) => target)).toEqual([
      "preview-project-2",
      "preview-project-2",
      "preview-project-2",
    ]);
  });

  it("never looks up, closes or destroys the first window's preview", async () => {
    const destroy = vi.fn(async () => {});
    const close = vi.fn(async () => {});
    getByLabel.mockImplementation(async (label: string) => (label === "preview" ? { destroy, close } : null));
    setPreviewDetached("p7", true);
    await restorePreviewWindow("p7", "Seventh");
    await restorePreviewWindow(null, "");
    await reattachPreviewWindow();
    expect(getByLabel.mock.calls.every(([label]) => label === "preview-project-2")).toBe(true);
    expect(destroy).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(WebviewWindow).toHaveBeenCalledWith("preview-project-2", expect.objectContaining({ title: "Preview: Seventh" }));
  });
});
