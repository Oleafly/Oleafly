import { describe, it, expect } from "vitest";
import { buildDecoSpans, isLongEdit, wordChanges } from "./diff-ranges";

describe("buildDecoSpans", () => {
  it("marks deleted words in the original at absolute offsets", () => {
    const spans = buildDecoSpans("the old cat", "the new cat", 10);
    const del = spans.find((s) => s.kind === "del");
    expect(del).toMatchObject({ from: 14, to: 18, kind: "del" });
  });

  it("emits zero-width add spans with the inserted preview text", () => {
    const spans = buildDecoSpans("the old cat", "the new cat", 0);
    const add = spans.find((s) => s.kind === "add");
    expect(add?.from).toBe(add?.to);
    expect(add?.text).toBe("new ");
  });

  it("returns no spans when identical", () => {
    expect(buildDecoSpans("same", "same", 0)).toEqual([]);
  });

  it("del span offsets stay within the original text length", () => {
    const original = "alpha beta";
    const spans = buildDecoSpans(original, "alpha gamma", 0);
    for (const s of spans.filter((x) => x.kind === "del")) {
      expect(s.to).toBeLessThanOrEqual(original.length);
    }
  });
});

describe("wordChanges", () => {
  it("counts the words added and removed", () => {
    expect(wordChanges("we kept the median", "we report the median")).toEqual({ added: 1, removed: 1 });
    expect(wordChanges("same text", "same text")).toEqual({ added: 0, removed: 0 });
  });
});

describe("isLongEdit", () => {
  it("is long past two lines or 240 characters on either side", () => {
    expect(isLongEdit("one line", "two\nlines")).toBe(false);
    expect(isLongEdit("a\nb\nc", "a")).toBe(true);
    expect(isLongEdit("short", "x".repeat(241))).toBe(true);
    expect(isLongEdit("x".repeat(240), "y")).toBe(false);
  });
});
