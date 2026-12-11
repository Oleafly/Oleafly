import { describe, expect, it } from "vitest";
import type { ReviewTarget } from "./model";
import type { ReviewSession } from "./store";
import {
  acceptedSkipped,
  appliedSelection,
  recordedVerdict,
  revertedChanges,
  revertedIds,
  reviewVerdict,
  showsAllReverted,
  taskApplyCounts,
  taskPicks,
  taskSelection,
} from "./verdict";

const turn: ReviewTarget = { kind: "turn", projectId: "p", snapshotId: "s", conversation: null };
const task: ReviewTarget = { kind: "task", projectId: "p", taskId: "t", generation: 1 };

function change(unitIds: string[], state: "applied" | "undone" | "partial" | "edited" | "proposed" = "applied") {
  return { unitIds, fileKey: "main.tex", whole: null, state };
}

describe("review verdicts", () => {
  it("reads a recorded decision only when every unit of the change agrees", () => {
    expect(recordedVerdict({ a: "accept", b: "accept" }, change(["a", "b"]))).toBe("accept");
    expect(recordedVerdict({ a: "accept", b: "revert" }, change(["a", "b"]))).toBeNull();
    expect(recordedVerdict({ "file:main.tex": "revert" }, { ...change([]), whole: "added" as const })).toBe("revert");
  });

  it("derives a turn's verdict from the file, and a task's from what was recorded", () => {
    expect(reviewVerdict(turn, {}, change(["a"], "undone"))).toBe("revert");
    expect(reviewVerdict(turn, { a: "revert" }, change(["a"]))).toBeNull();
    expect(reviewVerdict(turn, { a: "accept" }, change(["a"]))).toBe("accept");
    expect(reviewVerdict(turn, {}, change(["a"], "partial"))).toBeNull();
    expect(reviewVerdict(task, { a: "revert" }, change(["a"], "proposed"))).toBe("revert");
  });

  it("reads the state first, so an accepted change that was partly reverted since is undecided again", () => {
    expect(reviewVerdict(turn, { a: "accept", b: "accept" }, change(["a", "b"], "partial"))).toBeNull();
    expect(reviewVerdict(turn, { a: "accept" }, change(["a"], "undone"))).toBe("revert");
    expect(reviewVerdict(turn, { a: "accept" }, change(["a"], "edited"))).toBe("accept");
  });
});

describe("appliedSelection", () => {
  const files = [
    { key: "main.tex", path: "main.tex", change: "modified" as const, units: [{ id: "u1" }, { id: "u2" }] },
    { key: "new.tex", path: "new.tex", change: "added" as const, units: [] },
    { key: "refs.bib", path: "refs.bib", change: "modified" as const, units: [{ id: "u3" }] },
  ];

  it("applies everything nobody reverted", () => {
    expect(appliedSelection(files, new Set())).toEqual({ paths: ["main.tex", "new.tex", "refs.bib"], units: {}, leftOut: [] });
  });

  it("leaves out reverted units, whole files and files with nothing left, and counts what it left out", () => {
    expect(appliedSelection(files, new Set(["u1", "file:new.tex", "u3"]))).toEqual({
      paths: ["main.tex"],
      units: { "main.tex": ["u2"] },
      leftOut: ["u1", "file:new.tex", "u3"],
    });
  });

  it("counts the changes left out, not the edits, by the decision that reverted them", () => {
    const decisions = { u1: { at: 5 }, u2: { at: 5 }, u3: { at: 5 }, "file:new.tex": { at: 9 } };
    expect(revertedChanges(["u1", "u2", "u3"], decisions)).toBe(1);
    expect(revertedChanges(["u1", "u2", "file:new.tex"], decisions)).toBe(2);
    expect(revertedChanges(["u9"], decisions)).toBe(1);
    expect(revertedChanges([], decisions)).toBe(0);
  });

  it("collects the reverted ids from saved decisions", () => {
    expect([...revertedIds({ u1: { decision: "revert" }, u2: { decision: "accept" }, "file:x": { decision: "revert" } })]).toEqual([
      "u1",
      "file:x",
    ]);
  });
});

describe("a task review's selection", () => {
  const unit = (id: string, path = "main.tex") => ({
    key: id,
    path,
    fileKey: path,
    unitIds: [id],
    whole: null,
    state: "proposed" as const,
  });
  const reviewFile = (path: string, ids: string[]) => ({
    key: path,
    path,
    change: "modified" as const,
    units: ids.map((id) => ({ id })),
  });
  function taskSession(overrides: Partial<ReviewSession> = {}): ReviewSession {
    return {
      target: task,
      phase: "ready",
      updating: false,
      updateFailed: false,
      files: [reviewFile("main.tex", ["u1", "u2"]), reviewFile("intro.tex", ["u3"])],
      changes: [unit("u1"), unit("u2"), unit("u3", "intro.tex")],
      decisions: {},
      extraPaths: [],
      skippedPaths: [],
      ...overrides,
    } as unknown as ReviewSession;
  }

  it("splits the ticked files into the ones outside the PDF and the documents left out", () => {
    expect(
      taskPicks(
        ["main.tex", "intro.tex", "figures/plot.png", "research/r/ledger.tsv", "research/r/papers/a.pdf"],
        ["main.tex", "intro.tex"],
        ["main.tex", "figures/plot.png", "research/r/ledger.tsv"],
      ),
    ).toEqual({ extraPaths: ["figures/plot.png", "research/r/ledger.tsv"], skippedPaths: ["intro.tex"] });
  });

  it("applies the ticked documents through their decisions plus every ticked file outside the PDF", () => {
    const session = taskSession({ decisions: { u1: "revert" }, extraPaths: ["research/r/ledger.tsv"], skippedPaths: ["intro.tex"] });
    expect(taskSelection(session)).toEqual({ paths: ["main.tex", "research/r/ledger.tsv"], units: { "main.tex": ["u2"] } });
    expect(taskSelection(taskSession({ skippedPaths: undefined }))).toEqual({ paths: ["main.tex", "intro.tex"], units: {} });
  });

  it("leaves out a reverted part of a change that was decided in two steps", () => {
    const both = { ...unit("u1"), unitIds: ["u1", "u2"] };
    const session = taskSession({ changes: [both as never], decisions: { u1: "revert" } });
    expect(taskSelection(session)).toEqual({ paths: ["main.tex", "intro.tex"], units: { "main.tex": ["u2"] } });
  });

  it("counts the changes and the other files an apply writes", () => {
    expect(taskApplyCounts(taskSession())).toEqual({ changes: 3, files: 0 });
    expect(
      taskApplyCounts(taskSession({ decisions: { u1: "revert" }, skippedPaths: ["intro.tex"], extraPaths: ["a.md", "b.md"] })),
    ).toEqual({ changes: 1, files: 2 });
    expect(taskApplyCounts(taskSession({ decisions: { u1: "revert", u2: "revert", u3: "revert" } }))).toEqual({
      changes: 0,
      files: 0,
    });
  });

  it("finds the left out documents with an accepted change, so accepting one ticks it again", () => {
    expect(acceptedSkipped(taskSession({ skippedPaths: ["intro.tex"], decisions: { u3: "accept", u1: "accept" } }))).toEqual([
      "intro.tex",
    ]);
    expect(acceptedSkipped(taskSession({ skippedPaths: ["intro.tex"], decisions: { u3: "revert" } }))).toEqual([]);
  });

  it("doesn't say there's nothing to apply while other ticked files still would be written", () => {
    const reverted = { u1: "revert", u2: "revert", u3: "revert" } as const;
    expect(showsAllReverted(taskSession({ decisions: reverted }))).toBe(true);
    expect(showsAllReverted(taskSession({ decisions: reverted, extraPaths: ["research/r/ledger.tsv"] }))).toBe(false);
  });
});
