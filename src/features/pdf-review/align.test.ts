import { describe, expect, it } from "vitest";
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

  it("handles empty sides", () => {
    expect(changed(alignWords([], lines("new text")).afterChanged)).toEqual([0, 1]);
    expect(changed(alignWords(lines("old text"), []).beforeChanged)).toEqual([0, 1]);
    expect(alignWords([], []).afterToBefore).toHaveLength(0);
  });
});
