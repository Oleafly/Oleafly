import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TurnFilePreview } from "@/lib/agent-turns";

const turns = vi.hoisted(() => ({ agentTurnPreview: vi.fn(), agentTurnStatus: vi.fn() }));
const ipc = vi.hoisted(() => ({
  pdfReviewBuild: vi.fn(),
  pdfReviewDecisions: vi.fn(),
  pdfReviewForward: vi.fn(),
  pdfReviewReadStored: vi.fn(),
  pdfReviewStored: vi.fn(),
  synctexForwardLines: vi.fn(),
}));
const tasks = vi.hoisted(() => ({ previewResearchTaskFile: vi.fn() }));
const compile = vi.hoisted(() => ({
  current: true,
  recompile: vi.fn(async () => {}),
  compiledSources: null as { fsEpoch: number; texts: Record<string, string> } | null,
  busy: false,
}));
const pages = vi.hoisted(() => ({
  after: { 1: ["Intro text", "The quick fox jumps", "End"] } as Record<number, string[]>,
  before: { 1: ["Intro text", "The slow fox jumps", "End"] } as Record<number, string[]>,
}));
const standalone = vi.hoisted(() => ({ destroy: vi.fn(), opened: 0 }));
const pageText = vi.hoisted(() => vi.fn());

function runs(lines: string[] | undefined) {
  return (lines ?? []).map((str, index) => ({ str, x: 72, top: 100 + index * 14, width: str.length * 5, height: 10, hasEOL: true }));
}

vi.mock("@/lib/agent-turns", () => turns);
vi.mock("@/lib/pdf-review", () => ipc);
vi.mock("@/lib/research-tasks", () => tasks);
vi.mock("@/lib/compile-preview", () => ({ recompileWithPreview: compile.recompile }));
vi.mock("@/store/compile", () => ({
  compileIsBusy: () => compile.busy,
  isCompileCheckpointCurrent: () => compile.current,
  useCompileStore: {
    getState: () => ({
      lastCompileCheckpoint: { projectId: "p" },
      pdfBytes: new Uint8Array([1, 2, 3]),
      compiledSources: compile.compiledSources,
    }),
  },
}));
vi.mock("@/store/files", () => ({
  useFilesStore: { getState: () => ({ engineLoaded: true, engine: { id: "latex", capabilities: { supports_synctex: true } } }) },
}));
vi.mock("@/lib/tex-root", () => ({ resolveEffectiveMainDoc: () => ({ mainDoc: "main.tex" }) }));
vi.mock("@/components/pdf/pdfController", () => ({
  pdfPageCount: () => 1,
  pdfPageText: pageText,
}));
vi.mock("@oleafly/preview/pdfStandalone", () => ({
  openStandalonePdf: async () => {
    standalone.opened += 1;
    return {
      numPages: 1,
      pageText: async (page: number) => runs(pages.before[page]),
      destroy: standalone.destroy,
    };
  },
}));
vi.mock("./align-client", async () => {
  const { alignWords } = await import("./align");
  return { alignInBackground: async (...args: Parameters<typeof alignWords>) => alignWords(...args), stopAlignWorker: vi.fn() };
});

import { reviewBeforeDocument, usePdfReviewStore } from "./store";

const line = (index: number) => ({ page: 1, x: 60, y: 98 + index * 14, width: 400, height: 14, lines: [] });

function preview(overrides: Partial<TurnFilePreview> = {}): TurnFilePreview {
  return {
    index: 0,
    path: "main.tex",
    change: "modified",
    before: "Intro text\nThe slow fox jumps\nEnd\n",
    after: "Intro text\nThe quick fox jumps\nEnd\n",
    binary: false,
    tooLarge: false,
    state: "applied",
    units: [
      {
        id: "u1",
        kind: "text",
        fromA: 15,
        toA: 19,
        fromB: 15,
        toB: 20,
        line: 2,
        beforeLines: [2, 2],
        afterLines: [2, 2],
        currentLines: [2, 2],
        state: "applied",
      },
    ],
    ...overrides,
  };
}

const files = [{ index: 0, path: "main.tex", change: "modified" as const, beforeSize: 1, afterSize: 1, added: 1, removed: 1, alsoEditedHere: false, build: false }];

async function openTurn() {
  await usePdfReviewStore.getState().open({ kind: "turn", projectId: "p", snapshotId: "s", files, conversation: null });
}

beforeEach(() => {
  usePdfReviewStore.getState().close();
  for (const mock of [...Object.values(turns), ...Object.values(ipc), tasks.previewResearchTaskFile]) mock.mockReset();
  compile.current = true;
  compile.busy = false;
  compile.compiledSources = null;
  compile.recompile.mockClear();
  standalone.destroy.mockClear();
  standalone.opened = 0;
  pageText.mockReset().mockImplementation(async (page: number) => runs(pages.after[page]));
  turns.agentTurnStatus.mockResolvedValue({ expired: false, files: [{ index: 0, state: "applied" }] });
  turns.agentTurnPreview.mockResolvedValue(preview());
  ipc.pdfReviewDecisions.mockResolvedValue({ version: 1, decisions: { u1: { decision: "keep", at: 1 } } });
  ipc.pdfReviewStored.mockResolvedValue({ side: "before", origin: "pinned", mainDocument: "main.tex", roots: [], synctex: true, size: 3 });
  ipc.pdfReviewReadStored.mockResolvedValue(new Uint8Array([9]));
  ipc.synctexForwardLines.mockImplementation(async (_p: string, _m: string, _f: string, lines: number[]) => lines.map((n) => line(n - 1)));
  ipc.pdfReviewForward.mockImplementation(async (_p: string, _r: unknown, _f: string, lines: number[]) => lines.map((n) => line(n - 1)));
});

describe("opening a turn review", () => {
  it("prepares both PDFs, then maps the changes and their words on the shown build", async () => {
    await openTurn();
    let session = usePdfReviewStore.getState().session;
    expect(session?.phase).toBe("waiting");
    expect(session?.decisions).toEqual({ u1: "keep" });
    expect(reviewBeforeDocument()).not.toBeNull();
    await usePdfReviewStore.getState().map("build-1");
    session = usePdfReviewStore.getState().session;
    expect(session?.phase).toBe("ready");
    expect(session?.changes).toHaveLength(1);
    expect(session?.changes[0]).toMatchObject({ key: "u1", number: 1, addedText: "quick", removedText: "slow", page: 1 });
    expect(session?.activeKey).toBe("u1");
    expect(session?.elsewhereState).toBe("done");
    expect(session?.elsewhere).toEqual([]);
    expect(ipc.synctexForwardLines).toHaveBeenCalledWith("p", "main.tex", "main.tex", [2]);
    expect(ipc.pdfReviewForward).toHaveBeenCalledWith("p", { kind: "turn", snapshotId: "s" }, "main.tex", [2]);
  });

  it("maps a build only once and keeps the active change across builds", async () => {
    await openTurn();
    await usePdfReviewStore.getState().map("build-1");
    ipc.synctexForwardLines.mockClear();
    await usePdfReviewStore.getState().map("build-1");
    expect(ipc.synctexForwardLines).not.toHaveBeenCalled();
    await usePdfReviewStore.getState().map("build-2");
    expect(ipc.synctexForwardLines).toHaveBeenCalled();
    expect(usePdfReviewStore.getState().session?.activeKey).toBe("u1");
  });

  it("builds the earlier version when it wasn't kept, and marks lines only when that fails", async () => {
    ipc.pdfReviewStored.mockResolvedValue(null);
    ipc.pdfReviewBuild.mockResolvedValue({ ok: false, stored: null, log: "! Undefined control sequence." });
    await openTurn();
    const session = usePdfReviewStore.getState().session;
    expect(ipc.pdfReviewBuild).toHaveBeenCalledWith("p", { kind: "turn", snapshotId: "s" }, "main.tex");
    expect(session?.phase).toBe("waiting");
    expect(session?.beforeMissing).toBe(true);
    expect(session?.buildLog).toContain("Undefined control sequence");
    await usePdfReviewStore.getState().map("build-1");
    expect(usePdfReviewStore.getState().session?.changes[0].addedText).toBe("");
  });

  it("says the review failed when the first mapping breaks, and keeps the changes when a later one does", async () => {
    await openTurn();
    pageText.mockRejectedValue(new Error("worker gone"));
    await usePdfReviewStore.getState().map("build-1");
    expect(usePdfReviewStore.getState().session).toMatchObject({ phase: "failed", failure: "error" });
    usePdfReviewStore.getState().close();
    pageText.mockImplementation(async (page: number) => runs(pages.after[page]));
    await openTurn();
    await usePdfReviewStore.getState().map("build-1");
    pageText.mockRejectedValue(new Error("worker gone"));
    await usePdfReviewStore.getState().map("build-2");
    expect(usePdfReviewStore.getState().session).toMatchObject({ phase: "ready", failure: null });
    expect(usePdfReviewStore.getState().session?.changes).toHaveLength(1);
  });

  it("throws away the earlier PDF of a review closed while it opened, and keeps the next review's", async () => {
    let release: (bytes: Uint8Array) => void = () => {};
    ipc.pdfReviewReadStored.mockImplementationOnce(() => new Promise<Uint8Array>((resolve) => (release = resolve)));
    const first = openTurn();
    await vi.waitFor(() => expect(ipc.pdfReviewReadStored).toHaveBeenCalledTimes(1));
    await usePdfReviewStore.getState().open({ kind: "turn", projectId: "p", snapshotId: "s2", files, conversation: null });
    const kept = reviewBeforeDocument();
    expect(kept).not.toBeNull();
    release(new Uint8Array([7]));
    await first;
    expect(standalone.destroy).toHaveBeenCalledOnce();
    expect(reviewBeforeDocument()).toBe(kept);
    expect(usePdfReviewStore.getState().session?.target).toMatchObject({ snapshotId: "s2" });
  });

  it("compiles again when the shown PDF was built from the text before the turn", async () => {
    compile.compiledSources = { fsEpoch: 1, texts: { "main.tex": "Intro text\nThe slow fox jumps\nEnd\n" } };
    await openTurn();
    expect(compile.recompile).toHaveBeenCalledOnce();
    compile.recompile.mockClear();
    usePdfReviewStore.getState().close();
    compile.compiledSources = { fsEpoch: 1, texts: { "main.tex": "Intro text\nThe quick fox jumps\nEnd\n" } };
    await openTurn();
    expect(compile.recompile).not.toHaveBeenCalled();
    usePdfReviewStore.getState().close();
    compile.compiledSources = { fsEpoch: 1, texts: {} };
    await openTurn();
    expect(compile.recompile).toHaveBeenCalledOnce();
  });

  it("waits for a compile that is still running before it trusts the shown PDF", async () => {
    compile.compiledSources = { fsEpoch: 1, texts: { "main.tex": "Intro text\nThe quick fox jumps\nEnd\n" } };
    compile.busy = true;
    const opening = openTurn();
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(usePdfReviewStore.getState().session?.phase).toBe("compiling");
    compile.busy = false;
    await opening;
    expect(compile.recompile).not.toHaveBeenCalled();
    expect(usePdfReviewStore.getState().session?.phase).toBe("waiting");
  });

  it("maps only the newest build when the shown PDF changes during a pass", async () => {
    await openTurn();
    const first = usePdfReviewStore.getState().map("build-1");
    const second = usePdfReviewStore.getState().map("build-2");
    await Promise.all([first, second]);
    expect(usePdfReviewStore.getState().session).toMatchObject({ phase: "ready", mappedBuild: "build-2" });
    expect(usePdfReviewStore.getState().session?.changes[0]).toMatchObject({ addedText: "quick", removedText: "slow" });
  });

  it("compiles first when the shown PDF is out of date", async () => {
    compile.current = false;
    await openTurn();
    expect(compile.recompile).toHaveBeenCalled();
    expect(usePdfReviewStore.getState().session).toMatchObject({ phase: "failed", failure: "afterFailed" });
  });

  it("says when the turn expired or changed nothing", async () => {
    turns.agentTurnStatus.mockResolvedValue({ expired: true, files: [] });
    await openTurn();
    expect(usePdfReviewStore.getState().session?.failure).toBe("expired");
    turns.agentTurnStatus.mockResolvedValue({ expired: false, files: [] });
    turns.agentTurnPreview.mockResolvedValue(preview({ binary: true }));
    await usePdfReviewStore.getState().open({ kind: "turn", projectId: "p", snapshotId: "s2", files, conversation: null });
    expect(usePdfReviewStore.getState().session?.failure).toBe("noChanges");
  });

  it("reopens the same review instead of starting again, and closes cleanly", async () => {
    await openTurn();
    usePdfReviewStore.getState().togglePanel(false);
    await openTurn();
    expect(usePdfReviewStore.getState().session?.panelOpen).toBe(true);
    expect(turns.agentTurnStatus).toHaveBeenCalledTimes(1);
    usePdfReviewStore.getState().close();
    expect(usePdfReviewStore.getState().session).toBeNull();
    expect(standalone.destroy).toHaveBeenCalled();
    expect(reviewBeforeDocument()).toBeNull();
  });
});

describe("navigating", () => {
  it("steps through changes and to the next undecided one", async () => {
    await openTurn();
    usePdfReviewStore.getState().patch(() => ({
      phase: "ready",
      changes: ["a", "b", "c"].map((key, index) => ({ ...preview(), key, number: index + 1, unitIds: [key] }) as never),
      activeKey: "a",
      decisions: { b: "keep" },
    }));
    const store = usePdfReviewStore.getState();
    store.step(1);
    expect(usePdfReviewStore.getState().session?.activeKey).toBe("b");
    store.step(-1);
    store.step(-1);
    expect(usePdfReviewStore.getState().session?.activeKey).toBe("c");
    store.setActive("a");
    store.step(1, true);
    expect(usePdfReviewStore.getState().session?.activeKey).toBe("c");
    store.toggleBefore();
    expect(usePdfReviewStore.getState().session?.showBefore).toBe(true);
  });
});

describe("opening a task review", () => {
  it("shows the task's PDF and compares it with the current one", async () => {
    tasks.previewResearchTaskFile.mockResolvedValue({
      path: "main.tex",
      change: "modified",
      before: { text: "a", binary: false },
      after: { text: "b", binary: false },
      units: [],
    });
    ipc.pdfReviewStored.mockResolvedValue({ side: "after", origin: "built", mainDocument: "main.tex", roots: [], synctex: true, size: 3 });
    await usePdfReviewStore.getState().open({
      kind: "task",
      task: {
        id: "t",
        projectId: "p",
        executionGeneration: 4,
        recordDir: "research/r1",
        result: { changedFiles: [{ path: "main.tex" }, { path: "research/r1/ledger.tsv" }] },
      } as never,
    });
    const session = usePdfReviewStore.getState().session;
    expect(session?.phase).toBe("waiting");
    expect(session?.afterDocument).toEqual({ bytes: new Uint8Array([9]), identity: "review:t:4" });
    expect(session?.extraPaths).toEqual(["research/r1/ledger.tsv"]);
    expect(tasks.previewResearchTaskFile).toHaveBeenCalledTimes(1);
    expect(standalone.opened).toBe(1);
  });
});
