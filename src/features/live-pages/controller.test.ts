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
const backend = vi.hoisted(() => ({
  startLatexLive: vi.fn(),
  stop: vi.fn(async () => undefined),
  latexLiveInstallStatus: vi.fn(async () => ({ installed: true, offered: true })),
  installLatexLive: vi.fn(),
  removeLatexLive: vi.fn(),
}));
vi.mock("./latex/backend", () => backend);
const pdf = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@oleafly/preview/pdfStandalone", () => ({ openStandalonePdf: pdf.open }));
const readFileContent = vi.hoisted(() => vi.fn(async () => "changed outside"));
vi.mock("@/lib/tauri", async (original) => ({ ...(await original<object>()), readFileContent }));

import { FOLDER_CHANGED_EVENT } from "@/components/layout/FolderWatchKeeper";
import { LATEX_ENGINE } from "@/lib/document-engine";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import type { LiveEngine } from "./latex/backend";
import {
  HIDDEN_LIMIT_MS,
  livePages,
  livePlaceOf,
  liveText,
  openLiveSource,
  retryLivePages,
  setLiveView,
  showLivePages,
  wantLiveText,
} from "./controller";
import type { LiveFrame, LiveView } from "./frame";
import { PASS_IDLE_MS, TAIL_IDLE_MS, TEXT_IDLE_MS } from "./latex/loop";
import type { SourceUpdate } from "./latex/sources";
import { LIVE_PAGES_OFF, useLivePagesStore } from "./store";

const FRAME: LiveFrame = {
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
};

const recompile = vi.fn(async () => undefined);
let compiled: SourceUpdate[] = [];
let passes = 0;
let finished: LiveFrame[] = [];
let answer: (update: SourceUpdate) => Promise<Partial<LiveFrame>>;
let passAnswer: Partial<LiveFrame>;
const text = vi.fn(async () => new Uint8Array());
const pageOf = vi.fn(async (_path: string, _line: number) => null);
const sourceOf = vi.fn(async (_page: number, _x: number, _y: number) => null);
const draw = vi.fn(async (_pages: readonly number[], _scale: number) => []);

function engine(): LiveEngine {
  return {
    compile: async (update: SourceUpdate, _view: LiveView) => {
      compiled.push(update);
      return { ...FRAME, ...(await answer(update)) };
    },
    finish: async () => finished.shift() ?? null,
    pass: async () => {
      passes += 1;
      return { ...FRAME, rerun: false, ...passAnswer };
    },
    draw,
    text,
    cancel: async () => undefined,
    pageOf,
    sourceOf,
    stop: backend.stop,
  };
}

function type(content: string, dirty = true) {
  useFilesStore.setState((state) => ({ files: { ...state.files, "main.tex": { content, dirty } } }));
}

async function settle(ms = 0) {
  await vi.advanceTimersByTimeAsync(0);
  await vi.dynamicImportSettled();
  await vi.advanceTimersByTimeAsync(ms);
}
let hide: (() => void) | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  compiled = [];
  passes = 0;
  finished = [];
  answer = async () => ({});
  passAnswer = {};
  backend.startLatexLive.mockImplementation(async () => ({ engine: engine(), bibliography: false }));
  useFilesStore.setState({
    projectId: "p1",
    mainDoc: "main.tex",
    activePath: "main.tex",
    openTabs: ["main.tex"],
    loading: false,
    engine: LATEX_ENGINE,
    engineLoaded: true,
    tree: [{ path: "main.tex", name: "main.tex", is_dir: false }],
    files: { "main.tex": { content: "one", dirty: false } },
  } as never);
  useCompileStore.setState({ recompile, lastCompileCheckpoint: null } as never);
  useIndexStore.setState({ texts: {}, intelligenceState: { identity: { projectId: "p1" } } } as never);
});

afterEach(async () => {
  hide?.();
  hide = null;
  await settle(HIDDEN_LIMIT_MS);
  vi.useRealTimers();
});

describe("live LaTeX pages", () => {
  it("gives the engine every LaTeX source first, so that typing in any of them is one small edit", async () => {
    useIndexStore.setState({
      texts: { "main.tex": "older", "parts/a.tex": "chapter", "refs.bib": "@book{a}", "notes.md": "x" },
    } as never);
    hide = showLivePages();
    await settle();
    expect(backend.startLatexLive).toHaveBeenCalledWith("p1", "main.tex", false);
    expect(compiled).toHaveLength(1);
    expect(compiled[0]?.texts).toEqual({ "main.tex": "one", "parts/a.tex": "chapter" });
    expect(useLivePagesStore.getState()).toMatchObject({ status: "ready", pages: FRAME.pages });
    type("one!");
    await settle();
    expect(compiled.at(-1)).toMatchObject({
      edits: { "main.tex": { base: 2, from: 3, to: 3, insert: "!" } },
      texts: {},
    });
    useFilesStore.setState((state) => ({
      files: { ...state.files, "parts/a.tex": { content: "chapter", dirty: false } },
    }));
    await settle();
    expect(compiled).toHaveLength(2);
  });

  it("doesn't wait long for the index, and never takes another project's texts", async () => {
    useIndexStore.setState({
      texts: { "main.tex": "another project", "b.tex": "another project" },
      intelligenceState: { identity: { projectId: "p0" } },
    } as never);
    hide = showLivePages();
    await settle(1400);
    expect(compiled).toHaveLength(0);
    await settle(200);
    expect(compiled[0]?.texts).toEqual({ "main.tex": "one" });
  });

  it("says that more is coming until the whole document was typeset once", async () => {
    answer = async () => ({ tailPending: true });
    finished = [{ ...FRAME, tailPending: true }, FRAME, FRAME];
    hide = showLivePages();
    await settle();
    expect(useLivePagesStore.getState()).toMatchObject({ partial: true, pages: FRAME.pages });
    await settle(TAIL_IDLE_MS);
    expect(useLivePagesStore.getState().partial).toBe(true);
    await settle(TAIL_IDLE_MS);
    expect(useLivePagesStore.getState().partial).toBe(false);
    type("one!");
    await settle();
    expect(useLivePagesStore.getState().partial).toBe(false);
  });

  it("rests a minute after it leaves the screen, and wakes without a restart before that", async () => {
    hide = showLivePages();
    await settle();
    hide();
    await settle(HIDDEN_LIMIT_MS - 1);
    hide = showLivePages();
    await settle(HIDDEN_LIMIT_MS);
    expect(backend.startLatexLive).toHaveBeenCalledTimes(1);
    hide();
    hide = null;
    await settle(HIDDEN_LIMIT_MS);
    expect(backend.stop).toHaveBeenCalled();
    expect(useLivePagesStore.getState()).toEqual(LIVE_PAGES_OFF);
  });

  it("stays off for a project another engine builds", async () => {
    useFilesStore.setState({ engine: { ...LATEX_ENGINE, id: "latexmk" } } as never);
    hide = showLivePages();
    await settle();
    expect(backend.startLatexLive).not.toHaveBeenCalled();
  });

  it("stays off for a document with R or Julia code, and keeps the pages while one is open for a moment", async () => {
    useFilesStore.setState({ engine: { ...LATEX_ENGINE, runs_code: true } } as never);
    hide = showLivePages();
    await settle();
    expect(backend.startLatexLive).not.toHaveBeenCalled();
    useFilesStore.setState({ engine: LATEX_ENGINE } as never);
    await settle();
    expect(backend.startLatexLive).toHaveBeenCalledOnce();
    const report = "\\documentclass{article}\n\\begin{document}\n\\end{document}";
    useFilesStore.setState((state) => ({
      activePath: "report.Rnw",
      files: { ...state.files, "report.Rnw": { content: report, dirty: false } },
      tree: [...state.tree, { path: "report.Rnw", name: "report.Rnw", is_dir: false }],
    }) as never);
    await settle();
    expect(backend.startLatexLive).toHaveBeenCalledOnce();
    expect(backend.stop).not.toHaveBeenCalled();
  });

  it("keeps the pages while a file of another kind is open for a moment", async () => {
    hide = showLivePages();
    await settle();
    useFilesStore.setState((state) => ({
      activePath: "README.md",
      files: { ...state.files, "README.md": { content: "# Read me", dirty: false } },
      tree: [...state.tree, { path: "README.md", name: "README.md", is_dir: false }],
    }) as never);
    await settle();
    expect(backend.stop).not.toHaveBeenCalled();
    expect(useLivePagesStore.getState()).toMatchObject({ status: "ready", pages: FRAME.pages });
  });

  it("tells how far the document has got, and when its first page is drawn", async () => {
    const stages: string[] = [];
    const stop = useLivePagesStore.subscribe(({ stage }) => {
      if (stages.at(-1) !== stage) stages.push(stage);
    });
    draw.mockResolvedValueOnce([{ index: 0, canvas: document.createElement("canvas") }] as never);
    hide = showLivePages();
    await settle();
    stop();
    expect(stages).toEqual(["engine", "files", "pages", "drawing"]);
    expect(useLivePagesStore.getState().drawn).toBe(true);
  });

  it("restarts an engine that stopped later on, and sends it everything again", async () => {
    hide = showLivePages();
    await settle(20_000);
    answer = () => {
      answer = async () => ({});
      return Promise.reject(new Error("gone"));
    };
    type("two");
    await settle();
    expect(backend.startLatexLive).toHaveBeenCalledTimes(2);
    expect(useLivePagesStore.getState().status).toBe("ready");
    expect(compiled.at(-1)?.texts).toEqual({ "main.tex": "two" });
  });

  it("says so when the engine stops right after it started, and tries again when asked", async () => {
    answer = () => Promise.reject(new Error("gone"));
    hide = showLivePages();
    await settle();
    expect(useLivePagesStore.getState()).toMatchObject({ status: "failed", error: null });
    expect(backend.startLatexLive).toHaveBeenCalledTimes(1);
    answer = async () => ({});
    retryLivePages();
    await settle();
    expect(useLivePagesStore.getState().status).toBe("ready");
  });

  it("gives the reason when the app knows it", async () => {
    const coded = `@oleafly/error:${JSON.stringify({ code: "live_pages.failed" })}`;
    answer = () => Promise.reject(coded);
    hide = showLivePages();
    await settle();
    expect(useLivePagesStore.getState().error).toBe("The live pages couldn't show this document.");
  });

  it("keeps the pages and says so when a run gives up", async () => {
    hide = showLivePages();
    await settle();
    answer = async () => ({ published: false, pageCount: 0, pages: [], aborted: "stopped" });
    type("\\broken");
    await settle();
    expect(useLivePagesStore.getState()).toMatchObject({ gaveUp: true, pages: FRAME.pages });
    answer = async () => ({});
    type("fine");
    await settle();
    expect(useLivePagesStore.getState().gaveUp).toBe(false);
  });

  it("builds the PDF once for citations it can't resolve, then settles with its bibliography", async () => {
    passAnswer = {
      problems: [{ severity: "warning", path: "main.tex", line: 3, message: "Citation `knuth' on page 1 undefined" }],
    };
    hide = showLivePages();
    await settle(PASS_IDLE_MS);
    expect(recompile).toHaveBeenCalledExactlyOnceWith({ origin: "automatic" });
    const before = passes;
    useCompileStore.setState({ lastCompileCheckpoint: { projectId: "p1" } } as never);
    await settle(PASS_IDLE_MS * 10);
    expect(passes).toBeGreaterThan(before);
    expect(recompile).toHaveBeenCalledTimes(1);
  });

  it("typesets again when files change outside the editor, with the new text of a closed file", async () => {
    hide = showLivePages();
    await settle();
    type("edited");
    await settle();
    useFilesStore.setState({ files: {} } as never);
    const changed = (paths: string[]) =>
      listeners.get(FOLDER_CHANGED_EVENT)?.({ payload: { projectId: "p1", paths, rescan: false } });
    changed(["photo.png"]);
    await settle();
    expect(readFileContent).not.toHaveBeenCalled();
    changed(["main.tex"]);
    await settle();
    expect(readFileContent).toHaveBeenCalledWith("p1", "main.tex");
    expect(Object.keys(compiled.at(-1)?.edits ?? {})).toEqual(["main.tex"]);
  });

  it("goes on when a file that changed outside the editor can't be read", async () => {
    hide = showLivePages();
    await settle();
    useFilesStore.setState({ files: {} } as never);
    readFileContent.mockRejectedValueOnce(new Error("locked"));
    const runs = compiled.length;
    listeners.get(FOLDER_CHANGED_EVENT)?.({ payload: { projectId: "p1", paths: ["main.tex"], rescan: false } });
    await settle();
    expect(logError).toHaveBeenCalledWith("read a changed file for the live pages", expect.any(Error));
    expect(compiled.length).toBeGreaterThan(runs);
  });

  it("reads the words in a pause, when someone wants them, and says so when it can't", async () => {
    pdf.open.mockResolvedValue({ numPages: 1, destroy: vi.fn(), document: { numPages: 1 } });
    answer = async () => ({ changed: [0] });
    hide = showLivePages();
    await settle(TEXT_IDLE_MS * 2);
    expect(text).not.toHaveBeenCalled();
    wantLiveText(true);
    wantLiveText(true);
    await settle(TEXT_IDLE_MS * 2);
    expect(text).toHaveBeenCalledOnce();
    expect(liveText()?.keyOf(0)).not.toBeNull();
    text.mockRejectedValueOnce(new Error("image inclusion failed for a.eps"));
    type("one!");
    await settle(TEXT_IDLE_MS * 4);
    expect(logError).toHaveBeenCalledWith("read the text of the live pages", expect.any(Error));
    expect(liveText()?.unreadable).toBe(true);
    wantLiveText(false);
  });

  it("asks the engine for places, and says so when it won't stop", async () => {
    hide = showLivePages();
    await settle();
    expect(await livePlaceOf("main.tex", 3, 9)).toBeNull();
    expect(pageOf).toHaveBeenCalledExactlyOnceWith("main.tex", 3);
    await openLiveSource(0, 5, 6);
    expect(sourceOf).toHaveBeenCalledExactlyOnceWith(0, 5, 6);
    backend.stop.mockRejectedValueOnce(new Error("stuck"));
    retryLivePages();
    await settle();
    expect(logError).toHaveBeenCalledWith("stop live LaTeX pages", expect.any(Error));
  });

  it("starts with the project's sources as soon as the index has read them", async () => {
    useIndexStore.setState({ texts: {}, intelligenceState: { identity: null } } as never);
    hide = showLivePages();
    await settle();
    expect(compiled).toHaveLength(0);
    useIndexStore.setState({ texts: { "b.tex": "chapter" }, intelligenceState: { identity: { projectId: "p1" } } } as never);
    await settle();
    expect(compiled[0]?.texts).toEqual({ "main.tex": "one", "b.tex": "chapter" });
  });

  it("draws pages that scroll into view", async () => {
    hide = showLivePages();
    await settle();
    draw.mockClear();
    setLiveView({ first: 0, last: 0, scale: 2 });
    await settle();
    expect(draw).toHaveBeenCalledWith([0], 2);
    expect(livePages.canvasOf(0)).toBeNull();
  });

  it("draws pages small while they fly by, and at full size once they rest", async () => {
    const pages = Array.from({ length: 50 }, (_, index) => ({ index, width: 600, height: 800, links: [], destinations: [] }));
    answer = async () => ({ pageCount: 50, pages });
    draw.mockImplementation(async (wanted) => wanted.map((index) => ({ index, canvas: document.createElement("canvas") })) as never);
    hide = showLivePages();
    await settle(1000);
    draw.mockClear();
    setLiveView({ first: 20, last: 21, scale: 1 });
    await settle();
    expect(draw.mock.calls).toEqual([
      [[20, 21], 0.5],
      [[19, 22], 0.5],
    ]);
    await settle(150);
    expect(draw.mock.calls.slice(2)).toEqual([
      [[20, 21], 1],
      [[19, 22], 1],
    ]);
    draw.mockImplementation(async () => []);
  });
});
