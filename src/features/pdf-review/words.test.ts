import { describe, expect, it } from "vitest";
import type { PdfTextRun } from "@/components/pdf/pdfController";
import { alignWords } from "./align";
import type { ReviewChange } from "./model";
import { attachWords, findElsewhere, pageWindows, type WordSource } from "./words";

const align = async (before: Parameters<typeof alignWords>[0], after: Parameters<typeof alignWords>[1]) => alignWords(before, after);
const live = () => true;

function source(pages: Record<number, string[]>): WordSource {
  return {
    pages: Math.max(...Object.keys(pages).map(Number)),
    text: async (page) =>
      (pages[page] ?? []).map(
        (text, index): PdfTextRun => ({ str: text, x: 72, top: 100 + index * 14, width: text.length * 5, height: 10, hasEOL: true }),
      ),
  };
}

function change(overrides: Partial<ReviewChange>): ReviewChange {
  return {
    key: "c1",
    number: 1,
    fileKey: "0",
    fileIndex: 0,
    path: "main.tex",
    unitIds: ["c1"],
    whole: null,
    afterLines: [3, 3],
    beforeLines: [3, 3],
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
    page: 1,
    y: 100,
    ...overrides,
  };
}

const line = (page: number, index: number) => ({ page, x: 60, y: 100 + index * 14 - 2, width: 400, height: 14 });

describe("pageWindows", () => {
  it("pads, clamps and merges page ranges", () => {
    expect(pageWindows([[3, 3], [5, 6], [20, 20]], 21)).toEqual([[2, 7], [19, 21]]);
    expect(pageWindows([[1, 1]], 1)).toEqual([[1, 1]]);
    expect(pageWindows([], 10)).toEqual([]);
  });
});

describe("attachWords", () => {
  it("marks the added words, the removed words and where they were removed", async () => {
    const before = source({ 1: ["Intro line here", "The old cat sat down", "End"] });
    const after = source({ 1: ["Intro line here", "The cat sat down quietly", "End"] });
    const [result] = await attachWords(
      [change({ afterBoxes: [line(1, 1)], beforeBoxes: [line(1, 1)] })],
      after,
      before,
      align,
      live,
    );
    expect(result.addedText).toBe("quietly");
    expect(result.removedText).toBe("old");
    expect(result.afterWords).toHaveLength(1);
    expect(result.beforeWords).toHaveLength(1);
    expect(result.removedAt).toHaveLength(1);
    expect(result.removedAt[0].page).toBe(1);
    expect(result.noWordDifference).toBe(false);
  });

  it("finds the before region by alignment when the before PDF has no SyncTeX", async () => {
    const before = source({ 1: ["alpha beta", "gamma delta epsilon", "zeta"] });
    const after = source({ 1: ["alpha beta", "gamma DELTA epsilon", "zeta"] });
    const [result] = await attachWords([change({ afterBoxes: [line(1, 1)] })], after, before, align, live);
    expect(result.removedText).toBe("delta");
    expect(result.addedText).toBe("DELTA");
    expect(result.beforeBoxes.length).toBeGreaterThan(0);
  });

  it("finds a task's region on its own PDF from the current one when the task's PDF has no SyncTeX", async () => {
    const before = source({ 1: ["alpha beta", "gamma delta epsilon", "zeta"] });
    const after = source({ 1: ["alpha beta", "gamma DELTA epsilon", "zeta"] });
    const input = [change({ beforeBoxes: [line(1, 1)] })];
    const [kept] = await attachWords(input, after, before, align, live);
    expect(kept.afterBoxes).toEqual([]);
    expect(kept.addedText).toBe("");
    const [result] = await attachWords(input, after, before, align, live, true);
    expect(result.addedText).toBe("DELTA");
    expect(result.removedText).toBe("delta");
    expect(result.afterBoxes).toHaveLength(1);
    expect(result.afterWords).toHaveLength(1);
    expect(await findElsewhere([result], after, before, align, live)).toEqual([]);
  });

  it("keeps a neighbouring change's words out when two source lines share a typeset line", async () => {
    const before = source({ 1: ["The slow brown fox. We", "measure on three sets."] });
    const after = source({ 1: ["The quick brown fox.", "We measure on five sets."] });
    const [first, second] = await attachWords(
      [
        change({ key: "a", afterBoxes: [line(1, 0)], beforeBoxes: [line(1, 0)] }),
        change({ key: "b", afterBoxes: [line(1, 1)], beforeBoxes: [line(1, 0), line(1, 1)] }),
      ],
      after,
      before,
      align,
      live,
    );
    expect([first.removedText, first.addedText]).toEqual(["slow", "quick"]);
    expect([second.removedText, second.addedText]).toEqual(["three", "five"]);
  });

  it("says when a typeset change has no word difference", async () => {
    const text = { 1: ["same words", "same line"] };
    const [result] = await attachWords(
      [change({ afterBoxes: [line(1, 1)], beforeBoxes: [line(1, 1)] })],
      source(text),
      source(text),
      align,
      live,
    );
    expect(result.noWordDifference).toBe(true);
  });

  it("leaves changes alone when the review closed", async () => {
    const input = [change({ afterBoxes: [line(1, 0)] })];
    const result = await attachWords(input, source({ 1: ["a"] }), source({ 1: ["b"] }), align, () => false);
    expect(result).toEqual(input);
  });

  it("leaves changes without boxes untouched", async () => {
    const input = [change({})];
    expect(await attachWords(input, source({ 1: ["a"] }), source({ 1: ["a"] }), align, live)).toEqual(input);
  });
});

describe("findElsewhere", () => {
  it("lists differences outside the reviewed changes", async () => {
    const before = source({ 1: ["See Section 3 for details", "Body text"], 2: ["Unchanged page"] });
    const after = source({ 1: ["See Section 4 for details", "Body text"], 2: ["Unchanged page"] });
    const progress: number[] = [];
    const found = await findElsewhere([], after, before, align, live, (done) => progress.push(done));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ page: 1, addedText: "4", removedText: "3" });
    expect(progress.at(-1)).toBe(2);
  });

  it("skips differences a change already covers", async () => {
    const before = source({ 1: ["old words"] });
    const after = source({ 1: ["new words"] });
    const covered = change({ afterBoxes: [line(1, 0)], beforeBoxes: [line(1, 0)] });
    expect(await findElsewhere([covered], after, before, align, live)).toEqual([]);
  });
});
