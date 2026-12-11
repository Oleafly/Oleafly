import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TurnFilePreview } from "@/lib/agent-turns";

const turns = vi.hoisted(() => ({ agentTurnPreview: vi.fn(), agentTurnStatus: vi.fn() }));
const ipc = vi.hoisted(() => ({
  pdfReviewBuild: vi.fn(),
  pdfReviewDecisions: vi.fn(),
  pdfReviewForward: vi.fn(),
  pdfReviewKeepBefore: vi.fn(),
  pdfReviewReadStored: vi.fn(),
  pdfReviewStored: vi.fn(),
  synctexForwardLines: vi.fn(),
}));
const tasks = vi.hoisted(() => ({ previewResearchTaskFile: vi.fn() }));
const compile = vi.hoisted(() => ({
  bytes: new Uint8Array([1, 2, 3]),
  applicable: false,
  listeners: new Set<() => void>(),
  current: true,
  recompile: vi.fn(async () => {}),
  compiledSources: null as { fsEpoch: number; texts: Record<string, string> } | null,
  busy: false,
  checkpoint: { projectId: "p", mainDocument: "main.tex", outputRevision: 1, outputId: "pdf-v1:1:0000000000000001" },
}));
const pages = vi.hoisted(() => ({
  after: { 1: ["Intro text", "The quick fox jumps", "End"] } as Record<number, string[]>,
  before: { 1: ["Intro text", "The slow fox jumps", "End"] } as Record<number, string[]>,
}));
const standalone = vi.hoisted(() => ({ destroy: vi.fn(), opened: 0 }));
const pageText = vi.hoisted(() => vi.fn());
const shown = vi.hoisted(() => ({ text: (page: number) => pageText(page) }));

function runs(lines: string[] | undefined) {
  return (lines ?? []).map((str, index) => ({ str, x: 72, top: 100 + index * 14, width: str.length * 5, height: 10, hasEOL: true }));
}

vi.mock("@/lib/agent-turns", () => turns);
vi.mock("@/lib/pdf-review", () => ipc);
vi.mock("@/lib/research-tasks", () => tasks);
vi.mock("@/lib/compile-preview", () => ({ recompileWithPreview: compile.recompile }));
vi.mock("@/store/compile", () => ({
  compileIsBusy: () => compile.busy,
  isCompileCheckpointApplicable: () => compile.applicable,
  isCompileCheckpointCurrent: () => compile.current,
  useCompileStore: {
    getState: () => ({
      lastCompileCheckpoint: compile.checkpoint,
      pdfBytes: compile.bytes,
      compiledSources: compile.compiledSources,
    }),
    subscribe: (listener: () => void) => {
      compile.listeners.add(listener);
      return () => compile.listeners.delete(listener);
    },
  },
}));
vi.mock("@/store/files", () => ({
  useFilesStore: { getState: () => ({ engineLoaded: true, engine: { id: "latex", capabilities: { supports_synctex: true } } }) },
}));
vi.mock("@/lib/tex-root", () => ({ resolveEffectiveMainDoc: () => ({ mainDoc: "main.tex" }) }));
vi.mock("@oleafly/preview/pdfStandalone", () => ({
  openStandalonePdf: async (bytes: Uint8Array) => {
    standalone.opened += 1;
    return {
      numPages: 1,
      pageText: bytes === compile.bytes ? shown.text : async (page: number) => runs(pages.before[page]),
      destroy: standalone.destroy,
    };
  },
}));
vi.mock("./align-client", async () => {
  const { alignWords } = await import("./align");
  return { alignInBackground: async (...args: Parameters<typeof alignWords>) => alignWords(...args), stopAlignWorker: vi.fn() };
});

import { previewIdentity } from "@/lib/compile-checkpoint";
import { useTaskReviewSelection } from "@/lib/task-review-selection";
import { reviewBeforeDocument, reviewBeforeSource, SPLIT_KEY, UPDATE_DEBOUNCE_MS, usePdfReviewStore, VIEW_KEY } from "./store";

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

function newBuild() {
  compile.current = true;
  compile.checkpoint = { ...compile.checkpoint, outputRevision: compile.checkpoint.outputRevision + 1 };
}

async function openTurn() {
  await usePdfReviewStore.getState().open({ kind: "turn", projectId: "p", snapshotId: "s", files, conversation: null });
}

beforeEach(() => {
  usePdfReviewStore.getState().close();
  for (const mock of [...Object.values(turns), ...Object.values(ipc), tasks.previewResearchTaskFile]) mock.mockReset();
  compile.current = true;
  compile.busy = false;
  compile.applicable = false;
  compile.listeners.clear();
  compile.bytes = new Uint8Array([1, 2, 3]);
  compile.compiledSources = null;
  compile.checkpoint = { ...compile.checkpoint, outputRevision: 1 };
  compile.recompile.mockReset().mockImplementation(async () => {});
  standalone.destroy.mockClear();
  standalone.opened = 0;
  pageText.mockReset().mockImplementation(async (page: number) => runs(pages.after[page]));
  turns.agentTurnStatus.mockResolvedValue({ expired: false, files: [{ index: 0, state: "applied" }] });
  turns.agentTurnPreview.mockResolvedValue(preview());
  ipc.pdfReviewDecisions.mockResolvedValue({ version: 1, decisions: { u1: { decision: "accept", at: 1 } } });
  ipc.pdfReviewStored.mockResolvedValue({ side: "before", origin: "pinned", mainDocument: "main.tex", roots: [], synctex: true, size: 3 });
  ipc.pdfReviewReadStored.mockResolvedValue(new Uint8Array([9]));
  ipc.pdfReviewKeepBefore.mockResolvedValue(undefined);
  ipc.synctexForwardLines.mockImplementation(async (_p: string, _m: string, _f: string, lines: number[]) => lines.map((n) => line(n - 1)));
  ipc.pdfReviewForward.mockImplementation(async (_p: string, _r: unknown, _f: string, lines: number[]) => lines.map((n) => line(n - 1)));
});

describe("opening a turn review", () => {
  it("prepares both PDFs, then maps the changes and their words on the shown build", async () => {
    await openTurn();
    let session = usePdfReviewStore.getState().session;
    expect(session?.phase).toBe("waiting");
    expect(session?.decisions).toEqual({ u1: "accept" });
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

  it("doesn't open while the saved decisions can't be read, and opens once they can", async () => {
    ipc.pdfReviewDecisions.mockRejectedValueOnce(new Error("the review decisions couldn't be read"));
    await openTurn();
    expect(usePdfReviewStore.getState().session).toMatchObject({ phase: "failed", failure: "error", changes: [] });
    await openTurn();
    expect(usePdfReviewStore.getState().session).toMatchObject({ phase: "waiting", failure: null, decisions: { u1: "accept" } });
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

  it("maps the build that arrived meanwhile when the first mapping breaks", async () => {
    await openTurn();
    let fail: (error: Error) => void = () => {};
    pageText.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
    );
    const first = usePdfReviewStore.getState().map("build-X");
    await vi.waitFor(() => expect(pageText).toHaveBeenCalled());
    expect(usePdfReviewStore.getState().session?.phase).toBe("mapping");
    await usePdfReviewStore.getState().map("build-Y");
    fail(new Error("worker gone"));
    await first;
    expect(usePdfReviewStore.getState().session).toMatchObject({ phase: "ready", mappedBuild: "build-Y", failure: null });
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
    await vi.waitFor(() => expect(usePdfReviewStore.getState().session?.phase).toBe("compiling"));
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
    usePdfReviewStore.getState().setView("preview", false);
    await openTurn();
    expect(usePdfReviewStore.getState().session).toMatchObject({ view: "preview", split: true });
    expect(turns.agentTurnStatus).toHaveBeenCalledTimes(1);
    usePdfReviewStore.getState().close();
    expect(usePdfReviewStore.getState().session).toBeNull();
    expect(standalone.destroy).toHaveBeenCalled();
    expect(reviewBeforeDocument()).toBeNull();
  });
});

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key: string) => items.get(key) ?? null,
    key: (index: number) => [...items.keys()][index] ?? null,
    removeItem: (key: string) => {
      items.delete(key);
    },
    setItem: (key: string, value: string) => {
      items.set(key, String(value));
    },
  };
}

describe("the review view", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("starts the first review in Both, with Preview under it", async () => {
    await openTurn();
    expect(usePdfReviewStore.getState().session).toMatchObject({ view: "preview", split: true });
  });

  it("remembers the switch app wide and starts every new review from it", async () => {
    const storage = memoryStorage();
    vi.stubGlobal("localStorage", storage);
    await openTurn();
    usePdfReviewStore.getState().setView("diff");
    expect(usePdfReviewStore.getState().session).toMatchObject({ view: "diff", split: false });
    expect(storage.getItem(VIEW_KEY)).toBe("diff");
    expect(storage.getItem(SPLIT_KEY)).toBe("0");
    usePdfReviewStore.getState().close();
    await openTurn();
    expect(usePdfReviewStore.getState().session).toMatchObject({ view: "diff", split: false });
    usePdfReviewStore.getState().setView("both");
    expect(usePdfReviewStore.getState().session).toMatchObject({ view: "diff", split: true });
    usePdfReviewStore.getState().close();
    await openTurn();
    expect(usePdfReviewStore.getState().session).toMatchObject({ view: "diff", split: true });
  });

  it("goes to Preview when something else hides the changes, keeps the remembered choice, and gets it back on reopening", async () => {
    const storage = memoryStorage();
    vi.stubGlobal("localStorage", storage);
    await openTurn();
    usePdfReviewStore.getState().setView("diff");
    const before = usePdfReviewStore.getState().session;
    usePdfReviewStore.getState().setView("diff", false);
    expect(usePdfReviewStore.getState().session).toBe(before);
    usePdfReviewStore.getState().setView("preview", false);
    expect(usePdfReviewStore.getState().session).toMatchObject({ view: "preview", split: false });
    expect(storage.getItem(VIEW_KEY)).toBe("diff");
    await openTurn();
    expect(usePdfReviewStore.getState().session).toMatchObject({ view: "diff", split: false });
    expect(turns.agentTurnStatus).toHaveBeenCalledTimes(1);
    usePdfReviewStore.getState().close();
    usePdfReviewStore.getState().setView("both");
    expect(usePdfReviewStore.getState().session).toBeNull();
  });
});

describe("navigating", () => {
  it("steps through changes and to the next undecided one", async () => {
    await openTurn();
    usePdfReviewStore.getState().patch(() => ({
      phase: "ready",
      changes: ["a", "b", "c"].map((key, index) => ({ ...preview(), key, number: index + 1, unitIds: [key] }) as never),
      activeKey: "a",
      decisions: { b: "accept" },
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
    store.toggleOriginal();
    expect(usePdfReviewStore.getState().session?.showOriginal).toBe(true);
  });

  it("skips a change reverted from the chat card when it goes to the next undecided one", async () => {
    await openTurn();
    usePdfReviewStore.getState().patch(() => ({
      phase: "ready",
      changes: ["a", "b", "c"].map(
        (key, index) => ({ ...preview(), key, number: index + 1, unitIds: [key], state: key === "b" ? "undone" : "applied" }) as never,
      ),
      activeKey: "a",
      decisions: { c: "revert" },
    }));
    usePdfReviewStore.getState().step(1, true);
    expect(usePdfReviewStore.getState().session?.activeKey).toBe("c");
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
    expect(session?.afterDocument).toEqual({ bytes: new Uint8Array([9]), identity: "review:t:4" });
    expect(session?.extraPaths).toEqual(["research/r1/ledger.tsv"]);
    expect(tasks.previewResearchTaskFile).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(usePdfReviewStore.getState().session).toMatchObject({ phase: "ready", mappedBuild: "review:t:4" }));
    expect(standalone.opened).toBe(2);
    expect(ipc.pdfReviewKeepBefore).toHaveBeenCalledWith("p", { kind: "task", taskId: "t", generation: 4 }, compile.bytes);
    expect(reviewBeforeSource()).toBe("kept");
  });

  it("doesn't open a task while the saved decisions can't be read, so nothing it reverted can be applied", async () => {
    tasks.previewResearchTaskFile.mockResolvedValue({
      path: "main.tex",
      change: "modified",
      before: { text: "a", binary: false },
      after: { text: "b", binary: false },
      units: preview().units,
    });
    ipc.pdfReviewDecisions.mockRejectedValueOnce(new Error("the review decisions couldn't be read"));
    const task = { id: "t", projectId: "p", executionGeneration: 4, recordDir: "", result: { changedFiles: [{ path: "main.tex" }] } } as never;
    await usePdfReviewStore.getState().open({ kind: "task", task });
    expect(usePdfReviewStore.getState().session).toMatchObject({ phase: "failed", failure: "error", changes: [], afterDocument: null });
  });

  it("follows the files ticked in the task's Review tab, both ways", async () => {
    tasks.previewResearchTaskFile.mockImplementation(async (_id: string, path: string) => ({
      path,
      change: "modified",
      before: { text: "a", binary: path.endsWith(".png") },
      after: { text: "b", binary: path.endsWith(".png") },
      units: [],
    }));
    ipc.pdfReviewStored.mockResolvedValue({ side: "after", origin: "built", mainDocument: "main.tex", roots: [], synctex: true, size: 3 });
    const changed = ["main.tex", "intro.tex", "figures/plot.png", "research/r1/ledger.tsv", "research/r1/papers/a.pdf"];
    useTaskReviewSelection.getState().select("t:5", ["main.tex", "figures/plot.png", "research/r1/ledger.tsv"]);
    await usePdfReviewStore.getState().open({
      kind: "task",
      task: {
        id: "t",
        projectId: "p",
        executionGeneration: 5,
        recordDir: "research/r1",
        result: { changedFiles: changed.map((path) => ({ path })) },
      } as never,
    });
    expect(usePdfReviewStore.getState().session).toMatchObject({
      extraPaths: ["figures/plot.png", "research/r1/ledger.tsv"],
      skippedPaths: ["intro.tex"],
    });

    useTaskReviewSelection.getState().select("t:5", [
      "main.tex",
      "figures/plot.png",
      "research/r1/ledger.tsv",
      "research/r1/papers/a.pdf",
    ]);
    expect(usePdfReviewStore.getState().session?.extraPaths).toEqual([
      "figures/plot.png",
      "research/r1/ledger.tsv",
      "research/r1/papers/a.pdf",
    ]);

    const intro = { key: "c", path: "intro.tex", fileKey: "intro.tex", unitIds: ["u3"], whole: null, state: "proposed" };
    usePdfReviewStore.getState().patch(() => ({ changes: [intro as never], decisions: { u3: "accept" } }));
    expect(useTaskReviewSelection.getState().selections["t:5"]).toContain("intro.tex");
    expect(usePdfReviewStore.getState().session?.skippedPaths).toEqual([]);
    usePdfReviewStore.getState().close();
    useTaskReviewSelection.getState().select("t:5", []);
    expect(usePdfReviewStore.getState().session).toBeNull();
    useTaskReviewSelection.setState({ selections: {} });
  });
});

describe("after a write to the turn's files", () => {
  async function reviewed() {
    const { useTurnReviewStore } = await import("@/components/ai/turns/turn-review-store");
    await openTurn();
    await usePdfReviewStore.getState().map("build-1");
    compile.recompile.mockClear();
    ipc.synctexForwardLines.mockClear();
    return useTurnReviewStore.getState();
  }

  function undoneTurn() {
    turns.agentTurnPreview.mockResolvedValue(preview({ state: "undone", units: [{ ...preview().units[0], state: "undone" }] }));
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it("marks a change reverted from the chat card at once, and says it updates the PDF until the new build is mapped", async () => {
    const turn = await reviewed();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    compile.current = false;
    compile.recompile.mockImplementation(async () => newBuild());
    undoneTurn();
    await turn.refresh("p", "s");
    await usePdfReviewStore.getState().settled();
    let session = usePdfReviewStore.getState().session;
    expect(session?.changes[0].state).toBe("undone");
    expect(session?.updating).toBe(true);
    expect(session?.mappedBuild).toBe("build-1");
    expect(compile.recompile).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(UPDATE_DEBOUNCE_MS);
    session = usePdfReviewStore.getState().session;
    expect(compile.recompile).toHaveBeenCalledOnce();
    expect(session?.updating).toBe(true);
    expect(session?.updateFailed).toBe(false);
    expect(session?.mappedBuild).toBe("build-1");
    expect(ipc.synctexForwardLines).not.toHaveBeenCalled();
    vi.useRealTimers();
    await usePdfReviewStore.getState().map("build-2");
    expect(ipc.synctexForwardLines).toHaveBeenCalled();
    expect(usePdfReviewStore.getState().session).toMatchObject({ mappedBuild: "build-2", phase: "ready", updating: false });
    expect(usePdfReviewStore.getState().session?.changes[0].state).toBe("undone");
  });

  it("stops saying it updates the PDF when the new build can't be mapped", async () => {
    const turn = await reviewed();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    compile.current = false;
    compile.recompile.mockImplementation(async () => newBuild());
    await turn.refresh("p", "s");
    await vi.advanceTimersByTimeAsync(UPDATE_DEBOUNCE_MS);
    expect(usePdfReviewStore.getState().session?.updating).toBe(true);
    vi.useRealTimers();
    pageText.mockRejectedValue(new Error("worker gone"));
    await usePdfReviewStore.getState().map("build-2");
    expect(usePdfReviewStore.getState().session).toMatchObject({ phase: "ready", updating: false });
  });

  it("keeps saying it updates the PDF when a build mapped meanwhile was made before the last write", async () => {
    const turn = await reviewed();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    compile.current = false;
    compile.recompile.mockImplementation(async () => newBuild());
    await turn.refresh("p", "s");
    vi.useRealTimers();
    await usePdfReviewStore.getState().map("build-2");
    expect(usePdfReviewStore.getState().session).toMatchObject({ mappedBuild: "build-2", updating: true });
  });

  it("keeps saying it updates the PDF while the update compiles, through every build mapped before it finishes", async () => {
    const turn = await reviewed();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    compile.current = false;
    let finish = () => {};
    compile.recompile.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = () => {
            newBuild();
            compile.busy = true;
            resolve();
          };
        }),
    );
    await turn.refresh("p", "s");
    await vi.advanceTimersByTimeAsync(UPDATE_DEBOUNCE_MS);
    expect(compile.recompile).toHaveBeenCalledOnce();
    await usePdfReviewStore.getState().map("build-2");
    expect(usePdfReviewStore.getState().session).toMatchObject({ mappedBuild: "build-2", updating: true });
    finish();
    await vi.advanceTimersByTimeAsync(0);
    await usePdfReviewStore.getState().map("build-3");
    expect(usePdfReviewStore.getState().session).toMatchObject({ mappedBuild: "build-3", updating: true });
    compile.busy = false;
    await vi.advanceTimersByTimeAsync(100);
    expect(usePdfReviewStore.getState().session).toMatchObject({ mappedBuild: "build-3", updating: false, updateFailed: false });
  });

  it("keeps saying it updates the PDF when another compile made the new PDF, until that build is mapped", async () => {
    const turn = await reviewed();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await turn.refresh("p", "s");
    newBuild();
    await vi.advanceTimersByTimeAsync(UPDATE_DEBOUNCE_MS);
    expect(compile.recompile).not.toHaveBeenCalled();
    expect(usePdfReviewStore.getState().session).toMatchObject({ mappedBuild: "build-1", updating: true });
    await usePdfReviewStore.getState().map("build-2");
    expect(usePdfReviewStore.getState().session).toMatchObject({ mappedBuild: "build-2", updating: false });
  });

  it("keeps saying it updates the PDF when an older build finishes mapping after a newer one already holds the write", async () => {
    const turn = await reviewed();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await turn.refresh("p", "s");
    compile.checkpoint = { ...compile.checkpoint, outputRevision: 2 };
    compile.current = false;
    let release = () => {};
    turns.agentTurnPreview.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve(preview());
        }),
    );
    const older = usePdfReviewStore.getState().map("build-X");
    newBuild();
    await vi.advanceTimersByTimeAsync(UPDATE_DEBOUNCE_MS);
    expect(compile.recompile).not.toHaveBeenCalled();
    expect(usePdfReviewStore.getState().session).toMatchObject({ mappedBuild: "build-1", updating: true });
    release();
    await older;
    expect(usePdfReviewStore.getState().session).toMatchObject({ mappedBuild: "build-X", updating: true });
    await usePdfReviewStore.getState().map("build-Y");
    expect(usePdfReviewStore.getState().session).toMatchObject({ mappedBuild: "build-Y", updating: false, updateFailed: false });
  });

  it("keeps saying it updates the PDF when an older build fails to map after a newer one already holds the write", async () => {
    const turn = await reviewed();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await turn.refresh("p", "s");
    compile.checkpoint = { ...compile.checkpoint, outputRevision: 2 };
    compile.current = false;
    let release = () => {};
    turns.agentTurnPreview.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve(preview());
        }),
    );
    const older = usePdfReviewStore.getState().map("build-X");
    newBuild();
    await vi.advanceTimersByTimeAsync(UPDATE_DEBOUNCE_MS);
    pageText.mockRejectedValue(new Error("worker gone"));
    release();
    await older;
    expect(usePdfReviewStore.getState().session).toMatchObject({ phase: "ready", mappedBuild: "build-1", updating: true });
    pageText.mockImplementation(async (page: number) => runs(pages.after[page]));
    await usePdfReviewStore.getState().map("build-Y");
    expect(usePdfReviewStore.getState().session).toMatchObject({ mappedBuild: "build-Y", updating: false });
  });

  it("stops saying it updates the PDF when the new PDF was mapped before the update looked", async () => {
    const turn = await reviewed();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await turn.refresh("p", "s");
    newBuild();
    await usePdfReviewStore.getState().map("build-2");
    expect(usePdfReviewStore.getState().session).toMatchObject({ mappedBuild: "build-2", updating: true });
    await vi.advanceTimersByTimeAsync(UPDATE_DEBOUNCE_MS);
    expect(compile.recompile).not.toHaveBeenCalled();
    expect(usePdfReviewStore.getState().session).toMatchObject({ mappedBuild: "build-2", updating: false });
  });

  it("compiles once for several writes in quick succession", async () => {
    const turn = await reviewed();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    compile.current = false;
    compile.recompile.mockImplementation(async () => newBuild());
    for (let write = 0; write < 3; write += 1) {
      await turn.refresh("p", "s");
      await vi.advanceTimersByTimeAsync(UPDATE_DEBOUNCE_MS / 3);
    }
    expect(compile.recompile).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(UPDATE_DEBOUNCE_MS);
    expect(compile.recompile).toHaveBeenCalledOnce();
  });

  it("doesn't compile again when the shown PDF already has the write", async () => {
    const turn = await reviewed();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await turn.refresh("p", "s");
    await vi.advanceTimersByTimeAsync(UPDATE_DEBOUNCE_MS);
    expect(compile.recompile).not.toHaveBeenCalled();
    expect(usePdfReviewStore.getState().session).toMatchObject({ updating: false, updateFailed: false });
  });

  it("says so when the PDF couldn't be updated, until a later build is mapped", async () => {
    const turn = await reviewed();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    compile.current = false;
    compile.recompile.mockImplementation(async () => {});
    await turn.refresh("p", "s");
    await vi.advanceTimersByTimeAsync(UPDATE_DEBOUNCE_MS);
    expect(compile.recompile).toHaveBeenCalledOnce();
    expect(usePdfReviewStore.getState().session).toMatchObject({ updating: false, updateFailed: true });
    vi.useRealTimers();
    newBuild();
    await usePdfReviewStore.getState().map("build-2");
    expect(usePdfReviewStore.getState().session?.updateFailed).toBe(false);
  });

  it("keeps saying the PDF couldn't be updated while a build from before the failure maps", async () => {
    const turn = await reviewed();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    compile.current = false;
    compile.recompile.mockImplementation(async () => {});
    await turn.refresh("p", "s");
    await vi.advanceTimersByTimeAsync(UPDATE_DEBOUNCE_MS);
    expect(usePdfReviewStore.getState().session).toMatchObject({ updating: false, updateFailed: true });
    vi.useRealTimers();
    await usePdfReviewStore.getState().map("build-X");
    expect(usePdfReviewStore.getState().session).toMatchObject({ mappedBuild: "build-X", updateFailed: true });
    newBuild();
    await usePdfReviewStore.getState().map("build-2");
    expect(usePdfReviewStore.getState().session).toMatchObject({ mappedBuild: "build-2", updateFailed: false });
  });

  it("keeps a reverted new file reverted when the review maps again", async () => {
    turns.agentTurnPreview.mockResolvedValue(
      preview({ change: "added", before: null, after: "New text\n", state: "undone", units: [] }),
    );
    await openTurn();
    await usePdfReviewStore.getState().map("build-1");
    expect(usePdfReviewStore.getState().session?.changes[0]).toMatchObject({ whole: "added", state: "undone" });
    await usePdfReviewStore.getState().map("build-2");
    expect(usePdfReviewStore.getState().session?.changes[0].state).toBe("undone");
  });

  it("stops listening once the review is closed", async () => {
    const turn = await reviewed();
    usePdfReviewStore.getState().close();
    compile.current = false;
    await turn.refresh("p", "s");
    expect(usePdfReviewStore.getState().session).toBeNull();
    expect(compile.recompile).not.toHaveBeenCalled();
  });
});

describe("mapping without a viewer", () => {
  it("maps the compiled PDF once the review is ready, and each new build, from its own copy of the PDF", async () => {
    compile.applicable = true;
    await openTurn();
    const built = () => previewIdentity(compile.checkpoint as never, compile.bytes);
    await vi.waitFor(() => expect(usePdfReviewStore.getState().session).toMatchObject({ phase: "ready", mappedBuild: built() }));
    expect(usePdfReviewStore.getState().session?.changes[0]).toMatchObject({ addedText: "quick", removedText: "slow" });
    expect(reviewBeforeSource()).toBe("stored");
    newBuild();
    compile.bytes = new Uint8Array([1, 2, 3, 4]);
    for (const listener of compile.listeners) listener();
    await vi.waitFor(() => expect(usePdfReviewStore.getState().session?.mappedBuild).toBe(built()));
    expect(standalone.destroy).toHaveBeenCalledOnce();
    usePdfReviewStore.getState().close();
    await vi.waitFor(() => expect(standalone.destroy).toHaveBeenCalledTimes(3));
    expect(compile.listeners.size).toBe(0);
  });

  it("leaves a PDF of another project or main document alone", async () => {
    await openTurn();
    await Promise.resolve();
    expect(usePdfReviewStore.getState().session).toMatchObject({ phase: "waiting", mappedBuild: null });
  });
});
