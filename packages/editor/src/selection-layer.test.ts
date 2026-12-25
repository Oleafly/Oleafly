// @vitest-environment jsdom
import { EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";
import { latexLanguage } from "./latex";
import { textSelection } from "./selection-layer";
import { visualModeActive } from "./visual/facets";

const CHAR = 10;
const LINE = 20;
let view: EditorView | null = null;

const box = (left: number, right: number, top = 0) => new DOMRect(left, top, right - left, LINE);

class Chip extends WidgetType {
  constructor(private readonly block: boolean) {
    super();
  }
  toDOM() {
    const element = document.createElement(this.block ? "div" : "span");
    element.textContent = "CHIP";
    return element;
  }
}

function widgetAt(from: number, to: number, block = false): Extension {
  return EditorView.decorations.of(Decoration.set([Decoration.replace({ widget: new Chip(block), block }).range(from, to)]));
}

async function markers(
  doc: string,
  anchor: number,
  head: number,
  rects: (text: string) => DOMRect[],
  extensions: Extension[] = [],
) {
  vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
    return rects(this.toString()) as unknown as DOMRectList;
  });
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc, selection: { anchor, head }, extensions: [latexLanguage(), textSelection(), ...extensions] }),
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

  it("leaves a gap when the selection itself is all Latin", async () => {
    const drawn = await markers(String.raw`متن. \textbf{مهم}`, 3, 13, (text) =>
      text.length === 17 ? [box(0, 170)] : [box(120, 140), box(0, 80)],
    );
    expect(drawn.map(({ left, width }) => [left, width])).toEqual([
      ["120px", "20px"],
      ["0px", "80px"],
    ]);
  });

  it("paints only the text around a widget in Visual mode", async () => {
    const rects = (text: string) => {
      if (text === "CHIP") return [box(40, 80)];
      if (text === "one ") return [box(0, 40)];
      if (text === " two") return [box(80, 120)];
      return [box(0, 120)];
    };
    const visual = await markers("one \\ref{x} two", 0, 15, rects, [visualModeActive.of(true), widgetAt(4, 11)]);
    expect(visual.map(({ left, width }) => [left, width])).toEqual([
      ["0px", "40px"],
      ["80px", "40px"],
    ]);
    view?.destroy();
    vi.restoreAllMocks();
    const code = await markers("one \\ref{x} two", 0, 15, rects, [widgetAt(4, 11)]);
    expect(code.map(({ left, width }) => [left, width])).toEqual([["0px", "120px"]]);
  });

  it("leaves a block widget unpainted in Visual mode", async () => {
    const doc = "before\n\\maketitle\nafter";
    const rects = (text: string) => (text === "CHIP" ? [box(0, 200)] : [box(0, 60)]);
    const visual = await markers(doc, 0, doc.length, rects, [visualModeActive.of(true), widgetAt(7, 17, true)]);
    expect(visual.every(({ width }) => width !== "100%")).toBe(true);
    expect(visual.length).toBeLessThan(
      (
        await (async () => {
          view?.destroy();
          vi.restoreAllMocks();
          return markers(doc, 0, doc.length, rects, [widgetAt(7, 17, true)]);
        })()
      ).length,
    );
  });

  it("marks the selected line break at the end of a right-to-left line", async () => {
    const drawn = await markers("سلام\nword", 0, 7, (text) => (text.startsWith("س") ? [box(60, 100)] : [box(0, 20)]));
    expect(drawn[0]).toMatchObject({ left: "52px", width: "48px" });
  });
});
