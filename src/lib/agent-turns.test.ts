import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import {
  agentTurnBegin,
  agentTurnFinish,
  agentTurnPreview,
  agentTurnRedo,
  agentTurnRedoUnits,
  agentTurnRevert,
  agentTurnRevertUnits,
  agentTurnStatus,
  turnChangesFrom,
} from "./agent-turns";

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

describe("turn commands", () => {
  it("asks the backend to start, finish, preview, undo and redo a turn's files", async () => {
    vi.mocked(invoke).mockResolvedValue({});
    await agentTurnBegin("paper", "Fix the intro");
    await agentTurnFinish("paper", "snap");
    await agentTurnFinish("paper", "snap", ["main.tex"]);
    await agentTurnPreview("paper", "snap", 3);
    await agentTurnRevert("paper", "snap", [0, 2], 7);
    await agentTurnRedo("paper", "snap", null, 8);
    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["agent_turn_begin", { projectId: "paper", label: "Fix the intro" }],
      ["agent_turn_finish", { projectId: "paper", snapshotId: "snap", toolPaths: null }],
      ["agent_turn_finish", { projectId: "paper", snapshotId: "snap", toolPaths: ["main.tex"] }],
      ["agent_turn_preview", { projectId: "paper", snapshotId: "snap", index: 3 }],
      ["agent_turn_revert", { projectId: "paper", snapshotId: "snap", indices: [0, 2], expectedGeneration: 7 }],
      ["agent_turn_redo", { projectId: "paper", snapshotId: "snap", indices: null, expectedGeneration: 8 }],
    ]);
  });
});

describe("agentTurnStatus", () => {
  it("reads each file's state and whether Review on PDF accepted all of it", async () => {
    const status = {
      expired: false,
      files: [
        { index: 0, state: "applied", accepted: true },
        { index: 1, state: "partial", accepted: false },
      ],
    };
    vi.mocked(invoke).mockResolvedValue(status);
    await expect(agentTurnStatus("paper", "snap")).resolves.toEqual(status);
    expect(invoke).toHaveBeenLastCalledWith("agent_turn_status", { projectId: "paper", snapshotId: "snap" });
  });
});

describe("changes inside a file", () => {
  it("asks the backend to undo or redo the named changes of one file", async () => {
    vi.mocked(invoke).mockResolvedValue({ done: ["a1"], skipped: [], projectState: {} });
    await agentTurnRevertUnits("paper", "snap", 2, ["a1"], 9);
    await agentTurnRedoUnits("paper", "snap", 2, ["b2"], 10);
    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["agent_turn_revert_units", { projectId: "paper", snapshotId: "snap", index: 2, ids: ["a1"], expectedGeneration: 9 }],
      ["agent_turn_redo_units", { projectId: "paper", snapshotId: "snap", index: 2, ids: ["b2"], expectedGeneration: 10 }],
    ]);
  });
});

describe("turnChangesFrom", () => {
  it("reads the turn_changes event payload the runtime emits", () => {
    const parsed = turnChangesFrom({
      turnId: "turn-1",
      snapshotId: "snap-1",
      files: [
        {
          index: 0, path: "main.tex", change: "modified", beforeSize: 10, afterSize: 12,
          added: 2, removed: 1, alsoEditedHere: false, build: false,
        },
      ],
      moreFiles: 3,
      skipped: [{ path: "data.bin", reason: "too_large" }],
      overlapped: true,
      unavailable: null,
    });
    expect(parsed).toEqual({
      snapshotId: "snap-1",
      files: [
        {
          index: 0, path: "main.tex", change: "modified", beforeSize: 10, afterSize: 12,
          added: 2, removed: 1, alsoEditedHere: false, build: false,
        },
      ],
      moreFiles: 3,
      skipped: [{ path: "data.bin", reason: "too_large" }],
      overlapped: true,
      unavailable: null,
    });
  });

  it("drops malformed file rows and fills safe defaults", () => {
    const parsed = turnChangesFrom({
      files: [
        { index: 4, path: "refs.bib", change: "added" },
        { index: "x", path: "bad.tex", change: "modified" },
        { index: 5, path: "", change: "modified" },
        { index: 6, path: "odd.tex", change: "renamed" },
      ],
      unavailable: "too_large",
    });
    expect(parsed).toEqual({
      snapshotId: null,
      files: [
        {
          index: 4, path: "refs.bib", change: "added", beforeSize: null, afterSize: null,
          added: null, removed: null, alsoEditedHere: false, build: false,
        },
      ],
      moreFiles: 0,
      skipped: [],
      overlapped: false,
      unavailable: "too_large",
    });
  });

  it("returns null for anything that is not an object", () => {
    expect(turnChangesFrom(null)).toBeNull();
    expect(turnChangesFrom("changes")).toBeNull();
    expect(turnChangesFrom([])).toBeNull();
  });

  it("ignores an unknown unavailable code", () => {
    expect(turnChangesFrom({ files: [], unavailable: "melted" })?.unavailable).toBe("error");
  });

  it("reads a payload without file rows and keeps only the skipped files it can name", () => {
    expect(
      turnChangesFrom({
        files: "none",
        skipped: [
          { path: "a.bin", reason: "melted" },
          { reason: "too_large" },
          "data.bin",
          { path: "b.pdf", reason: "symlink" },
        ],
      }),
    ).toEqual({
      snapshotId: null,
      files: [],
      moreFiles: 0,
      skipped: [{ path: "b.pdf", reason: "symlink" }],
      overlapped: false,
      unavailable: null,
    });
  });
});
