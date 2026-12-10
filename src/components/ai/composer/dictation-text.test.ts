import { describe, expect, it } from "vitest";
import { spliceDictation } from "./dictation-text";

describe("spliceDictation", () => {
  it("fills an empty message", () => {
    expect(spliceDictation("", 0, 0, "Hello there.")).toEqual({ value: "Hello there.", caret: 12 });
  });

  it("goes in at the caret with a space on each side that needs one", () => {
    expect(spliceDictation("Summarise and", 9, 9, "the intro")).toEqual({
      value: "Summarise the intro and",
      caret: 19,
    });
    expect(spliceDictation("Fix this", 8, 8, "now")).toEqual({ value: "Fix this now", caret: 12 });
    expect(spliceDictation("Fix this ", 9, 9, "now")).toEqual({ value: "Fix this now", caret: 12 });
  });

  it("leaves punctuation after the caret against the text", () => {
    expect(spliceDictation("Cite ().", 6, 6, "Smith 2020")).toEqual({ value: "Cite (Smith 2020).", caret: 16 });
    expect(spliceDictation('Say ""', 5, 5, "hello")).toEqual({ value: 'Say "hello"', caret: 10 });
    expect(spliceDictation("Done.", 4, 4, "now")).toEqual({ value: "Done now.", caret: 8 });
  });

  it("replaces a selection, whichever way it was made", () => {
    expect(spliceDictation("Rewrite this word please", 13, 17, "sentence")).toEqual({
      value: "Rewrite this sentence please",
      caret: 21,
    });
    expect(spliceDictation("Rewrite this word please", 17, 13, "sentence").value).toBe("Rewrite this sentence please");
  });

  it("keeps a caret beyond the text inside it", () => {
    expect(spliceDictation("abc", 10, 12, "d")).toEqual({ value: "abc d", caret: 5 });
    expect(spliceDictation("abc", -3, -1, "d")).toEqual({ value: "d abc", caret: 1 });
  });
});
