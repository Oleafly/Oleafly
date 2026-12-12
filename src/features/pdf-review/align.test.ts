import { describe, expect, it } from "vitest";
import { pageLines } from "@oleafly/preview/pdfWords";
import { alignWords, type AlignLine } from "./align";

function lines(...texts: string[]): AlignLine[] {
  return texts.map((text) => {
    const keys = text.split(/\s+/u).filter(Boolean);
    return { keys, joins: keys.map(() => false) };
  });
}

function changed(flags: Uint8Array): number[] {
  return [...flags].flatMap((flag, index) => (flag === 1 ? [index] : []));
}

describe("alignWords", () => {
  it("pairs every word of an unchanged document", () => {
    const result = alignWords(lines("The cat sat", "on the mat"), lines("The cat sat", "on the mat"));
    expect(changed(result.beforeChanged)).toEqual([]);
    expect(changed(result.afterChanged)).toEqual([]);
    expect([...result.afterToBefore]).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("marks only the replaced word inside a changed line", () => {
    const result = alignWords(lines("Intro", "The cat sat on the mat", "End"), lines("Intro", "The dog sat on the mat", "End"));
    expect(changed(result.beforeChanged)).toEqual([2]);
    expect(changed(result.afterChanged)).toEqual([2]);
    expect(result.afterToBefore[1]).toBe(1);
    expect(result.afterToBefore[3]).toBe(3);
  });

  it("finds inserted words when the paragraph breaks into different lines", () => {
    const before = lines("We study the problem of", "aligning two texts quickly.");
    const after = lines("We carefully study the", "problem of aligning two", "texts quickly.");
    const result = alignWords(before, after);
    expect(changed(result.beforeChanged)).toEqual([]);
    expect(changed(result.afterChanged)).toEqual([1]);
  });

  it("marks a whole inserted or deleted line", () => {
    const inserted = alignWords(lines("one", "three"), lines("one", "two words", "three"));
    expect(changed(inserted.afterChanged)).toEqual([1, 2]);
    const deleted = alignWords(lines("one", "two words", "three"), lines("one", "three"));
    expect(changed(deleted.beforeChanged)).toEqual([1, 2]);
  });

  it("reads a hyphenated line break as one word", () => {
    const before: AlignLine[] = [
      { keys: ["a", "differ-"], joins: [false, true] },
      { keys: ["ent", "result"], joins: [false, false] },
    ];
    const after = lines("a different", "result");
    const result = alignWords(before, after);
    expect(changed(result.beforeChanged)).toEqual([]);
    expect(changed(result.afterChanged)).toEqual([]);
  });

  describe("a word that breaks at the end of a line", () => {
    const typeset = (...texts: string[]): AlignLine[] =>
      pageLines(
        1,
        texts.map((str, index) => ({ str, x: 72, top: 100 + index * 14, width: str.length * 5, height: 10, hasEOL: true })),
      ).map(({ words }) => ({ keys: words.map((word) => word.key), joins: words.map((word) => word.joinsNext === true) }));
    const differs = (before: AlignLine[], after: AlignLine[]) => {
      const result = alignWords(before, after);
      return [changed(result.beforeChanged), changed(result.afterChanged)];
    };

    it.each([
      ["a compound at its own hyphen", ["This is a well-known result"], ["This is a well-", "known result"]],
      ["a compound with more hyphens", ["The state-of-the-art model wins"], ["The state-of-", "the-art model wins"]],
      ["a compound at another of its hyphens", ["The state-", "of-the-art model wins"], ["The state-of-", "the-art model wins"]],
      ["a word hyphenated in one place and whole in another", ["An exam-", "ple and an example here"], ["An example and an exam-", "ple here"]],
      ["a word hyphenated at another syllable", ["One ex-", "ample here"], ["One exam-", "ple here"]],
      ["two names", ["The Navier-Stokes equation"], ["The Navier-", "Stokes equation"]],
      ["a name with a number", ["We run GPT-4 on it"], ["We run GPT-", "4 on it"]],
      ["words joined by a dash", ["An encoder\u2013decoder model"], ["An encoder\u2013", "decoder model"]],
    ])("is the same word: %s", (_name, before, after) => {
      expect(differs(typeset(...before), typeset(...after))).toEqual([[], []]);
      expect(differs(typeset(...after), typeset(...before))).toEqual([[], []]);
    });

    it("is still a change when the hyphen itself is taken out or the line ends in a dash of its own", () => {
      expect(differs(typeset("We re-use it"), typeset("We reuse it"))).toEqual([[1], [1]]);
      expect(differs(typeset("We run GPT-", "4 on it"), typeset("We run GPT-", "5 on it"))).toEqual([[3], [3]]);
      expect(differs(typeset("This is a well-known result"), typeset("This is a well-", "shown result"))).toEqual([[3], [3, 4]]);
    });
  });

  it("handles empty sides", () => {
    expect(changed(alignWords([], lines("new text")).afterChanged)).toEqual([0, 1]);
    expect(changed(alignWords(lines("old text"), []).beforeChanged)).toEqual([0, 1]);
    expect(alignWords([], []).afterToBefore).toHaveLength(0);
  });
});
