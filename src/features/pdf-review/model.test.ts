import { describe, expect, it } from "vitest";
import type { PdfAnnotation } from "@/lib/tauri";
import {
  changeLabel,
  changesForNote,
  decisionId,
  linkedNotes,
  liveSide,
  overlapsLines,
  readingOrder,
  reviewRef,
  sameTarget,
  sharesTypesetLine,
  sliceUtf16,
  spanLines,
  typesetSource,
  uniqueRects,
  type ReviewChange,
  type ReviewTarget,
} from "./model";

function change(overrides: Partial<ReviewChange>): ReviewChange {
  return {
    key: "k",
    number: 0,
    fileKey: "0",
    fileIndex: 0,
    path: "main.tex",
    unitIds: ["k"],
    whole: null,
    afterLines: [10, 12],
    beforeLines: [10, 11],
    afterBoxes: [],
    beforeBoxes: [],
    afterWords: [],
    beforeWords: [],
    removedAt: [],
    addedText: "",
    removedText: "",
    beforeSource: "",
    afterSource: "",
    state: "applied",
    noWordDifference: false,
    page: 0,
    y: 0,
    ...overrides,
  };
}

function note(overrides: Partial<PdfAnnotation>): PdfAnnotation {
  return {
    id: "n1",
    number: 3,
    kind: "comment",
    comment: "Tighten",
    quote: { text: "q", before: "", after: "" },
    page: 1,
    source: { path: "main.tex", startLine: 11, endLine: 11, excerpt: "" },
    boxes: [],
    build: null,
    origin: "pdf",
    status: "sent",
    placement: "placed",
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

const turn: ReviewTarget = { kind: "turn", projectId: "p", snapshotId: "s1", conversation: null };
const task: ReviewTarget = { kind: "task", projectId: "p", taskId: "t1", generation: 2 };

describe("review targets", () => {
  it("builds the reference Rust expects", () => {
    expect(reviewRef(turn)).toEqual({ kind: "turn", snapshotId: "s1" });
    expect(reviewRef(task)).toEqual({ kind: "task", taskId: "t1", generation: 2 });
  });

  it("compares targets by kind, project and identity", () => {
    expect(sameTarget(turn, { ...turn, conversation: { kind: "chat", chatId: "c" } })).toBe(true);
    expect(sameTarget(turn, { ...turn, snapshotId: "s2" })).toBe(false);
    expect(sameTarget(task, { ...task, generation: 3 })).toBe(false);
    expect(sameTarget(task, turn)).toBe(false);
    expect(sameTarget(null, turn)).toBe(false);
    expect(liveSide(turn)).toBe("after");
    expect(liveSide(task)).toBe("before");
  });
});

describe("change helpers", () => {
  it("decides by unit or by whole file", () => {
    expect(decisionId(change({ unitIds: ["a", "b"] }))).toEqual(["a", "b"]);
    expect(decisionId(change({ unitIds: [], whole: "added", fileKey: "4" }))).toEqual(["file:4"]);
  });

  it("knows which files are typeset", () => {
    expect(typesetSource("chapters/intro.tex")).toBe(true);
    expect(typesetSource("paper.typ")).toBe(true);
    expect(typesetSource("refs.bib")).toBe(true);
    expect(typesetSource("analysis.py")).toBe(false);
  });

  it("clips long source text", () => {
    expect(sliceUtf16(null, 0, 3)).toBe("");
    expect(sliceUtf16("abcdef", 1, 3)).toBe("bc");
    expect(sliceUtf16("x".repeat(2_000), 0, 2_000)).toHaveLength(1_201);
  });

  it("treats boxes on one baseline as one typeset line", () => {
    const a = { page: 1, x: 0, y: 100, width: 50, height: 10 };
    expect(sharesTypesetLine([a], [{ ...a, x: 60, y: 102 }])).toBe(true);
    expect(sharesTypesetLine([a], [{ ...a, y: 120 }])).toBe(false);
    expect(sharesTypesetLine([a], [{ ...a, page: 2 }])).toBe(false);
    expect(uniqueRects([a, { ...a }, { ...a, page: 0 }])).toEqual([{ ...a, page: 0 }, a]);
    expect(spanLines(null, [2, 3])).toEqual([2, 3]);
    expect(spanLines([4, 9], [1, 5])).toEqual([1, 9]);
    expect(spanLines([4, 9], null)).toEqual([4, 9]);
  });

  it("orders changes as they are read, then source-only ones by file", () => {
    const ordered = readingOrder([
      change({ key: "src-b", path: "b.tex", afterLines: [1, 1] }),
      change({ key: "p2", page: 2, y: 10 }),
      change({ key: "p1-low", page: 1, y: 300 }),
      change({ key: "p1-high", page: 1, y: 40 }),
      change({ key: "src-a", path: "a.tex" }),
    ]);
    expect(ordered.map((entry) => entry.key)).toEqual(["p1-high", "p1-low", "p2", "src-a", "src-b"]);
    expect(ordered.map((entry) => entry.number)).toEqual([1, 2, 3, 4, 5]);
  });

  it("labels a change by its file and lines", () => {
    expect(changeLabel({ path: "a.tex", afterLines: [3, 3], beforeLines: null })).toBe("a.tex:3");
    expect(changeLabel({ path: "a.tex", afterLines: null, beforeLines: [4, 6] })).toBe("a.tex:4-6");
    expect(changeLabel({ path: "a.tex", afterLines: null, beforeLines: null })).toBe("a.tex");
  });
});

describe("notes and changes", () => {
  it("links open notes to changes whose lines overlap theirs", () => {
    const target = change({});
    expect(linkedNotes(target, [note({})]).map((entry) => entry.id)).toEqual(["n1"]);
    expect(linkedNotes(target, [note({ status: "resolved" })])).toEqual([]);
    expect(linkedNotes(target, [note({ source: { path: "other.tex", startLine: 11, endLine: 11, excerpt: "" } })])).toEqual([]);
    expect(changesForNote(note({}), [target, change({ key: "far", afterLines: [40, 41] })]).map((entry) => entry.key)).toEqual(["k"]);
    expect(overlapsLines("main.tex", null, note({}).source)).toBe(false);
    expect(overlapsLines("main.tex", [1, 2], null)).toBe(false);
  });
});
