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

  it("gives a rewrite's region in reading order as runs of changed and unchanged words", async () => {
    const before = source({ 1: ["Intro", "The slow brown fox jumps over the lazy dog", "End"] });
    const after = source({ 1: ["Intro", "The quick brown fox leaps over the dog", "End"] });
    const [result] = await attachWords(
      [change({ afterBoxes: [line(1, 1)], beforeBoxes: [line(1, 1)] })],
      after,
      before,
      align,
      live,
    );
    expect(result.removedText).toBe("slow jumps lazy");
    expect(result.beforeRuns).toEqual([
      { text: "The", changed: false },
      { text: "slow", changed: true },
      { text: "brown fox", changed: false },
      { text: "jumps", changed: true },
      { text: "over the", changed: false },
      { text: "lazy", changed: true },
      { text: "dog", changed: false },
    ]);
    expect(result.afterRuns).toEqual([
      { text: "The", changed: false },
      { text: "quick", changed: true },
      { text: "brown fox", changed: false },
      { text: "leaps", changed: true },
      { text: "over the dog", changed: false },
    ]);
  });

  it("gives a single replacement one changed run on each side", async () => {
    const before = source({ 1: ["Intro", "The old cat sat down", "End"] });
    const after = source({ 1: ["Intro", "The new cat sat down", "End"] });
    const [result] = await attachWords(
      [change({ afterBoxes: [line(1, 1)], beforeBoxes: [line(1, 1)] })],
      after,
      before,
      align,
      live,
    );
    expect(result.beforeRuns).toEqual([
      { text: "The", changed: false },
      { text: "old", changed: true },
      { text: "cat sat down", changed: false },
    ]);
    expect(result.afterRuns).toEqual([
      { text: "The", changed: false },
      { text: "new", changed: true },
      { text: "cat sat down", changed: false },
    ]);
  });

  it("marks only the inserted words when nothing was removed", async () => {
    const before = source({ 1: ["Intro", "The cat sat down", "End"] });
    const after = source({ 1: ["Intro", "The cat sat down quietly", "End"] });
    const [result] = await attachWords(
      [change({ afterBoxes: [line(1, 1)], beforeBoxes: [line(1, 1)] })],
      after,
      before,
      align,
      live,
    );
    expect(result.removedText).toBe("");
    expect(result.beforeRuns).toEqual([{ text: "The cat sat down", changed: false }]);
    expect(result.afterRuns).toEqual([
      { text: "The cat sat down", changed: false },
      { text: "quietly", changed: true },
    ]);
  });

  it("keeps a word hyphenated across two lines whole in its run", async () => {
    const before = source({ 1: ["The model is sci-", "entific and fast"] });
    const after = source({ 1: ["The model is sci-", "entifically and quick"] });
    const lines = [line(1, 0), line(1, 1)];
    const [result] = await attachWords([change({ afterBoxes: lines, beforeBoxes: lines })], after, before, align, live);
    expect(result.beforeRuns).toEqual([
      { text: "The model is", changed: false },
      { text: "scientific", changed: true },
      { text: "and", changed: false },
      { text: "fast", changed: true },
    ]);
    expect(result.afterRuns).toEqual([
      { text: "The model is", changed: false },
      { text: "scientifically", changed: true },
      { text: "and", changed: false },
      { text: "quick", changed: true },
    ]);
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

describe("words a SyncTeX box misses", () => {
  const before = source({
    1: ["Intro line here", "Mice were treated daily", "and weighed weekly.", "A separate line stays", "End"],
  });
  const after = source({
    1: [
      "Intro line here",
      "Mice (n = 6) were treated daily as in a study [2].",
      "and weighed weekly (P < 0.05; n",
      "= 12).",
      "A separate line now moves",
      "End",
    ],
  });
  const part = (index: number, width: number) => ({ ...line(1, index), width });

  it("keep math, citations and a wrapped tail with their change", async () => {
    const [result] = await attachWords(
      [change({ afterBoxes: [part(1, 30), part(2, 40)], beforeBoxes: [part(1, 30), part(2, 40)] })],
      after,
      before,
      align,
      live,
    );
    for (const fragment of ["(n = 6)", "a study [2].", "(P < 0.05; n", "= 12)."]) {
      expect(result.addedText).toContain(fragment);
    }
    expect(result.addedText).not.toContain("moves");
    expect(await findElsewhere([result], after, before, align, live)).toEqual([
      expect.objectContaining({ addedText: "now moves", removedText: "stays" }),
    ]);
  });

  it("stop at the end of a neighbouring change's line instead of running into it", async () => {
    const was = source({ 1: ["Intro", "Old words were here.", "Next"] });
    const now = source({ 1: ["Intro", "New words are written down here now.", "A whole new line follows.", "Next"] });
    const [first, second] = await attachWords(
      [
        change({ key: "a", afterBoxes: [part(1, 30)], beforeBoxes: [part(1, 30)] }),
        change({ key: "b", afterBoxes: [part(2, 30)], beforeBoxes: [] }),
      ],
      now,
      was,
      align,
      live,
    );
    expect(first.addedText).toContain("now.");
    expect(second.addedText).toBe("A whole new line follows.");
  });

  it("give a changed word between two changes on one typeset line to the nearer one", async () => {
    const shared = source({ 1: ["Alpha beta gamma delta epsilon zeta eta theta"] });
    const edited = source({ 1: ["Alpha BETA gamma delta EPSILON zeta ETA theta"] });
    const [first, second] = await attachWords(
      [
        change({ key: "a", afterBoxes: [part(0, 60)], beforeBoxes: [part(0, 60)] }),
        change({ key: "b", afterBoxes: [{ ...line(1, 0), x: 250, width: 40 }], beforeBoxes: [{ ...line(1, 0), x: 250, width: 40 }] }),
      ],
      edited,
      shared,
      align,
      live,
    );
    expect(first.addedText).toBe("BETA");
    expect(second.addedText).toBe("EPSILON ETA");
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
