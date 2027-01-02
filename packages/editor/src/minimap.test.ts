// @vitest-environment jsdom

import { codeFolding, foldEffect } from "@codemirror/language";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { documentLoad } from "./collaboration";
import { latexTreeSupport } from "./latex-tree";
import { minimap } from "./minimap";
import { setEditorEndRoom } from "./scroll-surface";
import { stubRangeGeometry } from "./test-geometry";
import { visualModeActive } from "./visual/facets";

interface Bar {
  x: number;
  y: number;
  width: number;
  height: number;
  alpha: number;
}

const LINES = 100;
const DOC = ["\\section{One}", "", "two words", ...Array.from({ length: LINES - 3 }, (_, index) => `line${index}`)];
const views: EditorView[] = [];
const bars: Bar[] = [];
let room = 878;
let drawings = 0;

beforeAll(stubRangeGeometry);

beforeEach(() => {
  room = 878;
  drawings = 0;
  bars.length = 0;
  vi.stubGlobal("devicePixelRatio", 1);
  vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(() => room);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(() => 700);
  vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(() => 60);
  Object.assign(Element.prototype, { setPointerCapture: () => undefined });
  const context = {
    fillStyle: "",
    globalAlpha: 1,
    scale() {
      drawings += 1;
      bars.length = 0;
    },
    fillRect(x: number, y: number, width: number, height: number) {
      bars.push({ x, y, width, height, alpha: context.globalAlpha });
    },
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as unknown as ReturnType<HTMLCanvasElement["getContext"]>,
  );
});

afterEach(() => {
  while (views.length > 0) views.pop()?.destroy();
  document.body.replaceChildren();
  document.documentElement.removeAttribute("class");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mount(doc: string, extensions: Extension[] = []): EditorView {
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc, extensions: [minimap, latexTreeSupport(), codeFolding(), ...extensions] }),
  });
  views.push(view);
  return view;
}

async function drawn(doc = DOC.join("\n"), extensions: Extension[] = []): Promise<EditorView> {
  const view = mount(doc, extensions);
  await vi.waitFor(() => expect(bars.length).toBeGreaterThan(0));
  return view;
}

const map = (view: EditorView) => view.scrollDOM.querySelector<HTMLElement>(".cm-minimap") as HTMLElement;
const slider = (view: EditorView) => map(view).querySelector<HTMLElement>(".cm-minimapSlider") as HTMLElement;
const shift = (element: HTMLElement) => Number(/translateY\((-?[\d.]+)px\)/.exec(element.style.transform)?.[1]);
const row = (index: number) => bars.filter(({ y }) => y === index * 2);

function press(view: EditorView, type: string, clientY: number, button = 0): void {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button, clientY });
  map(view).dispatchEvent(event);
}

async function scrollTo(view: EditorView, top: number): Promise<void> {
  view.scrollDOM.scrollTop = top;
  view.scrollDOM.dispatchEvent(new Event("scroll"));
  await vi.waitFor(() => expect(shift(slider(view))).toBeCloseTo((top / 700) * 100));
}

describe("minimap", () => {
  it("draws a bar for every word at its column, with headings at full strength", async () => {
    await drawn();
    expect(row(0).map(({ alpha }) => alpha)).toContain(1);
    expect(row(1)).toEqual([]);
    expect(row(2).map(({ x, width, alpha }) => [x, width, alpha])).toEqual([
      [0, 3, 0.6],
      [4, 5, 0.6],
    ]);
    expect(row(LINES - 1)).toHaveLength(1);
    expect(row(LINES)).toEqual([]);
  });

  it("squeezes a wide editor into its own width instead of cutting lines off", async () => {
    room = 2600;
    await drawn("word ".repeat(60));
    expect(Math.max(...bars.map(({ x, width }) => x + width))).toBeLessThanOrEqual(100);
    expect(bars.at(-1)?.x).toBeGreaterThan(80);
  });

  it("draws right-to-left lines from the right", async () => {
    await drawn(["\\begin{document}", "سلام دنیا", "word"].join("\n"));
    const persian = row(1);
    expect(Math.max(...persian.map(({ x, width }) => x + width))).toBeCloseTo(100);
    expect(row(2)[0].x).toBe(0);
  });

  it("gives a folded range one row", async () => {
    const view = await drawn();
    const { doc } = view.state;
    view.dispatch({ effects: foldEffect.of({ from: doc.line(3).to, to: doc.line(90).to }) });
    await vi.waitFor(() => expect(row(13)).toEqual([]));
    expect(row(12)).toHaveLength(1);
    expect(row(2)).toHaveLength(2);
  });

  it("follows edits, and shows another file at once", async () => {
    const view = await drawn();
    view.dispatch({ changes: { from: view.state.doc.line(2).from, insert: "typed" } });
    expect(row(1)).toEqual([]);
    await vi.waitFor(() => expect(row(1)).toHaveLength(1));
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: "other" },
      annotations: documentLoad.of(true),
    });
    await vi.waitFor(() => expect(row(1)).toEqual([]), { timeout: 100 });
    expect(row(0)).toHaveLength(1);
  });

  it("draws again in the new colours when the theme changes", async () => {
    await drawn();
    const before = drawings;
    document.documentElement.classList.add("dark");
    await vi.waitFor(() => expect(drawings).toBeGreaterThan(before));
  });

  it("moves its slider with the text without drawing again", async () => {
    const view = await drawn();
    await vi.waitFor(() => expect(slider(view).style.height).toBe("100px"));
    const before = drawings;
    await scrollTo(view, 350);
    await scrollTo(view, 700);
    expect(drawings).toBe(before);
  });

  it("slides a long document past its own window and draws the part that shows", async () => {
    const lines = Array.from({ length: 2000 }, (_, index) => (index === 1999 ? "last" : "word word"));
    const view = await drawn(lines.join("\n"));
    const before = drawings;
    view.scrollDOM.scrollTop = 1e6;
    view.scrollDOM.dispatchEvent(new Event("scroll"));
    await vi.waitFor(() => expect(drawings).toBeGreaterThan(before));
    const canvas = map(view).querySelector("canvas") as HTMLCanvasElement;
    const last = Math.max(...bars.map(({ y }) => y));
    expect(last + shift(canvas)).toBeGreaterThan(695);
    expect(last + shift(canvas)).toBeLessThan(700);
    expect(shift(slider(view))).toBe(600);
  });

  it("scrolls to the place it is pressed at, and drags from where it is grabbed", async () => {
    const view = await drawn();
    const { scrollDOM } = view;
    press(view, "pointerdown", 150);
    expect(scrollDOM.scrollTop).toBeCloseTo(700);
    press(view, "pointermove", 100);
    expect(scrollDOM.scrollTop).toBeCloseTo(350);
    expect(map(view).classList.contains("cm-minimapDragged")).toBe(true);
    press(view, "pointerup", 100);
    press(view, "pointermove", 0);
    expect(scrollDOM.scrollTop).toBeCloseTo(350);
    expect(map(view).classList.contains("cm-minimapDragged")).toBe(false);
    press(view, "pointerdown", 60);
    expect(scrollDOM.scrollTop).toBeCloseTo(350);
    press(view, "pointerup", 60);
    press(view, "pointerdown", 0, 2);
    expect(scrollDOM.scrollTop).toBeCloseTo(350);
  });

  it("leaves the focus in the editor", async () => {
    const view = await drawn();
    const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    map(view).dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it("stays out of a narrow pane and comes back when the pane grows", async () => {
    room = 400;
    const view = mount(DOC.join("\n"));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(map(view).style.display).toBe("none");
    expect(bars).toEqual([]);
    room = 900;
    view.dispatch({ changes: { from: 0, insert: "\n\n\n" } });
    await vi.waitFor(() => expect(map(view).style.display).toBe(""));
    await vi.waitFor(() => expect(bars.length).toBeGreaterThan(0));
  });

  it("makes way for Visual mode", async () => {
    const visual = new Compartment();
    const view = await drawn(DOC.join("\n"), [visual.of(visualModeActive.of(false))]);
    expect(view.dom.style.getPropertyValue("--cm-minimap-room")).toContain("108px");
    view.dispatch({ effects: visual.reconfigure(visualModeActive.of(true)) });
    await vi.waitFor(() => expect(map(view).style.display).toBe("none"));
    expect(view.dom.style.getPropertyValue("--cm-minimap-room")).toBe("0px");
  });

  it("keeps the caret clear of itself and of the room beside it without waiting for an edit", async () => {
    const view = await drawn();
    const margin = () =>
      Math.max(...view.state.facet(EditorView.scrollMargins).map((provide) => provide(view)?.right ?? 0));
    expect(margin()).toBe(118);
    setEditorEndRoom(view, "2rem");
    await vi.waitFor(() => expect(margin()).toBe(96 + 8 + 36));
  });

  it("redraws when the tab size changes", async () => {
    const tabs = new Compartment();
    const view = await drawn("\tword", [tabs.of(EditorState.tabSize.of(2))]);
    expect(row(0)[0].x).toBe(2);
    view.dispatch({ effects: tabs.reconfigure(EditorState.tabSize.of(6)) });
    await vi.waitFor(() => expect(row(0)[0].x).toBe(6));
  });

  it("stops dragging on lostpointercapture and ignores other pointers", async () => {
    const view = await drawn();
    const pointer = (type: string, clientY: number, pointerId: number) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientY });
      Object.defineProperty(event, "pointerId", { value: pointerId });
      map(view).dispatchEvent(event);
    };
    pointer("pointerdown", 150, 1);
    expect(view.scrollDOM.scrollTop).toBeCloseTo(700);
    pointer("pointermove", 50, 2);
    expect(view.scrollDOM.scrollTop).toBeCloseTo(700);
    pointer("pointerup", 50, 2);
    expect(map(view).classList.contains("cm-minimapDragged")).toBe(true);
    map(view).dispatchEvent(new Event("lostpointercapture"));
    expect(map(view).classList.contains("cm-minimapDragged")).toBe(false);
    pointer("pointermove", 0, 1);
    expect(view.scrollDOM.scrollTop).toBeCloseTo(700);
  });

  it("takes everything with it when it is turned off", async () => {
    const slot = new Compartment();
    const view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc: DOC.join("\n"), extensions: slot.of(minimap) }),
    });
    views.push(view);
    await vi.waitFor(() => expect(bars.length).toBeGreaterThan(0));
    view.dispatch({ changes: { from: 0, insert: "x" }, effects: slot.reconfigure([]) });
    expect(map(view)).toBeNull();
    expect(view.dom.style.getPropertyValue("--cm-minimap-room")).toBe("");
  });
});
