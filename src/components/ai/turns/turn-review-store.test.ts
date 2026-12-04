import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/agent-turns", async (original) => ({
  ...(await original<typeof import("@/lib/agent-turns")>()),
  agentTurnStatus: vi.fn(),
  agentTurnPreview: vi.fn(),
  agentTurnRevert: vi.fn(),
  agentTurnRedo: vi.fn(),
  agentTurnRevertUnits: vi.fn(),
  agentTurnRedoUnits: vi.fn(),
}));

import {
  agentTurnPreview,
  agentTurnRedo,
  agentTurnRedoUnits,
  agentTurnRevert,
  agentTurnRevertUnits,
  agentTurnStatus,
  type TurnFilePreview,
  type TurnRevertResult,
  type TurnStatus,
  type TurnUnitsResult,
} from "@/lib/agent-turns";
import type { ProjectStateChanged } from "@/lib/tauri";
import { useFilesStore } from "@/store/files";
import { changeKey, EMPTY_TURN_REVIEW, useTurnReviewStore } from "./turn-review-store";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function preview(index: number): TurnFilePreview {
  return {
    index,
    path: `f${index}.tex`,
    change: "modified",
    before: "a",
    after: "b",
    binary: false,
    tooLarge: false,
    state: "applied",
    units: [],
  };
}

function review(snapshotId = "snap") {
  return useTurnReviewStore.getState().reviews[snapshotId] ?? EMPTY_TURN_REVIEW;
}

const STATE = { projectId: "paper" } as unknown as ProjectStateChanged;
const result = (reverted: number[], skipped: TurnRevertResult["skipped"] = []): TurnRevertResult => ({
  reverted,
  skipped,
  projectState: STATE,
});

beforeEach(() => {
  vi.resetAllMocks();
  useTurnReviewStore.getState().reset();
  vi.mocked(agentTurnStatus).mockResolvedValue({ expired: false, files: [] });
  useFilesStore.setState({
    runExternalProjectMutation: (async (_projectId: string, action: (generation: number) => Promise<unknown>) =>
      action(3)) as never,
  });
});

describe("turn review previews", () => {
  it("loads a diff once, closes it on a second toggle, and reuses it when reopened", async () => {
    vi.mocked(agentTurnPreview).mockResolvedValue(preview(0));
    const store = useTurnReviewStore.getState();

    await store.togglePreview("paper", "snap", 0);
    expect(review().open).toBe(0);
    expect(review().previews[0]).toEqual(preview(0));
    await store.togglePreview("paper", "snap", 0);
    expect(review().open).toBeNull();
    await store.togglePreview("paper", "snap", 0);

    expect(review().open).toBe(0);
    expect(agentTurnPreview).toHaveBeenCalledTimes(1);
  });

  it("does not load the same diff twice while the first load is running", async () => {
    const first = deferred<TurnFilePreview>();
    vi.mocked(agentTurnPreview).mockReturnValueOnce(first.promise);
    const store = useTurnReviewStore.getState();

    const loading = store.togglePreview("paper", "snap", 0);
    await store.togglePreview("paper", "snap", 0);
    await store.togglePreview("paper", "snap", 0);
    first.resolve(preview(0));
    await loading;

    expect(agentTurnPreview).toHaveBeenCalledTimes(1);
    expect(review().loadingPreview).toBeNull();
  });

  it("keeps the newer file loading and quiet when an older load settles", async () => {
    const first = deferred<TurnFilePreview>();
    const second = deferred<TurnFilePreview>();
    vi.mocked(agentTurnPreview).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const store = useTurnReviewStore.getState();

    const one = store.togglePreview("paper", "snap", 0);
    const two = store.togglePreview("paper", "snap", 1);
    first.reject(new Error("blob missing"));
    await one;

    expect(review().previewFailed).toBeNull();
    expect(review().loadingPreview).toBe(1);
    second.resolve(preview(1));
    await two;
    expect(review().loadingPreview).toBeNull();
  });

  it("keeps the newer file loading when an older load succeeds", async () => {
    const first = deferred<TurnFilePreview>();
    vi.mocked(agentTurnPreview).mockReturnValueOnce(first.promise).mockReturnValueOnce(new Promise(() => {}));
    const store = useTurnReviewStore.getState();

    const one = store.togglePreview("paper", "snap", 0);
    void store.togglePreview("paper", "snap", 1);
    first.resolve(preview(0));
    await one;

    expect(review().previews[0]).toEqual(preview(0));
    expect(review().loadingPreview).toBe(1);
  });
});

describe("turn review status", () => {
  it("shares a running status read and skips a read it already has", async () => {
    const pending = deferred<TurnStatus>();
    vi.mocked(agentTurnStatus).mockReturnValueOnce(pending.promise);
    const store = useTurnReviewStore.getState();

    const first = store.loadStatus("paper", "snap");
    const second = store.loadStatus("paper", "snap");
    expect(second).toBe(first);
    pending.resolve({ expired: true, files: [{ index: 2, state: "undone" }] });
    await first;
    await store.loadStatus("paper", "snap");

    expect(agentTurnStatus).toHaveBeenCalledTimes(1);
    expect(review()).toMatchObject({ expired: true, states: { 2: "undone" } });
  });

  it("keeps the row states when the status cannot be read", async () => {
    vi.mocked(agentTurnStatus).mockRejectedValue(new Error("gone"));

    await useTurnReviewStore.getState().loadStatus("paper", "snap");

    expect(review().states).toEqual({});
  });
});

describe("turn review actions", () => {
  it("ignores a second action while one is pending", async () => {
    const pending = deferred<TurnRevertResult>();
    vi.mocked(agentTurnRevert).mockReturnValueOnce(pending.promise);
    const store = useTurnReviewStore.getState();

    const first = store.run("paper", "snap", "undo", [0], 0);
    await store.run("paper", "snap", "undo", [1], 1);
    pending.resolve(result([0]));
    await first;

    expect(agentTurnRevert).toHaveBeenCalledExactlyOnceWith("paper", "snap", [0], 3);
  });

  it("marks the turn expired when the backend says its copy is gone", async () => {
    vi.mocked(agentTurnRedo).mockResolvedValue(result([1], [{ index: 0, reason: "expired" }, { index: 2, reason: "edited" }]));
    vi.mocked(agentTurnStatus).mockRejectedValue(new Error("offline"));

    await useTurnReviewStore.getState().run("paper", "snap", "redo", null, "all");

    expect(review()).toMatchObject({
      expired: true,
      pending: null,
      states: { 1: "applied", 2: "edited" },
      outcome: { action: "redo", done: 1, edited: true, failedWrites: false, failed: false },
    });
    expect(agentTurnStatus).toHaveBeenCalledWith("paper", "snap");
  });
});

describe("turn review changes inside a file", () => {
  const units = (done: string[], skipped: TurnUnitsResult["skipped"] = []): TurnUnitsResult => ({
    done,
    skipped,
    projectState: STATE,
  });

  it("undoes one change, reports it, and reloads the open diff and the file states", async () => {
    vi.mocked(agentTurnPreview).mockResolvedValueOnce(preview(0)).mockResolvedValueOnce({ ...preview(0), state: "partial" });
    vi.mocked(agentTurnRevertUnits).mockResolvedValue(units(["a1"]));
    vi.mocked(agentTurnStatus).mockResolvedValue({ expired: false, files: [{ index: 0, state: "partial" }] });
    const store = useTurnReviewStore.getState();
    await store.togglePreview("paper", "snap", 0);

    await store.runChange("paper", "snap", "undo", 0, "a1");

    expect(agentTurnRevertUnits).toHaveBeenCalledExactlyOnceWith("paper", "snap", 0, ["a1"], 3);
    expect(review()).toMatchObject({
      pending: null,
      states: { 0: "partial" },
      outcome: { action: "undo", scope: "changes", done: 1, edited: false, failedWrites: false, failed: false },
    });
    expect(review().previews[0].state).toBe("partial");
    expect(agentTurnPreview).toHaveBeenCalledTimes(2);
  });

  it("redoes a change and flags one that was edited or could not be written", async () => {
    vi.mocked(agentTurnRedoUnits).mockResolvedValue(
      units([], [{ id: "b2", reason: "edited" }, { id: "c3", reason: "write_failed" }]),
    );

    await useTurnReviewStore.getState().runChange("paper", "snap", "redo", 1, "b2");

    expect(agentTurnRedoUnits).toHaveBeenCalledWith("paper", "snap", 1, ["b2"], 3);
    expect(review().outcome).toEqual({
      action: "redo",
      scope: "changes",
      done: 0,
      edited: true,
      failedWrites: true,
      failed: false,
    });
  });

  it("holds other actions while a change is being undone and reports a failure", async () => {
    const pending = deferred<TurnUnitsResult>();
    vi.mocked(agentTurnRevertUnits).mockReturnValueOnce(pending.promise);
    const store = useTurnReviewStore.getState();

    const first = store.runChange("paper", "snap", "undo", 0, "a1");
    expect(review().pending).toBe(changeKey(0, "a1"));
    await store.run("paper", "snap", "undo", null, "all");
    await store.runChange("paper", "snap", "undo", 0, "b2");
    pending.reject(new Error("disk full"));
    await first;

    expect(agentTurnRevert).not.toHaveBeenCalled();
    expect(agentTurnRevertUnits).toHaveBeenCalledTimes(1);
    expect(review()).toMatchObject({
      pending: null,
      outcome: { action: "undo", scope: "changes", done: 0, failed: true },
    });
  });

  it("drops cached diffs after a file action and keeps the open one when it cannot reload", async () => {
    vi.mocked(agentTurnPreview)
      .mockResolvedValueOnce(preview(0))
      .mockResolvedValueOnce(preview(1))
      .mockRejectedValueOnce(new Error("gone"));
    vi.mocked(agentTurnRevert).mockResolvedValue(result([0, 1]));
    const store = useTurnReviewStore.getState();
    await store.togglePreview("paper", "snap", 0);
    await store.togglePreview("paper", "snap", 1);

    await store.run("paper", "snap", "undo", null, "all");

    expect(Object.keys(review().previews)).toEqual(["1"]);
    expect(review().previews[1]).toEqual(preview(1));
    expect(review().outcome).toMatchObject({ scope: "files", done: 2 });

    await store.togglePreview("paper", "snap", 1);
    vi.mocked(agentTurnPreview).mockClear();
    await store.run("paper", "snap", "redo", null, "all");
    expect(review().previews).toEqual({});
    expect(agentTurnPreview).not.toHaveBeenCalled();
  });
});
