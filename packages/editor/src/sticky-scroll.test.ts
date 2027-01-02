// @vitest-environment jsdom

import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { openSearchPanel } from "@codemirror/search";
import { vscodeSearch } from "./search-panel";
import { syntaxTree } from "@codemirror/language";
import { stickyScroll } from "./sticky-scroll";
import { typstStickySource } from "./sticky-structure";
import { latexTreeSupport } from "./latex-tree";
import { loadTypstParser, typstLanguage } from "./typst";
import { englishEditorMessage } from "./test-messages";
import { EDITOR_LINE_HEIGHT_CSS } from "./theme";

let view: EditorView | null = null;

afterEach(() => {
  view?.destroy();
  view = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const DOC = [
  "\\section{Results}",
  "\\begin{figure}",
  "body line",
  "body line",
  "\\end{figure}",
].join("\n");

/**
 * jsdom reports zero for every measurement, so the plugin has to be told where
 * the viewport is. These stubs stand in for the two geometry reads it makes.
 */
function mount(topLine: number, extensions: Extension[] = [], doc = DOC) {
  const parent = document.createElement("div");
  document.body.append(parent);
  view = new EditorView({
    parent,
    state: EditorState.create({ doc, extensions: [...extensions, stickyScroll()] }),
  });
  vi.spyOn(view.scrollDOM, "getBoundingClientRect").mockReturnValue({
    top: 0,
    left: 0,
    width: 800,
    height: 400,
    bottom: 400,
    right: 800,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  vi.spyOn(view, "lineBlockAtHeight").mockReturnValue({
    from: view.state.doc.line(topLine).from,
  } as ReturnType<EditorView["lineBlockAtHeight"]>);
  return view;
}

function withRangeGeometry() {
  const proto = Range.prototype as unknown as Record<string, unknown>;
  const added = ["getClientRects", "getBoundingClientRect"].filter((name) => !(name in proto));
  const empty = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) };
  for (const name of added) {
    Object.defineProperty(proto, name, {
      configurable: true,
      value: name === "getClientRects" ? () => Object.assign([], { item: () => null }) : () => empty,
    });
  }
  return {
    restore() {
      for (const name of added) delete proto[name];
    },
  };
}

beforeAll(async () => {
  await loadTypstParser();
});

describe("stickyScroll", () => {
  it("pins a heading with its right-to-left title isolated", async () => {
    const heading = String.raw`\section{مقدمه}`;
    const mounted = mount(3, [], [heading, "a", "b", "c"].join("\n"));
    await vi.waitFor(() => expect(mounted.dom.querySelector(".cm-stickyCode")).not.toBeNull());
    const code = mounted.dom.querySelector<HTMLElement>(".cm-stickyCode");
    expect(code?.dir).toBe("");
    expect(code?.textContent).toBe(heading);
    expect(code?.querySelector(".cm-rtl-markup")?.textContent).toBe("مقدمه");
    expect(code?.querySelector(".cm-rtl-markup .cm-rtl-text")?.textContent).toBe("مقدمه");
  });

  it("mounts an overlay into the editor and removes it on destroy", () => {
    const mounted = mount(1);
    const container = mounted.dom.querySelector(".cm-stickyScroll");
    expect(container).not.toBeNull();
    expect(getComputedStyle(container as HTMLElement).lineHeight).toBe(EDITOR_LINE_HEIGHT_CSS);

    mounted.destroy();
    view = null;
    expect(document.querySelector(".cm-stickyScroll")).toBeNull();
  });

  it("pins the enclosing section and environment with their line numbers", async () => {
    const mounted = mount(3);
    await new Promise(requestAnimationFrame);

    const rows = [...mounted.dom.querySelectorAll(".cm-stickyRow")];
    expect(rows.map((row) => row.querySelector(".cm-stickyLineNo")?.textContent)).toEqual([
      "1",
      "2",
    ]);
    expect(rows[0].textContent).toContain("\\section{Results}");
    expect(rows[1].textContent).toContain("\\begin{figure}");
  });

  it("takes its scopes from the first line below its own rows, not from a line they hide", async () => {
    const lines = Array.from({ length: 130 }, () => "text");
    lines[0] = "\\section{Method}";
    lines[64] = "\\subsection{Participants}";
    lines[75] = "\\begin{table}[t]";
    lines[82] = "\\begin{tabular}{llrr}";
    lines[112] = "\\end{tabular}";
    lines[113] = "\\end{table}";
    lines[114] = "";
    lines[115] = "\\subsection{Tasks and apparatus}";
    const pinned = async (topLine: number) => {
      const mounted = mount(topLine, [], lines.join("\n"));
      vi.spyOn(mounted, "defaultLineHeight", "get").mockReturnValue(20);
      vi.spyOn(mounted, "lineBlockAtHeight").mockImplementation(
        (height) => ({ from: mounted.state.doc.line(topLine + Math.floor(height / 20)).from }) as ReturnType<EditorView["lineBlockAtHeight"]>,
      );
      mounted.scrollDOM.dispatchEvent(new Event("scroll"));
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      const rows = [...mounted.dom.querySelectorAll(".cm-stickyRow .cm-stickyLineNo")].map((row) => row.textContent);
      mounted.destroy();
      view = null;
      document.body.replaceChildren();
      return rows;
    };

    expect(await pinned(113)).toEqual(["1", "65"]);
    expect(await pinned(115)).toEqual(["1"]);
    expect(await pinned(116)).toEqual(["1", "116"]);
  });

  it("pins nothing at the top of the document", async () => {
    const mounted = mount(1);
    await new Promise(requestAnimationFrame);

    expect(mounted.dom.querySelectorAll(".cm-stickyRow")).toHaveLength(0);
  });

  it("stops pinning a scope the reader has scrolled past", async () => {
    const mounted = mount(5);
    await new Promise(requestAnimationFrame);

    const rows = [...mounted.dom.querySelectorAll(".cm-stickyRow")];
    expect(rows.map((row) => row.querySelector(".cm-stickyLineNo")?.textContent)).toEqual([
      "1",
      "2",
    ]);
  });

  it("jumps to the pinned line when its row is pressed", async () => {
    const mounted = mount(3);
    await new Promise(requestAnimationFrame);
    vi.spyOn(mounted, "lineBlockAt").mockReturnValue({ top: 42 } as ReturnType<EditorView["lineBlockAt"]>);
    const row = mounted.dom.querySelectorAll<HTMLElement>(".cm-stickyRow")[1];
    const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    row.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    expect(mounted.scrollDOM.scrollTop).toBe(42);
  });

  it("clears parent sticky rows above a nested row when jumping to it", async () => {
    const mounted = mount(3);
    await new Promise(requestAnimationFrame);
    vi.spyOn(mounted, "lineBlockAt").mockReturnValue({ top: 120 } as ReturnType<EditorView["lineBlockAt"]>);
    const row = mounted.dom.querySelectorAll<HTMLElement>(".cm-stickyRow")[1];
    Object.defineProperty(row, "offsetTop", { configurable: true, value: 26 });
    row.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    expect(mounted.scrollDOM.scrollTop).toBe(94);
  });

  it("tells scrolling how much of the editor the pinned rows cover", async () => {
    const mounted = mount(3);
    await new Promise(requestAnimationFrame);
    const container = mounted.dom.querySelector(".cm-stickyScroll");
    if (!(container instanceof HTMLElement)) throw new Error("the overlay is missing");
    const covered = () => Math.max(0, ...mounted.state.facet(EditorView.scrollMargins).map((margin) => margin(mounted)?.top ?? 0));
    expect(covered()).toBe(0);

    Object.defineProperty(container, "offsetHeight", { configurable: true, value: 44 });

    expect(covered()).toBe(44);
  });

  it("keeps the pinned rows when an edit leaves the scopes unchanged", async () => {
    const mounted = mount(3);
    await new Promise(requestAnimationFrame);
    const before = mounted.dom.querySelectorAll(".cm-stickyRow")[0];
    mounted.dispatch({ changes: { from: mounted.state.doc.line(3).from, insert: "x" } });
    await new Promise(requestAnimationFrame);
    const rows = mounted.dom.querySelectorAll(".cm-stickyRow");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toBe(before);
  });

  it("stacks the pinned rows over the text but under the search panel and dialogs", () => {
    const mounted = mount(1, [vscodeSearch(englishEditorMessage)]);
    expect(openSearchPanel(mounted)).toBe(true);
    const zIndex = (selector: string) =>
      Number(getComputedStyle(mounted.dom.querySelector(selector) as HTMLElement).zIndex);

    const pinned = zIndex(".cm-stickyScroll");
    expect(pinned).toBeGreaterThan(zIndex(".cm-scroller"));
    expect(pinned).toBeLessThan(zIndex(".cm-panels-top"));
    expect(pinned).toBeLessThan(80);
    expect(getComputedStyle(mounted.dom).isolation).not.toBe("isolate");
  });

  it("gives pinned rows more room than a document line", async () => {
    const mounted = mount(3);
    await new Promise(requestAnimationFrame);

    const row = mounted.dom.querySelector(".cm-stickyRow") as HTMLElement;
    expect(getComputedStyle(row).paddingTop).toBe("0.25em");
    expect(getComputedStyle(row).paddingBottom).toBe("0.25em");
  });

  it.each([
    ["plain lines", []],
    ["lines with a hanging indent", EditorView.theme({ ".cm-line": { paddingLeft: "40px", textIndent: "-34px" } })],
  ])("lines a pinned row up with the line numbers and the text of %s", async (_name, extension) => {
    const mounted = mount(3, [lineNumbers(), extension]);
    const measure = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      const box = (right: number) =>
        ({ left: 0, right, width: right, top: 0, bottom: 20, height: 20, x: 0, y: 0 }) as DOMRect;
      if (this.classList.contains("cm-gutterElement")) return box(40);
      if (this.classList.contains("cm-gutters")) return box(60);
      return measure.call(this);
    });
    await new Promise(requestAnimationFrame);

    const padding = (selector: string, side: "paddingLeft" | "paddingRight") =>
      Number.parseFloat(getComputedStyle(mounted.dom.querySelector(selector) as HTMLElement)[side]) || 0;
    const digitsEnd = 40 - padding(".cm-lineNumbers .cm-gutterElement", "paddingRight");
    const textStart = 60 + padding(".cm-content", "paddingLeft") + 6;

    const number = mounted.dom.querySelector(".cm-stickyLineNo") as HTMLElement;
    const code = mounted.dom.querySelector(".cm-stickyCode") as HTMLElement;
    expect(number.style.width).toBe(`${digitsEnd}px`);
    expect(number.style.paddingRight).toBe("0px");
    expect(code.style.marginLeft).toBe(`${textStart - digitsEnd}px`);
    expect(textStart - digitsEnd).toBeGreaterThan(20);
  });

  it("pins Typst headings once the lazily loaded parser has produced a tree", async () => {
    const parent = document.createElement("div");
    document.body.append(parent);
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc: ["= Results", "== Details", "body line", "body line"].join("\n"),
        extensions: [typstLanguage(), stickyScroll(typstStickySource)],
      }),
    });
    const mounted = view;
    vi.spyOn(mounted.scrollDOM, "getBoundingClientRect").mockReturnValue({
      top: 0,
      left: 0,
      width: 800,
      height: 400,
      bottom: 400,
      right: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    vi.spyOn(mounted, "lineBlockAtHeight").mockReturnValue({
      from: mounted.state.doc.line(3).from,
    } as ReturnType<EditorView["lineBlockAtHeight"]>);

    await vi.waitFor(() => expect(syntaxTree(mounted.state).type.name).toBe("Source"), {
      timeout: 5_000,
    });
    await vi.waitFor(() => {
      const rows = [...mounted.dom.querySelectorAll(".cm-stickyRow")];
      expect(rows.map((row) => row.querySelector(".cm-stickyLineNo")?.textContent)).toEqual(["1", "2"]);
    });
    expect(mounted.dom.querySelector(".cm-stickyRow")?.textContent).toContain("= Results");
  });

  it("measures the gutter columns once while scrolling within one geometry", async () => {
    const rangeRects = withRangeGeometry();
    onTestFinished(rangeRects.restore);
    const box = (width: number) =>
      ({ top: 0, left: 0, right: width, bottom: 20, width, height: 20, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return this.classList.contains("cm-gutterElement") ? box(24) : box(0);
    });
    const mounted = mount(3, [lineNumbers()]);
    const gutterReads = () =>
      reads.mock.calls.filter(([element]) => (element as Element).classList.contains("cm-gutterElement")).length;
    const reads = vi.spyOn(window, "getComputedStyle");
    const scroll = async (times: number) => {
      for (let index = 0; index < times; index++) {
        mounted.scrollDOM.dispatchEvent(new Event("scroll"));
        await new Promise(requestAnimationFrame);
      }
    };
    await new Promise(requestAnimationFrame);
    await scroll(2);
    const settled = gutterReads();
    expect(settled).toBeGreaterThan(0);
    await scroll(6);
    expect(gutterReads()).toBe(settled);

    mounted.dispatch({ changes: { from: mounted.state.doc.length, insert: "\nmore" } });
    await new Promise(requestAnimationFrame);
    expect(gutterReads()).toBe(settled + 1);
  });

  it("does not throw when a large document shrinks before the deferred rescan runs", async () => {
    const lines = Array.from({ length: 5_200 }, (_, i) => (i === 5_100 ? "\\section{Tail}" : "text"));
    const mounted = mount(5_150, [], lines.join("\n"));
    await new Promise(requestAnimationFrame);
    expect(mounted.dom.querySelectorAll(".cm-stickyRow")).toHaveLength(1);

    const cutFrom = mounted.state.doc.line(5_050).from;
    vi.spyOn(mounted, "lineBlockAtHeight").mockReturnValue({
      from: mounted.state.doc.line(5_040).from,
    } as ReturnType<EditorView["lineBlockAtHeight"]>);
    mounted.dispatch({ changes: { from: cutFrom, to: mounted.state.doc.length } });
    await new Promise(requestAnimationFrame);

    expect(mounted.dom.querySelectorAll(".cm-stickyRow")).toHaveLength(0);
  });

  it("pins only the active section and equation in a LaTeX editor with inline matrices and verbatim text", async () => {
    const doc = [
      "\\section{Platform Motion Estimation and Prediction}",
      "\\subsection{Extended Kalman Filter}",
      "\\subsubsection{Process Noise}",
      "The covariance is $Q = \\begin{bmatrix} q_1 & 0 \\\\ 0 & q_2 \\end{bmatrix}$.",
      "Use \\verb|\\begin{align}| in display math.",
      "\\section{Controller Design}",
      "\\subsection{Proportional-Derivative Control}",
      "The gain is $K = \\begin{bmatrix} k_p & k_d \\end{bmatrix}$ for tuning.",
      "\\section{Monte Carlo Evaluation}",
      "\\begin{equation}",
      "  e = x - x_{\\text{ref}}",
      "\\end{equation}",
    ].join("\n");
    const mounted = mount(11, [latexTreeSupport()], doc);
    await new Promise(requestAnimationFrame);

    const rows = [...mounted.dom.querySelectorAll(".cm-stickyRow")];
    expect(rows.map((row) => row.querySelector(".cm-stickyLineNo")?.textContent)).toEqual([
      "9",
      "10",
    ]);
    expect(rows[0].textContent).toContain("\\section{Monte Carlo Evaluation}");
    expect(rows[1].textContent).toContain("\\begin{equation}");
  });
});
