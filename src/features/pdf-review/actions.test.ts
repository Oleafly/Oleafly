import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const turns = vi.hoisted(() => ({
  agentTurnRevert: vi.fn(),
  agentTurnRedo: vi.fn(),
  agentTurnRevertUnits: vi.fn(),
  agentTurnRedoUnits: vi.fn(),
}));
const review = vi.hoisted(() => ({ pdfReviewDecide: vi.fn() }));
const annotations = vi.hoisted(() => ({
  state: {
    projectId: "p",
    loaded: true,
    items: [] as unknown[],
    error: null as string | null,
    load: vi.fn(async () => {}),
    add: vi.fn(),
    remove: vi.fn(async () => true),
    update: vi.fn(async () => true),
  },
}));
const refresh = vi.hoisted(() => vi.fn(async () => {}));
const toast = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn(), success: vi.fn() }));

vi.mock("@/lib/agent-turns", () => turns);
vi.mock("@/lib/pdf-review", () => review);
vi.mock("@/store/pdf-annotations", () => ({ usePdfAnnotationsStore: { getState: () => annotations.state } }));
vi.mock("@/components/ai/turns/turn-review-store", () => ({
  useTurnReviewStore: { getState: () => ({ refresh }) },
}));
vi.mock("@/store/files", () => ({
  useFilesStore: {
    getState: () => ({
      runExternalProjectMutation: (_projectId: string, run: (generation: number) => Promise<unknown>) => run(7),
    }),
  },
}));
vi.mock("@/lib/toast", () => ({ toast, notifyError: vi.fn() }));

import { loadNamespace } from "@/i18n";
import { commentOn, decide, reviewAnnotationInput, reviewDecisionOf, taskSelection, undoLastDecision } from "./actions";
import type { ReviewChange, ReviewFile } from "./model";
import { type ReviewSession, usePdfReviewStore } from "./store";

function change(key: string, overrides: Partial<ReviewChange> = {}): ReviewChange {
  return {
    key,
    number: 1,
    fileKey: "0",
    fileIndex: 0,
    path: "main.tex",
    unitIds: [key],
    whole: null,
    afterLines: [2, 2],
    beforeLines: [2, 2],
    afterBoxes: [{ page: 1, x: 0, y: 0, width: 10, height: 10 }],
    beforeBoxes: [],
    afterWords: [],
    beforeWords: [],
    removedAt: [],
    addedText: "new words",
    removedText: "old words",
    beforeSource: "old",
    afterSource: "new",
    state: "applied",
    noWordDifference: false,
    page: 1,
    y: 0,
    ...overrides,
  };
}

const file: ReviewFile = {
  key: "0",
  index: 0,
  path: "main.tex",
  change: "modified",
  units: [
    { id: "u1", kind: "text", fromA: 0, toA: 1, fromB: 0, toB: 1, line: 1, beforeLines: [1, 1], afterLines: [1, 1], currentLines: [1, 1], state: "applied" },
    { id: "u2", kind: "text", fromA: 2, toA: 3, fromB: 2, toB: 3, line: 2, beforeLines: [2, 2], afterLines: [2, 2], currentLines: [2, 2], state: "applied" },
  ],
  before: "a\nb\n",
  after: "A\nB\n",
};

function session(overrides: Partial<ReviewSession> = {}): ReviewSession {
  return {
    id: 1,
    target: { kind: "turn", projectId: "p", snapshotId: "s", conversation: null },
    phase: "ready",
    failure: null,
    beforeMissing: false,
    buildLog: "",
    files: [file],
    changes: [change("u1", { number: 1 }), change("u2", { number: 2, page: 2 })],
    elsewhere: [],
    elsewhereState: "done",
    activeKey: "u1",
    panelOpen: true,
    showBefore: false,
    decisions: {},
    history: [],
    pending: null,
    mainDocument: "main.tex",
    mappedBuild: "build-1",
    afterDocument: null,
    sourceOnly: false,
    extraPaths: [],
    ...overrides,
  };
}

function decided(decisions: Record<string, "keep" | "undo">) {
  return { version: 1, decisions: Object.fromEntries(Object.entries(decisions).map(([id, decision]) => [id, { decision, at: 1 }])) };
}

beforeAll(async () => {
  await loadNamespace("annotations");
});

beforeEach(() => {
  for (const mock of Object.values(turns)) mock.mockReset();
  review.pdfReviewDecide.mockReset();
  annotations.state.add.mockReset();
  annotations.state.remove.mockClear();
  annotations.state.update.mockClear();
  annotations.state.items = [];
  toast.info.mockClear();
  toast.error.mockClear();
  usePdfReviewStore.setState({ session: session() });
});

describe("decide", () => {
  it("keeps a change, saves the decision and moves to the next undecided change", async () => {
    review.pdfReviewDecide.mockResolvedValue(decided({ u1: "keep" }));
    expect(await decide("u1", "keep")).toBe(true);
    expect(review.pdfReviewDecide).toHaveBeenCalledWith("p", { kind: "turn", snapshotId: "s" }, [{ id: "u1", decision: "keep" }]);
    const state = usePdfReviewStore.getState().session;
    expect(state?.decisions).toEqual({ u1: "keep" });
    expect(state?.activeKey).toBe("u2");
    expect(state?.history).toEqual([{ key: "u1", previous: null, next: "keep" }]);
    expect(turns.agentTurnRevertUnits).not.toHaveBeenCalled();
  });

  it("undoes a change in the file of a turn", async () => {
    turns.agentTurnRevertUnits.mockResolvedValue({ done: ["u1"], skipped: [], projectState: {} });
    review.pdfReviewDecide.mockResolvedValue(decided({ u1: "undo" }));
    expect(await decide("u1", "undo")).toBe(true);
    expect(turns.agentTurnRevertUnits).toHaveBeenCalledWith("p", "s", 0, ["u1"], 7);
    expect(refresh).toHaveBeenCalledWith("p", "s");
  });

  it("leaves a change alone when it was edited since the turn", async () => {
    turns.agentTurnRevertUnits.mockResolvedValue({ done: [], skipped: [{ id: "u1", reason: "edited" }], projectState: {} });
    expect(await decide("u1", "undo")).toBe(false);
    expect(review.pdfReviewDecide).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalled();
  });

  it("reports a write that failed", async () => {
    turns.agentTurnRevertUnits.mockRejectedValue(new Error("disk"));
    expect(await decide("u1", "undo")).toBe(false);
    expect(toast.error).toHaveBeenCalled();
  });

  it("redoes an undone change when it is kept", async () => {
    usePdfReviewStore.setState({ session: session({ changes: [change("u1", { state: "undone" })] }) });
    turns.agentTurnRedoUnits.mockResolvedValue({ done: ["u1"], skipped: [], projectState: {} });
    review.pdfReviewDecide.mockResolvedValue(decided({ u1: "keep" }));
    expect(await decide("u1", "keep", false)).toBe(true);
    expect(turns.agentTurnRedoUnits).toHaveBeenCalledWith("p", "s", 0, ["u1"], 7);
  });

  it("undoes a whole new file with the file Undo", async () => {
    usePdfReviewStore.setState({
      session: session({ changes: [change("file:3", { unitIds: [], whole: "added", fileKey: "3", fileIndex: 3 })] }),
    });
    turns.agentTurnRevert.mockResolvedValue({ reverted: [3], skipped: [], projectState: {} });
    review.pdfReviewDecide.mockResolvedValue(decided({ "file:3": "undo" }));
    expect(await decide("file:3", "undo", false)).toBe(true);
    expect(turns.agentTurnRevert).toHaveBeenCalledWith("p", "s", [3], 7);
  });

  it("only records the decision for a task, and skips repeated or busy decisions", async () => {
    usePdfReviewStore.setState({
      session: session({ target: { kind: "task", projectId: "p", taskId: "t", generation: 1 }, decisions: { u2: "undo" } }),
    });
    review.pdfReviewDecide.mockResolvedValue(decided({ u1: "undo", u2: "undo" }));
    expect(await decide("u1", "undo", false)).toBe(true);
    expect(turns.agentTurnRevertUnits).not.toHaveBeenCalled();
    review.pdfReviewDecide.mockClear();
    expect(await decide("u2", "undo", false)).toBe(true);
    expect(review.pdfReviewDecide).not.toHaveBeenCalled();
    usePdfReviewStore.setState({ session: session({ pending: "u1" }) });
    expect(await decide("u2", "keep")).toBe(false);
    expect(await decide("missing", "keep")).toBe(false);
  });

  it("marks a sent note addressed once all its changes are kept", async () => {
    annotations.state.items = [
      { id: "n1", status: "sent", source: { path: "main.tex", startLine: 2, endLine: 2, excerpt: "" } },
      { id: "n2", status: "draft", source: { path: "main.tex", startLine: 2, endLine: 2, excerpt: "" } },
    ];
    usePdfReviewStore.setState({ session: session({ changes: [change("u1")] }) });
    review.pdfReviewDecide.mockResolvedValue(decided({ u1: "keep" }));
    await decide("u1", "keep");
    expect(annotations.state.update).toHaveBeenCalledWith([{ id: "n1", status: "addressed" }], { quiet: true });
  });
});

describe("undoLastDecision", () => {
  it("takes back a kept change", async () => {
    usePdfReviewStore.setState({
      session: session({ decisions: { u1: "keep" }, history: [{ key: "u1", previous: null, next: "keep" }] }),
    });
    review.pdfReviewDecide.mockResolvedValue(decided({}));
    expect(await undoLastDecision()).toBe(true);
    expect(review.pdfReviewDecide).toHaveBeenCalledWith("p", { kind: "turn", snapshotId: "s" }, [{ id: "u1", decision: null }]);
    expect(usePdfReviewStore.getState().session?.history).toEqual([]);
  });

  it("puts back an undone change in the file", async () => {
    usePdfReviewStore.setState({
      session: session({ decisions: { u1: "undo" }, history: [{ key: "u1", previous: null, next: "undo" }] }),
    });
    turns.agentTurnRedoUnits.mockResolvedValue({ done: ["u1"], skipped: [], projectState: {} });
    review.pdfReviewDecide.mockResolvedValue(decided({}));
    expect(await undoLastDecision()).toBe(true);
    expect(turns.agentTurnRedoUnits).toHaveBeenCalled();
  });

  it("deletes the comment it added and does nothing with no history", async () => {
    usePdfReviewStore.setState({
      session: session({ history: [{ key: "u1", previous: null, next: "comment", annotationId: "a9" }] }),
    });
    expect(await undoLastDecision()).toBe(true);
    expect(annotations.state.remove).toHaveBeenCalledWith(["a9"]);
    expect(await undoLastDecision()).toBe(false);
  });
});

describe("comments", () => {
  it("adds a review annotation pinned to the after lines of a turn change", async () => {
    annotations.state.add.mockResolvedValue({ id: "a1" });
    const added = await commentOn("u1", "  Too strong a claim  ");
    expect(added).toEqual({ id: "a1" });
    expect(annotations.state.add).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "comment",
        comment: "Too strong a claim",
        origin: "review",
        build: "build-1",
        source: { path: "main.tex", startLine: 2, endLine: 2, excerpt: "B" },
        quote: { text: "new words", before: "", after: "" },
      }),
    );
    expect(usePdfReviewStore.getState().session?.history.at(-1)).toMatchObject({ next: "comment", annotationId: "a1" });
  });

  it("ignores empty comments and throws when saving fails", async () => {
    expect(await commentOn("u1", "  ")).toBeNull();
    annotations.state.add.mockResolvedValue(null);
    annotations.state.error = "disk full";
    await expect(commentOn("u1", "x")).rejects.toThrow("disk full");
  });

  it("pins a task comment to the current file, with no boxes", () => {
    const input = reviewAnnotationInput(
      session({ target: { kind: "task", projectId: "p", taskId: "t", generation: 1 } }),
      change("u1", { beforeLines: [1, 1] }),
      "Note",
    );
    expect(input.source).toEqual({ path: "main.tex", startLine: 1, endLine: 1, excerpt: "a" });
    expect(input.boxes).toEqual([]);
    expect(input.build).toBeNull();
  });
});

describe("task selection", () => {
  it("applies whole files unless some of their changes were undone", () => {
    const base = session({ target: { kind: "task", projectId: "p", taskId: "t", generation: 1 } });
    expect(taskSelection(base)).toEqual({ paths: ["main.tex"], units: {} });
    expect(taskSelection({ ...base, decisions: { u1: "undo" } })).toEqual({ paths: ["main.tex"], units: { "main.tex": ["u2"] } });
    expect(taskSelection({ ...base, decisions: { u1: "undo", u2: "undo" } })).toEqual({ paths: [], units: {} });
  });

  it("reads a mixed decision as undecided", () => {
    const mixed = session({ changes: [change("g", { unitIds: ["u1", "u2"] })], decisions: { u1: "keep", u2: "undo" } });
    expect(reviewDecisionOf(mixed, mixed.changes[0])).toBeNull();
  });
});
