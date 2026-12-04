import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import { agentTurnRedoUnits, agentTurnRevertUnits, turnChangesFrom } from "./agent-turns";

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
});
