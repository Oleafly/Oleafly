import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/agent-turns", async (original) => ({
  ...(await original<typeof import("@/lib/agent-turns")>()),
  agentTurnStatus: vi.fn(),
  agentTurnRevert: vi.fn(),
  agentTurnRedo: vi.fn(),
  agentTurnRevertUnits: vi.fn(),
  agentTurnRedoUnits: vi.fn(),
}));

import {
  agentTurnRedo,
  agentTurnRedoUnits,
  agentTurnRevert,
  agentTurnRevertUnits,
  agentTurnStatus,
  type TurnRevertResult,
  type TurnStatus,
  type TurnUnitsResult,
} from "@/lib/agent-turns";
import type { ProjectStateChanged } from "@/lib/tauri";
import { useFilesStore } from "@/store/files";
import { changeKey, EMPTY_TURN_REVIEW, type TurnRun, useTurnReviewStore } from "./turn-review-store";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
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
const revert: TurnRun = { projectId: "paper", snapshotId: "snap", action: "undo", origin: "card" };
const reapply: TurnRun = { ...revert, action: "redo" };

beforeEach(() => {
  vi.resetAllMocks();
  useTurnReviewStore.getState().reset();
  vi.mocked(agentTurnStatus).mockResolvedValue({ expired: false, files: [] });
  useFilesStore.setState({
    runExternalProjectMutation: (async (_projectId: string, action: (generation: number) => Promise<unknown>) =>
      action(3)) as never,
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

  it("keeps the newest status when an older read answers last", async () => {
    const older = deferred<TurnStatus>();
    const newer = deferred<TurnStatus>();
    vi.mocked(agentTurnStatus).mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    const store = useTurnReviewStore.getState();

    const first = store.loadStatus("paper", "snap", true);
    const second = store.loadStatus("paper", "snap", true);
    newer.resolve({ expired: false, files: [{ index: 0, state: "undone" }] });
    await second;
    older.resolve({ expired: true, files: [{ index: 0, state: "applied", accepted: true }] });
    await first;

    expect(review()).toMatchObject({ expired: false, states: { 0: "undone" }, accepted: { 0: false } });
  });

  it("keeps a revert when a read that started before it answers after the read that followed it", async () => {
    const mounted = deferred<TurnStatus>();
    vi.mocked(agentTurnStatus)
      .mockReturnValueOnce(mounted.promise)
      .mockResolvedValueOnce({ expired: false, files: [{ index: 0, state: "undone" }] });
    vi.mocked(agentTurnRevert).mockResolvedValue(result([0]));
    const store = useTurnReviewStore.getState();

    const mount = store.loadStatus("paper", "snap", true);
    await store.run(revert, [0], 0);
    mounted.resolve({ expired: false, files: [{ index: 0, state: "applied" }] });
    await mount;

    expect(review().states).toEqual({ 0: "undone" });
    await store.loadStatus("paper", "snap");
    expect(agentTurnStatus).toHaveBeenCalledTimes(2);
  });

  it("keeps the row states when the status cannot be read", async () => {
    vi.mocked(agentTurnStatus).mockRejectedValue(new Error("gone"));

    await useTurnReviewStore.getState().loadStatus("paper", "snap");

    expect(review().states).toEqual({});
  });

  it("records the files whose every change was accepted in Review on PDF", async () => {
    vi.mocked(agentTurnStatus).mockResolvedValue({
      expired: false,
      files: [
        { index: 0, state: "applied", accepted: true },
        { index: 1, state: "applied" },
      ],
    });

    await useTurnReviewStore.getState().loadStatus("paper", "snap");

    expect(review().accepted).toEqual({ 0: true, 1: false });
  });

  it("remembers whether the file list is open", () => {
    expect(review().listOpen).toBeNull();
    useTurnReviewStore.getState().setListOpen("snap", false);
    expect(review().listOpen).toBe(false);
    useTurnReviewStore.getState().setListOpen("snap", true);
    expect(review().listOpen).toBe(true);
  });
});

describe("turn review actions", () => {
  it("ignores a second action while one is pending", async () => {
    const pending = deferred<TurnRevertResult>();
    vi.mocked(agentTurnRevert).mockReturnValueOnce(pending.promise);
    const store = useTurnReviewStore.getState();

    const first = store.run(revert, [0], 0);
    await store.run(revert, [1], 1);
    pending.resolve(result([0]));
    await first;

    expect(agentTurnRevert).toHaveBeenCalledExactlyOnceWith("paper", "snap", [0], 3);
  });

  it("marks the turn expired when the backend says its copy is gone", async () => {
    vi.mocked(agentTurnRedo).mockResolvedValue(result([1], [{ index: 0, reason: "expired" }, { index: 2, reason: "edited" }]));
    vi.mocked(agentTurnStatus).mockRejectedValue(new Error("offline"));

    await useTurnReviewStore.getState().run(reapply, null, "all");

    expect(review()).toMatchObject({
      expired: true,
      pending: null,
      states: { 1: "applied", 2: "edited" },
      outcome: { action: "redo", origin: "card", done: 1, edited: true, failedWrites: false, failed: false },
    });
    expect(agentTurnStatus).toHaveBeenCalledWith("paper", "snap");
  });

  it("bumps the revision after every write, failed or not, so other surfaces refresh", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValueOnce(result([0])).mockRejectedValueOnce(new Error("disk"));
    const store = useTurnReviewStore.getState();

    await store.run(revert, [0], 0);
    expect(review().revision).toBe(1);
    await store.run(revert, [0], 0);
    expect(review()).toMatchObject({ revision: 2, outcome: { failed: true, origin: "card" } });
    await store.refresh("paper", "snap");
    expect(review().revision).toBe(3);
    expect(agentTurnStatus).toHaveBeenCalledTimes(3);
  });
});

describe("turn review changes inside a file", () => {
  const units = (done: string[], skipped: TurnUnitsResult["skipped"] = []): TurnUnitsResult => ({
    done,
    skipped,
    projectState: STATE,
  });
  const fromDiff: TurnRun = { ...revert, origin: "diff" };

  it("reverts one change, reports it to the diff tab, and reloads the file states", async () => {
    vi.mocked(agentTurnRevertUnits).mockResolvedValue(units(["a1"]));
    vi.mocked(agentTurnStatus).mockResolvedValue({ expired: false, files: [{ index: 0, state: "partial" }] });

    await useTurnReviewStore.getState().runChange(fromDiff, 0, "a1");

    expect(agentTurnRevertUnits).toHaveBeenCalledExactlyOnceWith("paper", "snap", 0, ["a1"], 3);
    expect(review()).toMatchObject({
      pending: null,
      states: { 0: "partial" },
      revision: 1,
      outcome: { action: "undo", scope: "changes", origin: "diff", done: 1, edited: false, failedWrites: false, failed: false },
    });
  });

  it("reapplies a change and flags one that was edited or could not be written", async () => {
    vi.mocked(agentTurnRedoUnits).mockResolvedValue(
      units([], [{ id: "b2", reason: "edited" }, { id: "c3", reason: "write_failed" }]),
    );

    await useTurnReviewStore.getState().runChange({ ...fromDiff, action: "redo" }, 1, "b2");

    expect(agentTurnRedoUnits).toHaveBeenCalledWith("paper", "snap", 1, ["b2"], 3);
    expect(review().outcome).toEqual({
      action: "redo",
      scope: "changes",
      origin: "diff",
      done: 0,
      edited: true,
      failedWrites: true,
      failed: false,
    });
  });

  it("holds other actions while a change is being reverted and reports a failure", async () => {
    const pending = deferred<TurnUnitsResult>();
    vi.mocked(agentTurnRevertUnits).mockReturnValueOnce(pending.promise);
    const store = useTurnReviewStore.getState();

    const first = store.runChange(fromDiff, 0, "a1");
    expect(review().pending).toBe(changeKey(0, "a1"));
    await store.run(revert, null, "all");
    await store.runChange(fromDiff, 0, "b2");
    pending.reject(new Error("disk full"));
    await first;

    expect(agentTurnRevert).not.toHaveBeenCalled();
    expect(agentTurnRevertUnits).toHaveBeenCalledTimes(1);
    expect(review()).toMatchObject({
      pending: null,
      outcome: { action: "undo", scope: "changes", origin: "diff", done: 0, failed: true },
    });
  });
});
