// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const listeners = vi.hoisted(() => new Map<string, (event: { payload: unknown }) => void>());
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn(async () => undefined) }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    listeners.set(name, handler);
    return () => listeners.delete(name);
  }),
  emit: vi.fn(async () => undefined),
  emitTo: vi.fn(async () => undefined),
}));
const logError = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/log", () => ({ logError, logWarning: vi.fn(async () => undefined), logInfo: vi.fn(async () => undefined) }));
const openProjectLocation = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/lib/open-location", () => ({ openProjectLocation }));
const engines = vi.hoisted(() => ({ latex: vi.fn(), typst: vi.fn() }));
vi.mock("./latex/session", () => ({ startLatexSession: engines.latex }));
vi.mock("./typst/session", () => ({ startTypstSession: engines.typst }));

import { FOLDER_CHANGED_EVENT } from "@/components/layout/FolderWatchKeeper";
import { LATEX_ENGINE } from "@/lib/document-engine";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import {
  HIDDEN_LIMIT_MS,
  livePages,
  livePlaceOf,
  liveText,
  openLiveSource,
  setLiveView,
  showLivePages,
  wantLiveText,
} from "./controller";
import type { LiveFrame } from "./frame";
import type { LiveHost, LiveSession, LiveTarget } from "./session";
import { useLivePagesStore } from "./store";

const TYPST_ENGINE = {
  ...LATEX_ENGINE,
  id: "typst",
  label: "Typst",
  source_format: "typst",
  capabilities: { ...LATEX_ENGINE.capabilities, supports_offline: true, formatting_profile: "typst" },
} as unknown as typeof LATEX_ENGINE;

const frame = (part: Partial<LiveFrame> = {}): LiveFrame => ({
  published: true,
  pageCount: 1,
  changed: [],
  pages: [{ index: 0, width: 600, height: 800, links: [], destinations: [] }],
  rasters: [],
  aborted: null,
  tailPending: false,
  rerun: null,
  problems: null,
  texMs: 1,
  ...part,
});

interface Started {
  readonly target: LiveTarget;
  readonly host: LiveHost;
  readonly session: { [Name in keyof LiveSession]: ReturnType<typeof vi.fn> };
}
let started: Started[];
let hide: (() => void) | null = null;

const session = () =>
  ({
    filesChanged: vi.fn(),
    folderChanged: vi.fn(async () => undefined),
    compiled: vi.fn(),
    draw: vi.fn(async () => []),
    drawsSlowly: false,
    wantText: vi.fn(),
    text: { unreadable: false },
    pageOf: vi.fn(async () => ({ page: 1, x: 0, y: 0, width: 1, height: 1 })),
    sourceOf: vi.fn(async () => ({ path: "a.tex", line: 4, column: 2 })),
    stop: vi.fn(),
  }) as unknown as Started["session"];
const begins = async (target: LiveTarget, host: LiveHost) => {
  const begun = { target, host, session: session() };
  started.push(begun);
  return begun.session as unknown as LiveSession;
};

async function settle(ms = 0) {
  await vi.advanceTimersByTimeAsync(0);
  await vi.dynamicImportSettled();
  await vi.advanceTimersByTimeAsync(ms);
}
const open = (projectId: string, engine: object, mainDoc: string) =>
  useFilesStore.setState({
    projectId,
    mainDoc,
    activePath: mainDoc,
    openTabs: [mainDoc],
    loading: false,
    engine,
    engineLoaded: true,
    tree: [{ path: mainDoc, name: mainDoc, is_dir: false }],
    files: { [mainDoc]: { content: "one", dirty: false } },
  } as never);
const type = (path: string, content: string) =>
  useFilesStore.setState((state) => ({ files: { ...state.files, [path]: { content, dirty: true } } }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  started = [];
  engines.latex.mockImplementation(begins);
  engines.typst.mockImplementation(begins);
  useSettingsStore.setState({ offline: false });
  useCompileStore.setState({ lastCompileCheckpoint: null } as never);
  open("p1", LATEX_ENGINE, "main.tex");
});
afterEach(async () => {
  hide?.();
  hide = null;
  await settle(HIDDEN_LIMIT_MS);
  vi.useRealTimers();
});

describe("the engine behind the live pages", () => {
  it("follows the open project, and starts again when a setting changes what it makes", async () => {
    open("p2", TYPST_ENGINE, "main.typ");
    hide = showLivePages();
    await settle();
    expect(engines.latex).not.toHaveBeenCalled();
    expect(started[0]?.target).toMatchObject({ projectId: "p2", engine: "typst", mainDoc: "main.typ", offline: false });
    useSettingsStore.setState({ offline: true });
    await settle();
    expect(started[0]?.session.stop).toHaveBeenCalledOnce();
    expect(started[1]?.target.offline).toBe(true);
    open("p1", LATEX_ENGINE, "main.tex");
    await settle();
    expect(started[1]?.session.stop).toHaveBeenCalledOnce();
    expect(started[2]?.target).toMatchObject({ projectId: "p1", engine: "latex" });
    useFilesStore.setState({ projectId: null } as never);
    await settle();
    expect(started[2]?.session.stop).toHaveBeenCalledOnce();
    expect(started).toHaveLength(3);
  });

  it("can't draw over the document that replaced its own", async () => {
    let arrive: () => void = () => undefined;
    engines.latex.mockImplementationOnce(async (target: LiveTarget, host: LiveHost) => {
      await new Promise<void>((resolve) => (arrive = resolve));
      return begins(target, host);
    });
    hide = showLivePages();
    await settle();
    open("p2", TYPST_ENGINE, "main.typ");
    await settle();
    started[0]?.host.frame(frame(), { first: 0, last: 0, scale: 1 }, false);
    arrive();
    await settle();
    const late = started[1];
    expect(late?.target.projectId).toBe("p1");
    expect(late?.session.stop).toHaveBeenCalledOnce();
    late?.host.frame(frame({ pageCount: 9 }), { first: 0, last: 0, scale: 1 }, false);
    late?.host.lost(new Error("gone"));
    expect(useLivePagesStore.getState()).toMatchObject({ projectId: "p2", status: "ready" });
    expect(useLivePagesStore.getState().pages).toHaveLength(1);
    expect(started[0]?.session.stop).not.toHaveBeenCalled();
  });

  it("says so when it can't start, unless another document has taken over", async () => {
    engines.latex.mockRejectedValueOnce(new Error("no engine"));
    hide = showLivePages();
    await settle();
    expect(useLivePagesStore.getState()).toMatchObject({ status: "failed", error: null });
    expect(logError).toHaveBeenCalledExactlyOnceWith("start live pages", expect.any(Error));
    let fail: (error: Error) => void = () => undefined;
    engines.latex.mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)));
    open("p3", LATEX_ENGINE, "main.tex");
    await settle();
    open("p2", TYPST_ENGINE, "main.typ");
    await settle();
    fail(new Error("too late"));
    await settle();
    expect(logError).toHaveBeenCalledOnce();
    expect(useLivePagesStore.getState().status).toBe("starting");
  });

  it("rests when it has had no edit for long, and wakes with the next one", async () => {
    hide = showLivePages();
    await settle();
    started[0]?.host.frame(frame(), { first: 0, last: 0, scale: 1 }, false);
    started[0]?.host.rested();
    expect(started[0]?.session.stop).toHaveBeenCalledOnce();
    await settle();
    expect(started).toHaveLength(1);
    type("main.tex", "two");
    await settle();
    expect(started).toHaveLength(2);
    type("main.tex", "three");
    expect(started[1]?.session.filesChanged).toHaveBeenCalledOnce();
  });

  it("hears about changed files and finished builds of its own project only", async () => {
    hide = showLivePages();
    await settle();
    const change = (projectId: string) =>
      listeners.get(FOLDER_CHANGED_EVENT)?.({ payload: { projectId, paths: ["a.tex"], rescan: false } });
    change("p2");
    expect(started[0]?.session.folderChanged).not.toHaveBeenCalled();
    started[0]?.session.folderChanged.mockRejectedValueOnce(new Error("locked"));
    change("p1");
    await settle();
    expect(logError).toHaveBeenCalledExactlyOnceWith("update the live pages", expect.any(Error));
    useCompileStore.setState({ lastCompileCheckpoint: { projectId: "p2" } } as never);
    expect(started[0]?.session.compiled).not.toHaveBeenCalled();
    useCompileStore.setState({ lastCompileCheckpoint: { projectId: "p1" } } as never);
    expect(started[0]?.session.compiled).toHaveBeenCalledOnce();
  });

  it("goes on drawing after a page that failed", async () => {
    hide = showLivePages();
    await settle();
    const { host, session: live } = started[0] as Started;
    live.draw.mockRejectedValueOnce(new Error("busy"));
    host.frame(frame(), { first: 0, last: 0, scale: 1 }, false);
    await settle();
    expect(logError).toHaveBeenCalledExactlyOnceWith("draw live pages", expect.any(Error));
    expect([host.holds(0, 2), host.heldPages()]).toEqual([false, []]);
    live.draw.mockImplementation(async (pages) => pages.map((index: number) => ({ index, canvas: document.createElement("canvas") })));
    setLiveView({ first: 0, last: 0, scale: 2 });
    await settle();
    expect([host.holds(0, 2), host.heldPages()]).toEqual([true, [0]]);
    expect(livePages.canvasOf(0)).not.toBeNull();
    expect(host.view()).toEqual({ first: 0, last: 0, scale: 2 });
    live.draw.mockClear();
    setLiveView({ first: 0, last: 0, scale: 2 });
    expect(live.draw).not.toHaveBeenCalled();
  });
});

describe("the words and places of the live pages", () => {
  it("are asked of the engine that runs, and of the next one too", async () => {
    expect(liveText()).toBeNull();
    expect(await livePlaceOf("a.tex", 1, null)).toBeNull();
    await openLiveSource(0, 1, 2);
    expect(openProjectLocation).not.toHaveBeenCalled();
    wantLiveText(true);
    hide = showLivePages();
    await settle();
    const { host, session: live } = started[0] as Started;
    expect(live.wantText).toHaveBeenCalledExactlyOnceWith(true);
    wantLiveText(false);
    expect(live.wantText).toHaveBeenLastCalledWith(false);
    expect(liveText()).toBe(live.text);
    const before = useLivePagesStore.getState().textVersion;
    host.textChanged();
    expect(useLivePagesStore.getState().textVersion).toBe(before + 1);
    expect(await livePlaceOf("a.tex", 4, 2)).toMatchObject({ page: 1 });
    expect(live.pageOf).toHaveBeenCalledExactlyOnceWith("a.tex", 4, 2);
  });

  it("lead from a click to its line, and nowhere when the engine doesn't know it", async () => {
    hide = showLivePages();
    await settle();
    await openLiveSource(1, 20, 30);
    expect(started[0]?.session.sourceOf).toHaveBeenCalledExactlyOnceWith(1, 20, 30);
    expect(openProjectLocation).toHaveBeenCalledExactlyOnceWith({ path: "a.tex", line: 4, column: 2 });
    started[0]?.session.sourceOf.mockResolvedValueOnce(null);
    await openLiveSource(1, 20, 30);
    expect(openProjectLocation).toHaveBeenCalledOnce();
  });
});
