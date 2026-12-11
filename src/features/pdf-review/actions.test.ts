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
const applyTask = vi.hoisted(() => vi.fn(async () => ({})));

vi.mock("@/lib/agent-turns", () => turns);
vi.mock("@/lib/pdf-review", () => review);
vi.mock("@/store/pdf-annotations", () => ({ usePdfAnnotationsStore: { getState: () => annotations.state } }));
vi.mock("@/components/ai/turns/turn-review-store", () => ({
  useTurnReviewStore: { getState: () => ({ refresh }) },
}));
vi.mock("@/store/research-tasks", () => ({ useResearchTasksStore: { getState: () => ({ applyTask }) } }));
vi.mock("@/store/files", () => ({
  useFilesStore: {
    getState: () => ({
      runExternalProjectMutation: (_projectId: string, run: (generation: number) => Promise<unknown>) => run(7),
    }),
  },
}));

import { loadNamespace } from "@/i18n";
import { answeredNotes, applyTaskReview, commentOn, decide, decideAll, reviewAnnotationInput, undoLastDecision } from "./actions";
import type { ReviewChange, ReviewFile } from "./model";
import { type ReviewSession, usePdfReviewStore } from "./store";
import { decidableAll, reviewDecisionOf, taskSelection } from "./verdict";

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
  state: "applied",
  added: 2,
  removed: 2,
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
    view: "preview",
    split: true,
    showOriginal: false,
    decisions: {},
    history: [],
    pending: null,
    mainDocument: "main.tex",
    mappedBuild: "build-1",
    afterDocument: null,
    sourceOnly: false,
    extraPaths: [],
    updating: false,
    updateFailed: false,
    ...overrides,
  };
}

function decided(decisions: Record<string, "accept" | "revert">) {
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
  annotations.state.projectId = "p";
  annotations.state.load.mockClear();
  usePdfReviewStore.setState({ session: session() });
});

describe("decide", () => {
  it("accepts a change, saves the decision and moves to the next undecided change", async () => {
    review.pdfReviewDecide.mockResolvedValue(decided({ u1: "accept" }));
    expect((await decide("u1", "accept")).value).toBe(true);
    expect(review.pdfReviewDecide).toHaveBeenCalledWith("p", { kind: "turn", snapshotId: "s" }, [{ id: "u1", decision: "accept" }]);
    const state = usePdfReviewStore.getState().session;
    expect(state?.decisions).toEqual({ u1: "accept" });
    expect(state?.activeKey).toBe("u2");
    expect(state?.history).toEqual([{ key: "u1", previous: null, next: "accept" }]);
    expect(turns.agentTurnRevertUnits).not.toHaveBeenCalled();
  });

  it("reverts a change in the file of a turn", async () => {
    turns.agentTurnRevertUnits.mockResolvedValue({ done: ["u1"], skipped: [], projectState: {} });
    review.pdfReviewDecide.mockResolvedValue(decided({ u1: "revert" }));
    expect((await decide("u1", "revert")).value).toBe(true);
    expect(turns.agentTurnRevertUnits).toHaveBeenCalledWith("p", "s", 0, ["u1"], 7);
    expect(refresh).toHaveBeenCalledWith("p", "s");
  });

  it("leaves a change alone when it was edited since the turn", async () => {
    turns.agentTurnRevertUnits.mockResolvedValue({ done: [], skipped: [{ id: "u1", reason: "edited" }], projectState: {} });
    expect(await decide("u1", "revert")).toEqual({ value: false, notices: [{ tone: "info", key: "editedSince" }] });
    expect(review.pdfReviewDecide).not.toHaveBeenCalled();
  });

  it("reports a write that failed", async () => {
    turns.agentTurnRevertUnits.mockRejectedValue(new Error("disk"));
    expect(await decide("u1", "revert")).toEqual({ value: false, notices: [{ tone: "error", key: "writeFailed" }] });
  });

  it("reapplies a reverted change when it is accepted, and the rest of a partly reverted one", async () => {
    usePdfReviewStore.setState({ session: session({ changes: [change("u1", { state: "undone" })] }) });
    turns.agentTurnRedoUnits.mockResolvedValue({ done: ["u1"], skipped: [], projectState: {} });
    review.pdfReviewDecide.mockResolvedValue(decided({ u1: "accept" }));
    expect((await decide("u1", "accept", false)).value).toBe(true);
    expect(turns.agentTurnRedoUnits).toHaveBeenCalledWith("p", "s", 0, ["u1"], 7);
    turns.agentTurnRedoUnits.mockClear();
    usePdfReviewStore.setState({
      session: session({ changes: [change("u1", { unitIds: ["u1", "u2"], state: "partial" })] }),
    });
    expect((await decide("u1", "accept", false)).value).toBe(true);
    expect(turns.agentTurnRedoUnits).toHaveBeenCalledWith("p", "s", 0, ["u1", "u2"], 7);
  });

  it("does not call a change reverted while a part of it is still in the file", async () => {
    usePdfReviewStore.setState({ session: session({ changes: [change("u1", { unitIds: ["u1", "u2"] })] }) });
    turns.agentTurnRevertUnits.mockResolvedValue({ done: ["u1"], skipped: [{ id: "u2", reason: "edited" }], projectState: {} });
    expect(await decide("u1", "revert")).toEqual({ value: false, notices: [{ tone: "info", key: "editedSince" }] });
    expect(review.pdfReviewDecide).not.toHaveBeenCalled();
  });

  it("waits for the refreshed turn before it moves on, so the next undecided change is the right one", async () => {
    let settle: () => void = () => {};
    const settled = vi.spyOn(usePdfReviewStore.getState(), "settled").mockReturnValue(
      new Promise<void>((resolve) => {
        settle = () => {
          usePdfReviewStore.getState().patch((latest) => ({
            changes: latest.changes.map((entry) => (entry.key === "u1" ? { ...entry, state: "undone" } : entry)),
          }));
          resolve();
        };
      }),
    );
    turns.agentTurnRevertUnits.mockResolvedValue({ done: ["u1"], skipped: [], projectState: {} });
    review.pdfReviewDecide.mockResolvedValue(decided({ u1: "revert" }));
    const deciding = decide("u1", "revert");
    await vi.waitFor(() => expect(settled).toHaveBeenCalled());
    expect(review.pdfReviewDecide).not.toHaveBeenCalled();
    settle();
    expect((await deciding).value).toBe(true);
    expect(usePdfReviewStore.getState().session?.activeKey).toBe("u2");
    settled.mockRestore();
  });

  it("reverts a whole new file with the file Revert", async () => {
    usePdfReviewStore.setState({
      session: session({ changes: [change("file:3", { unitIds: [], whole: "added", fileKey: "3", fileIndex: 3 })] }),
    });
    turns.agentTurnRevert.mockResolvedValue({ reverted: [3], skipped: [], projectState: {} });
    review.pdfReviewDecide.mockResolvedValue(decided({ "file:3": "revert" }));
    expect((await decide("file:3", "revert", false)).value).toBe(true);
    expect(turns.agentTurnRevert).toHaveBeenCalledWith("p", "s", [3], 7);
  });

  it("only records the decision for a task, and skips repeated or busy decisions", async () => {
    usePdfReviewStore.setState({
      session: session({ target: { kind: "task", projectId: "p", taskId: "t", generation: 1 }, decisions: { u2: "revert" } }),
    });
    review.pdfReviewDecide.mockResolvedValue(decided({ u1: "revert", u2: "revert" }));
    expect((await decide("u1", "revert", false)).value).toBe(true);
    expect(turns.agentTurnRevertUnits).not.toHaveBeenCalled();
    review.pdfReviewDecide.mockClear();
    expect((await decide("u2", "revert", false)).value).toBe(true);
    expect(review.pdfReviewDecide).not.toHaveBeenCalled();
    usePdfReviewStore.setState({ session: session({ pending: "u1" }) });
    expect((await decide("u2", "accept")).value).toBe(false);
    expect((await decide("missing", "accept")).value).toBe(false);
  });

  it("resolves a note sent to the assistant once every change it asked for is accepted", async () => {
    annotations.state.items = [
      { id: "n1", status: "sent", source: { path: "main.tex", startLine: 2, endLine: 2, excerpt: "" } },
      { id: "n2", status: "draft", source: { path: "main.tex", startLine: 2, endLine: 2, excerpt: "" } },
      { id: "n3", status: "addressed", source: { path: "main.tex", startLine: 2, endLine: 2, excerpt: "" } },
    ];
    usePdfReviewStore.setState({ session: session({ changes: [change("u1")] }) });
    review.pdfReviewDecide.mockResolvedValue(decided({ u1: "accept" }));
    await decide("u1", "accept");
    expect(annotations.state.update).toHaveBeenCalledWith(
      [
        { id: "n1", status: "resolved" },
        { id: "n3", status: "resolved" },
      ],
      { quiet: true },
    );
  });

  it("loads the notes of the reviewed project before resolving, as when the PDF is in its own window", async () => {
    annotations.state.projectId = "elsewhere";
    annotations.state.load.mockImplementationOnce(async () => {
      annotations.state.projectId = "p";
      annotations.state.items = [{ id: "n1", status: "sent", source: { path: "main.tex", startLine: 2, endLine: 2, excerpt: "" } }];
    });
    usePdfReviewStore.setState({ session: session({ changes: [change("u1")] }) });
    review.pdfReviewDecide.mockResolvedValue(decided({ u1: "accept" }));
    await decide("u1", "accept");
    expect(annotations.state.load).toHaveBeenCalledWith("p");
    expect(annotations.state.update).toHaveBeenCalledWith([{ id: "n1", status: "resolved" }], { quiet: true });
  });

  it("keeps a note with the assistant while one of its changes is not accepted", () => {
    const note = { id: "n1", status: "sent", source: { path: "main.tex", startLine: 2, endLine: 2, excerpt: "" } } as never;
    const both = session({ changes: [change("u1"), change("u2")], decisions: { u1: "accept" } });
    expect(answeredNotes(both, [note])).toEqual([]);
    expect(answeredNotes(session({ changes: [change("u1"), change("u2")], decisions: { u1: "accept", u2: "accept" } }), [note])).toEqual(["n1"]);
  });
});

describe("decideAll", () => {
  it("reverts every change of a turn that isn't reverted yet, one write per file, and leaves edited ones alone", async () => {
    usePdfReviewStore.setState({
      session: session({
        changes: [
          change("u1"),
          change("u2", { number: 2 }),
          change("u3", { number: 3, state: "edited" }),
          change("u4", { number: 4, state: "undone" }),
          change("file:3", { number: 5, unitIds: [], whole: "added", fileKey: "3", fileIndex: 3 }),
        ],
      }),
    });
    turns.agentTurnRevertUnits.mockResolvedValue({ done: ["u1", "u2"], skipped: [], projectState: {} });
    turns.agentTurnRevert.mockResolvedValue({ reverted: [3], skipped: [], projectState: {} });
    review.pdfReviewDecide.mockResolvedValue(decided({ u1: "revert", u2: "revert", "file:3": "revert" }));
    expect((await decideAll("revert")).value).toBe(3);
    expect(turns.agentTurnRevert).toHaveBeenCalledWith("p", "s", [3], 7);
    expect(turns.agentTurnRevertUnits).toHaveBeenCalledOnce();
    expect(turns.agentTurnRevertUnits).toHaveBeenCalledWith("p", "s", 0, ["u1", "u2"], 7);
    expect(review.pdfReviewDecide).toHaveBeenCalledWith("p", { kind: "turn", snapshotId: "s" }, [
      { id: "file:3", decision: "revert" },
      { id: "u1", decision: "revert" },
      { id: "u2", decision: "revert" },
    ]);
    const state = usePdfReviewStore.getState().session;
    expect(state?.history.map((event) => event.key)).toEqual(["file:3", "u1", "u2"]);
    expect(state?.pending).toBeNull();
  });

  it("accepts only the changes nobody decided, and reapplies a partly reverted one", async () => {
    const changes = [change("u1"), change("u2", { number: 2, state: "partial" }), change("u3", { number: 3 })];
    usePdfReviewStore.setState({ session: session({ changes, decisions: { u3: "accept" } }) });
    expect(decidableAll(usePdfReviewStore.getState().session as ReviewSession, "accept").map((entry) => entry.key)).toEqual(["u1", "u2"]);
    turns.agentTurnRedoUnits.mockResolvedValue({ done: ["u2"], skipped: [], projectState: {} });
    review.pdfReviewDecide.mockResolvedValue(decided({ u1: "accept", u2: "accept", u3: "accept" }));
    expect((await decideAll("accept")).value).toBe(2);
    expect(turns.agentTurnRedoUnits).toHaveBeenCalledWith("p", "s", 0, ["u2"], 7);
    expect(turns.agentTurnRevertUnits).not.toHaveBeenCalled();
  });

  it("says when a write was refused, keeps what did go through, and does nothing with nothing left or a decision running", async () => {
    turns.agentTurnRevertUnits.mockResolvedValue({ done: ["u1"], skipped: [{ id: "u2", reason: "edited" }], projectState: {} });
    review.pdfReviewDecide.mockResolvedValue(decided({ u1: "revert" }));
    expect(await decideAll("revert")).toEqual({ value: 1, notices: [{ tone: "info", key: "editedSince" }] });
    expect(review.pdfReviewDecide).toHaveBeenCalledWith("p", { kind: "turn", snapshotId: "s" }, [{ id: "u1", decision: "revert" }]);
    usePdfReviewStore.setState({ session: session({ decisions: { u1: "accept", u2: "accept" } }) });
    expect((await decideAll("accept")).value).toBe(0);
    usePdfReviewStore.setState({ session: session({ pending: "u1" }) });
    expect((await decideAll("revert")).value).toBe(0);
  });

  it("only records the decisions for a task", async () => {
    usePdfReviewStore.setState({ session: session({ target: { kind: "task", projectId: "p", taskId: "t", generation: 1 } }) });
    review.pdfReviewDecide.mockResolvedValue(decided({ u1: "revert", u2: "revert" }));
    expect((await decideAll("revert")).value).toBe(2);
    expect(turns.agentTurnRevertUnits).not.toHaveBeenCalled();
  });
});

describe("undoLastDecision", () => {
  it("takes back an accepted change", async () => {
    usePdfReviewStore.setState({
      session: session({ decisions: { u1: "accept" }, history: [{ key: "u1", previous: null, next: "accept" }] }),
    });
    review.pdfReviewDecide.mockResolvedValue(decided({}));
    expect((await undoLastDecision()).value).toBe(true);
    expect(review.pdfReviewDecide).toHaveBeenCalledWith("p", { kind: "turn", snapshotId: "s" }, [{ id: "u1", decision: null }]);
    expect(usePdfReviewStore.getState().session?.history).toEqual([]);
  });

  it("puts back an undone change in the file", async () => {
    usePdfReviewStore.setState({
      session: session({
        changes: [change("u1", { state: "undone" }), change("u2", { number: 2 })],
        decisions: { u1: "revert" },
        history: [{ key: "u1", previous: null, next: "revert" }],
      }),
    });
    turns.agentTurnRedoUnits.mockResolvedValue({ done: ["u1"], skipped: [], projectState: {} });
    review.pdfReviewDecide.mockResolvedValue(decided({}));
    expect((await undoLastDecision()).value).toBe(true);
    expect(turns.agentTurnRedoUnits).toHaveBeenCalled();
  });

  it("only forgets a revert that the chat card already put back, without a write or a toast", async () => {
    usePdfReviewStore.setState({
      session: session({ decisions: { u1: "revert" }, history: [{ key: "u1", previous: null, next: "revert" }] }),
    });
    review.pdfReviewDecide.mockResolvedValue(decided({}));
    expect(await undoLastDecision()).toEqual({ value: true, notices: [] });
    expect(turns.agentTurnRedoUnits).not.toHaveBeenCalled();
    expect(usePdfReviewStore.getState().session?.history).toEqual([]);
  });

  it("only forgets an accept that put a change back once the chat card reverted it again", async () => {
    usePdfReviewStore.setState({
      session: session({
        changes: [change("u1", { state: "undone" })],
        decisions: { u1: "accept" },
        history: [{ key: "u1", previous: "revert", next: "accept" }],
      }),
    });
    review.pdfReviewDecide.mockResolvedValue(decided({ u1: "revert" }));
    expect(await undoLastDecision()).toEqual({ value: true, notices: [] });
    expect(turns.agentTurnRevertUnits).not.toHaveBeenCalled();
  });

  it("deletes the comment it added and does nothing with no history", async () => {
    usePdfReviewStore.setState({
      session: session({ history: [{ key: "u1", previous: null, next: "comment", annotationId: "a9" }] }),
    });
    expect((await undoLastDecision()).value).toBe(true);
    expect(annotations.state.remove).toHaveBeenCalledWith(["a9"]);
    expect((await undoLastDecision()).value).toBe(false);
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
  it("applies whole files unless some of their changes were reverted", () => {
    const base = session({ target: { kind: "task", projectId: "p", taskId: "t", generation: 1 } });
    expect(taskSelection(base)).toEqual({ paths: ["main.tex"], units: {} });
    expect(taskSelection({ ...base, decisions: { u1: "revert" } })).toEqual({ paths: ["main.tex"], units: { "main.tex": ["u2"] } });
    expect(taskSelection({ ...base, decisions: { u1: "revert", u2: "revert" } })).toEqual({ paths: [], units: {} });
  });

  it("reads a mixed decision as undecided", () => {
    const mixed = session({ changes: [change("g", { unitIds: ["u1", "u2"] })], decisions: { u1: "accept", u2: "revert" } });
    expect(reviewDecisionOf(mixed, mixed.changes[0])).toBeNull();
  });
});

describe("applyTaskReview", () => {
  it("applies the task changes that weren't reverted, ends the review and says so", async () => {
    usePdfReviewStore.setState({
      session: session({ target: { kind: "task", projectId: "p", taskId: "t", generation: 1 }, decisions: { u1: "revert" }, extraPaths: ["notes/log.md"] }),
    });
    expect(await applyTaskReview()).toEqual({ value: true, notices: [{ tone: "success", key: "applied" }] });
    expect(applyTask).toHaveBeenCalledWith("t", ["main.tex", "notes/log.md"], { "main.tex": ["u2"] });
    expect(usePdfReviewStore.getState().session).toBeNull();
  });

  it("writes only what the task's Review tab ticked, leaving out an unticked document", async () => {
    applyTask.mockClear();
    usePdfReviewStore.setState({
      session: session({
        target: { kind: "task", projectId: "p", taskId: "t", generation: 1 },
        extraPaths: ["research/r/ledger.tsv"],
        skippedPaths: ["main.tex"],
      }),
    });
    expect((await applyTaskReview()).value).toBe(true);
    expect(applyTask).toHaveBeenCalledWith("t", ["research/r/ledger.tsv"], {});
  });

  it.each(["failed", "mapping"] as const)("writes nothing while the review is %s", async (phase) => {
    applyTask.mockClear();
    usePdfReviewStore.setState({ session: session({ target: { kind: "task", projectId: "p", taskId: "t", generation: 1 }, phase, changes: [] }) });
    expect(await applyTaskReview()).toEqual({ value: false, notices: [{ tone: "error", key: "applyFailed" }] });
    expect(applyTask).not.toHaveBeenCalled();
    expect(usePdfReviewStore.getState().session).not.toBeNull();
  });

  it("writes nothing when a file it could not read holds a change the reader reverted", async () => {
    applyTask.mockClear();
    const target = { kind: "task", projectId: "p", taskId: "t", generation: 1 } as const;
    usePdfReviewStore.setState({ session: session({ target, decisions: { gone: "revert" }, extraPaths: ["notes/log.md"] }) });
    expect(await applyTaskReview()).toEqual({ value: false, notices: [{ tone: "error", key: "applyFailed" }] });
    expect(applyTask).not.toHaveBeenCalled();
    usePdfReviewStore.setState({ session: session({ target, decisions: { gone: "accept" }, extraPaths: ["notes/log.md"] }) });
    expect((await applyTaskReview()).value).toBe(true);
  });

  it("keeps the review open and says it failed when the task can't be applied, and does nothing for a turn", async () => {
    usePdfReviewStore.setState({ session: session({ target: { kind: "task", projectId: "p", taskId: "t", generation: 1 } }) });
    applyTask.mockRejectedValueOnce(new Error("conflict"));
    expect(await applyTaskReview()).toEqual({ value: false, notices: [{ tone: "error", key: "applyFailed" }] });
    expect(usePdfReviewStore.getState().session).not.toBeNull();
    usePdfReviewStore.setState({ session: session() });
    applyTask.mockClear();
    expect(await applyTaskReview()).toEqual({ value: false, notices: [] });
    expect(applyTask).not.toHaveBeenCalled();
  });
});
