// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { caretAtPoint } from "./caretAtPoint";

function documentWith(extra: Record<string, unknown>): Document {
  return Object.assign(Object.create(document) as Document, extra);
}

describe("caretAtPoint", () => {
  const text = document.createTextNode("caret");

  it("reads the caret from WebKit's range lookup first", () => {
    const range = document.createRange();
    range.setStart(text, 3);
    const doc = documentWith({
      caretRangeFromPoint: () => range,
      caretPositionFromPoint: () => ({ offsetNode: document.body, offset: 0 }),
    });
    expect(caretAtPoint(1, 2, doc)).toEqual({ node: text, offset: 3 });
  });

  it("falls back to the standard caret position", () => {
    const doc = documentWith({
      caretRangeFromPoint: () => null,
      caretPositionFromPoint: () => ({ offsetNode: text, offset: 1 }),
    });
    expect(caretAtPoint(1, 2, doc)).toEqual({ node: text, offset: 1 });
  });

  it("answers no node when neither lookup finds one", () => {
    expect(caretAtPoint(1, 2, documentWith({ caretRangeFromPoint: undefined, caretPositionFromPoint: undefined }))).toEqual({
      node: null,
      offset: 0,
    });
  });
});
