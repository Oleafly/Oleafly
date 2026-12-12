import { describe, expect, it, vi } from "vitest";
import type { TurnUnit } from "@/lib/agent-turns";
import type { SynctexRect } from "@/lib/tauri";
import { forwardMapper, groupChanges, hitBoxes, placeUnits, sampleLines, type SideMapper, stateOf, withFallback, withStates } from "./map";
import type { ReviewFile, ReviewTarget } from "./model";

const turn: ReviewTarget = { kind: "turn", projectId: "p", snapshotId: "s", conversation: null };
const task: ReviewTarget = { kind: "task", projectId: "p", taskId: "t", generation: 1 };

function unit(id: string, lines: [number, number], overrides: Partial<TurnUnit> = {}): TurnUnit {
  return {
    id,
    kind: "text",
    fromA: lines[0] * 10,
    toA: lines[0] * 10 + 5,
    fromB: lines[0] * 10,
    toB: lines[0] * 10 + 6,
    line: lines[0],
    beforeLines: lines,
    afterLines: lines,
    currentLines: lines,
    state: "applied",
    ...overrides,
  };
}

function file(units: TurnUnit[], change: ReviewFile["change"] = "modified", path = "main.tex"): ReviewFile {
  return { key: "0", index: 0, path, change, units, before: "b".repeat(200), after: "a".repeat(200), state: "applied", added: 1, removed: 1 };
}

function box(page: number, y: number): SynctexRect {
  return { page, x: 72, y, width: 400, height: 10 };
}

function mapper(table: Record<number, SynctexRect[]>): SideMapper & { calls: number[][] } {
  const calls: number[][] = [];
  return {
    calls,
    lines: async (_path, lines) => {
      calls.push(lines);
      return lines.map((line) => table[line] ?? []);
    },
  };
}

describe("sampleLines and hitBoxes", () => {
  it("keeps short ranges whole and samples both ends of long ones", () => {
    expect(sampleLines([3, 5])).toEqual([3, 4, 5]);
    const long = sampleLines([1, 100]);
    expect(long).toHaveLength(24);
    expect(long[0]).toBe(1);
    expect(long.at(-1)).toBe(100);
    expect(sampleLines([5, 4])).toEqual([]);
  });

  it("uses the typeset lines of a hit, or the hit itself", () => {
    expect(hitBoxes(null)).toEqual([]);
    expect(hitBoxes({ page: 1, x: 1, y: 2, width: 3, height: 4 })).toEqual([{ page: 1, x: 1, y: 2, width: 3, height: 4 }]);
    expect(
      hitBoxes({ page: 1, x: 1, y: 2, width: 3, height: 4, lines: [{ page: 2, x: 5, y: 6, width: 7, height: 8, from: 0, to: 1 }] }),
    ).toEqual([{ page: 2, x: 5, y: 6, width: 7, height: 8 }]);
  });

  it("falls back only when a lookup fails or the side has no sync", async () => {
    const box = { page: 1, x: 1, y: 2, width: 3, height: 4 };
    const fallback: SideMapper = { lines: async (_path, lines) => lines.map(() => [box]) };
    const failing = forwardMapper(() => Promise.reject(new Error("no synctex")));
    await expect(failing.lines("main.tex", [1])).rejects.toThrow("no synctex");
    expect(await withFallback(failing, fallback).lines("main.tex", [1, 2])).toEqual([[box], [box]]);
    const untypeset = forwardMapper(async (_path, lines) => lines.map(() => null));
    expect(await withFallback(untypeset, fallback).lines("main.tex", [1])).toEqual([[]]);
    expect(await withFallback(null, fallback).lines("main.tex", [1])).toEqual([[box]]);
    expect(await failing.lines("main.tex", [])).toEqual([]);
  });
});

describe("placeUnits and groupChanges", () => {
  it("asks each side once per file and groups units that share a typeset line", async () => {
    const after = mapper({ 3: [box(1, 100)], 4: [box(1, 100)], 9: [box(2, 50)] });
    const before = mapper({ 3: [box(1, 100)], 9: [box(2, 50)] });
    const placements = await placeUnits(turn, [file([unit("u1", [3, 3]), unit("u2", [4, 4]), unit("u3", [9, 9])])], after, before);
    expect(after.calls).toEqual([[3, 4, 9]]);
    const changes = groupChanges(turn, placements);
    expect(changes.map((change) => change.unitIds)).toEqual([["u1", "u2"], ["u3"]]);
    expect(changes[0]).toMatchObject({ key: "u1", page: 1, afterLines: [3, 4], state: "applied", whole: null });
  });

  it("keeps units of a file that is not typeset as changes with no boxes", async () => {
    const after = mapper({});
    const before = mapper({});
    const placements = await placeUnits(turn, [file([unit("u1", [2, 2])], "modified", "code.py")], after, before);
    expect(after.calls).toEqual([]);
    const [change] = groupChanges(turn, placements);
    expect(change.afterBoxes).toEqual([]);
    expect(change.page).toBe(0);
  });

  it("maps a whole added file on the after side only", async () => {
    const after = mapper({ 1: [box(3, 20)], 2: [box(3, 32)] });
    const before = mapper({});
    const added = { ...file([], "added", "chapters/new.tex"), after: "line one\nline two\n", before: null };
    const placements = await placeUnits(turn, [added], after, before);
    const [change] = groupChanges(turn, placements);
    expect(change).toMatchObject({ key: "file:0", whole: "added", afterLines: [1, 2], beforeLines: null, page: 3 });
    expect(change.afterBoxes).toHaveLength(2);
  });

  it("names the state of a change from its units", async () => {
    const after = mapper({});
    const before = mapper({});
    const states = async (units: TurnUnit[], target: ReviewTarget = turn) =>
      groupChanges(target, await placeUnits(target, [file(units, "modified", "notes.txt")], after, before)).map((change) => change.state);
    expect(await states([unit("a", [1, 1], { state: "undone" })])).toEqual(["undone"]);
    expect(await states([unit("a", [1, 1], { state: "edited" })])).toEqual(["edited"]);
    expect(await states([unit("a", [1, 1])], task)).toEqual(["proposed"]);
  });

  it("reads a partly reverted change, and a whole file from the file's own state", () => {
    expect(stateOf(turn, [unit("a", [1, 1], { state: "undone" }), unit("b", [1, 1])], "partial")).toBe("partial");
    expect(stateOf(turn, [], "undone")).toBe("undone");
    expect(stateOf(turn, [], "edited")).toBe("edited");
    expect(stateOf(turn, [], "applied")).toBe("applied");
    expect(stateOf(task, [], "undone")).toBe("proposed");
  });

  it("keeps a reverted new file reverted after it is mapped again", async () => {
    const after = mapper({});
    const before = mapper({});
    const added = { ...file([], "added", "chapters/new.tex"), after: "line one\n", before: null, state: "undone" as const };
    const [change] = groupChanges(turn, await placeUnits(turn, [added], after, before));
    expect(change).toMatchObject({ whole: "added", state: "undone" });
  });

  it("brings the states of mapped changes up to date with a refreshed turn", async () => {
    const after = mapper({});
    const before = mapper({});
    const units = [unit("u1", [1, 1]), unit("u2", [9, 9])];
    const changes = groupChanges(turn, await placeUnits(turn, [file(units, "modified", "notes.txt")], after, before));
    const refreshed = [file([unit("u1", [1, 1], { state: "undone" }), unit("u2", [9, 9])], "modified", "notes.txt")];
    const updated = withStates(turn, changes, refreshed);
    expect(updated.map((change) => change.state)).toEqual(["undone", "applied"]);
    expect(updated[1]).toBe(changes[1]);
    expect(withStates(turn, changes, [file([], "modified", "notes.txt")])).toEqual(changes);
    expect(withStates(turn, changes, [])).toEqual(changes);
  });

  it("maps a whole deleted file on the before side only, and leaves a file that isn't typeset or has no text unplaced", async () => {
    const after = mapper({});
    const before = mapper({ 1: [box(2, 40)], 2: [box(2, 52)] });
    const deleted = { ...file([], "deleted", "chapters/old.tex"), after: null, before: "first\nsecond" };
    const data = { ...file([], "added", "data/table.csv"), key: "1", index: 1, after: "a,b\n", before: null };
    const empty = { ...file([], "added", "chapters/empty.tex"), key: "2", index: 2, after: "", before: null };
    const changes = groupChanges(turn, await placeUnits(turn, [deleted, data, empty], after, before));
    expect(changes.map(({ key, whole, afterLines, beforeLines, page }) => ({ key, whole, afterLines, beforeLines, page }))).toEqual([
      { key: "file:0", whole: "deleted", afterLines: null, beforeLines: [1, 2], page: 2 },
      { key: "file:1", whole: "added", afterLines: [1, 1], beforeLines: null, page: 0 },
      { key: "file:2", whole: "added", afterLines: null, beforeLines: null, page: 0 },
    ]);
    expect(changes[0]).toMatchObject({ beforeSource: "first\nsecond", afterSource: "", beforeBoxes: [box(2, 40), box(2, 52)] });
    expect(before.calls).toEqual([[1, 2], []]);
  });

  it("treats lines a side couldn't place as having no boxes", async () => {
    const short: SideMapper = { lines: async () => [[box(1, 10)]] };
    const placements = await placeUnits(turn, [file([unit("u1", [3, 3]), unit("u2", [9, 9])])], short, mapper({}));
    expect(groupChanges(turn, placements).map((change) => change.afterBoxes)).toEqual([[box(1, 10)], []]);
  });

  it("groups a chain of units when each shares a typeset line with another", async () => {
    const after = mapper({ 3: [box(1, 100)], 4: [box(1, 200)], 5: [box(1, 100), box(1, 200)] });
    const placements = await placeUnits(turn, [file([unit("u1", [3, 3]), unit("u2", [4, 4]), unit("u3", [5, 5])])], after, mapper({}));
    expect(groupChanges(turn, placements).map((change) => change.unitIds)).toEqual([["u1", "u2", "u3"]]);
  });

  it("orders a group's units by where they start, then by where their new text starts", async () => {
    const after = mapper({ 3: [box(1, 100)] });
    const later = unit("b", [3, 3], { fromA: 30, toA: 30, fromB: 36, toB: 40 });
    const earlier = unit("a", [3, 3], { fromA: 30, toA: 30, fromB: 30, toB: 34 });
    const [change] = groupChanges(turn, await placeUnits(turn, [file([later, earlier])], after, mapper({})));
    expect(change).toMatchObject({ key: "a", unitIds: ["a", "b"] });
  });

  it("reads the after side of a task from the proposal and the before side from the current file", async () => {
    const after = mapper({ 7: [box(1, 10)] });
    const before = mapper({ 2: [box(1, 10)] });
    await placeUnits(task, [file([unit("u", [2, 2], { afterLines: [7, 7], currentLines: [2, 2] })])], after, before);
    expect(after.calls).toEqual([[7]]);
    expect(before.calls).toEqual([[2]]);
  });

  it("groups units with no after boxes by shared before lines", async () => {
    const after = mapper({});
    const before = mapper({ 5: [box(4, 70)], 6: [box(4, 70)] });
    const lookup = vi.fn(before.lines);
    const placements = await placeUnits(turn, [file([unit("x", [5, 5]), unit("y", [6, 6])])], after, { lines: lookup });
    expect(groupChanges(turn, placements).map((change) => change.unitIds)).toEqual([["x", "y"]]);
  });
});
