// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";
import { latexLanguage } from "./latex";
import { textSelection } from "./selection-layer";

const CHAR = 10;
const LINE = 20;
let view: EditorView | null = null;

const box = (left: number, right: number, top = 0) => new DOMRect(left, top, right - left, LINE);

async function markers(doc: string, anchor: number, head: number, rects: (text: string) => DOMRect[]) {
  vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
    return rects(this.toString()) as unknown as DOMRectList;
  });
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc, selection: { anchor, head }, extensions: [latexLanguage(), textSelection()] }),
  });
  const layer = view.scrollDOM.querySelector(".cm-textSelectionLayer");
  await vi.waitFor(() => expect(layer?.childElementCount).toBeGreaterThan(0));
  return [...(layer?.children ?? [])].map((child) => {
    const { left, width } = (child as HTMLElement).style;
    return { left, width, corners: [...child.classList].filter((name) => name.startsWith("cm-selection") && name !== "cm-selectionBackground").length };
  });
}

Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, writable: true, value: () => [] });

afterEach(() => {
  view?.destroy();
  view = null;
  vi.restoreAllMocks();
});

describe("textSelection", () => {
  it("draws one box over touching pieces of a left-to-right line", async () => {
    const drawn = await markers("one two three", 0, 7, (text) =>
      text.length === 13 ? [box(0, 130)] : [box(0, 4 * CHAR), box(4 * CHAR, 7 * CHAR)],
    );
    expect(drawn).toEqual([{ left: "0px", width: "70px", corners: 4 }]);
  });

  it("leaves a gap over unselected text where the direction changes", async () => {
    const drawn = await markers("with سلام inside", 0, 7, (text) =>
      text.length === 16 ? [box(0, 160)] : [box(0, 50), box(70, 90)],
    );
    expect(drawn).toEqual([
      { left: "0px", width: "50px", corners: 4 },
      { left: "70px", width: "20px", corners: 4 },
    ]);
  });

  it("marks the selected line break at the end of a right-to-left line", async () => {
    const drawn = await markers("سلام\nword", 0, 7, (text) => (text.startsWith("س") ? [box(60, 100)] : [box(0, 20)]));
    expect(drawn[0]).toMatchObject({ left: "52px", width: "48px" });
  });
});
