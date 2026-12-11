// @vitest-environment jsdom

import { EditorState } from "@codemirror/state";
import { type Decoration, EditorView, type WidgetType } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";
import { latexTreeSupport } from "../../latex-tree";
import { stubRangeGeometry } from "../../test-geometry";
import { installEnglishEditorMessages } from "../../test-messages";
import { visualAtomicField } from "../atomic-decorations";
import { visualMode } from "../index";
import { parsedState } from "../test-document";
import type { VisualPicture, VisualPorts } from "../types";

installEnglishEditorMessages();
stubRangeGeometry();

let mounted: EditorView | null = null;

afterEach(() => {
  mounted?.destroy();
  mounted = null;
  document.body.replaceChildren();
});

const PREAMBLE = String.raw`\documentclass{article}
\usepackage{tikz}`;
const PICTURE = String.raw`\begin{tikzpicture}
\draw (0,0) -- (1,1);
\end{tikzpicture}`;

function documentWith(body: string): string {
  return `${PREAMBLE}\n\\begin{document}\n${body}\n\\end{document}\n`;
}

function portsDrawing(picture: Promise<VisualPicture>): VisualPorts & { renderPicture: ReturnType<typeof vi.fn> } {
  return { resolveImage: async () => null, renderPicture: vi.fn(() => picture) };
}

function stateFor(doc: string, ports: VisualPorts, cursor = 0): EditorState {
  return parsedState(
    EditorState.create({
      doc,
      selection: { anchor: cursor },
      extensions: [latexTreeSupport(), visualMode(ports)],
    }),
  );
}

function pictures(state: EditorState): { from: number; to: number; widget: WidgetType }[] {
  const found: { from: number; to: number; widget: WidgetType }[] = [];
  const cursor = state.field(visualAtomicField).decorations.iter();
  while (cursor.value) {
    const spec = (cursor.value as Decoration).spec;
    if (spec.widget?.constructor.name === "PictureWidget") found.push({ from: cursor.from, to: cursor.to, widget: spec.widget });
    cursor.next();
  }
  return found;
}

function mount(state: EditorState): EditorView {
  mounted = new EditorView({ state, parent: document.body });
  return mounted;
}

describe("visual TikZ pictures", () => {
  it("draws a picture on its own lines in place of its source, with the document's preamble", async () => {
    const doc = documentWith(String.raw`\begin{figure}
\centering
${PICTURE}%
\caption{A line.}
\end{figure}`);
    const ports = portsDrawing(Promise.resolve({ url: "data:image/svg+xml,<svg/>" }));
    const state = stateFor(doc, ports);
    const [found] = pictures(state);
    expect(doc.slice(found.from, found.to)).toBe(`${PICTURE}%`);
    const view = mount(state);
    const host = found.widget.toDOM(view);
    document.body.append(host);
    expect(host.textContent).toBe("Drawing the picture");
    await vi.waitFor(() => expect(host.dataset.state).toBe("drawn"));
    expect(ports.renderPicture).toHaveBeenCalledWith(PICTURE, PREAMBLE);
    const image = host.querySelector("img");
    expect(image?.getAttribute("src")).toBe("data:image/svg+xml,<svg/>");
    image?.dispatchEvent(new Event("load"));
    expect(found.widget.estimatedHeight).toBeGreaterThan(0);
    expect(found.widget.ignoreEvent(new MouseEvent("mouseup"))).toBe(false);
    expect(found.widget.ignoreEvent(new MouseEvent("mousedown"))).toBe(true);
  });

  it("remembers the drawn height of the last hundred pictures", async () => {
    const box = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 123));
    const ports = portsDrawing(Promise.resolve({ url: "data:image/svg+xml,<svg/>" }));
    const state = stateFor(documentWith(PICTURE), ports);
    const view = mount(state);
    const Picture = pictures(state)[0].widget.constructor as new (source: string, preamble: string, ports: VisualPorts) => WidgetType;
    const drawn: WidgetType[] = [];
    for (let index = 0; index <= 100; index += 1) {
      const widget = new Picture(`picture ${index}`, "", ports);
      const host = widget.toDOM(view);
      document.body.append(host);
      await vi.waitFor(() => expect(host.dataset.state).toBe("drawn"), { interval: 1 });
      host.querySelector("img")?.dispatchEvent(new Event("load"));
      host.remove();
      drawn.push(widget);
    }
    box.mockRestore();
    expect(drawn[100].estimatedHeight).toBe(123);
    expect(drawn[0].estimatedHeight).toBe(160);
  });

  it("says why a picture could not be drawn, whether the port answers or throws", async () => {
    const answers: (() => Promise<VisualPicture>)[] = [
      () => Promise.resolve({ error: "Line 2: Undefined control sequence." }),
      () => Promise.reject(new Error("Line 2: Undefined control sequence.")),
    ];
    for (const answer of answers) {
      const ports: VisualPorts = { resolveImage: async () => null, renderPicture: answer };
      const state = stateFor(documentWith(PICTURE), ports);
      const [found] = pictures(state);
      const host = found.widget.toDOM(mount(state));
      document.body.append(host);
      await vi.waitFor(() => expect(host.dataset.state).toBe("failed"));
      expect(host.textContent).toBe("This picture could not be drawn. Line 2: Undefined control sequence.");
      mounted?.destroy();
      mounted = null;
    }
  });

  it("ignores an answer that arrives after the picture left the page", async () => {
    let finish!: (picture: VisualPicture) => void;
    const state = stateFor(documentWith(PICTURE), portsDrawing(new Promise((resolve) => (finish = resolve))));
    const [found] = pictures(state);
    const host = found.widget.toDOM(mount(state));
    finish({ url: "data:image/svg+xml,<svg/>" });
    await Promise.resolve();
    await Promise.resolve();
    expect(host.dataset.state).toBeUndefined();
  });

  it("shows the source while the caret is in the picture, and when nothing can draw it", () => {
    const doc = documentWith(PICTURE);
    const ports = portsDrawing(Promise.resolve({ url: "x" }));
    expect(pictures(stateFor(doc, ports, doc.indexOf(String.raw`\draw`)))).toHaveLength(0);
    expect(pictures(stateFor(doc, { resolveImage: async () => null }))).toHaveLength(0);
  });

  it("leaves pictures that share a line or draw over the page as source", () => {
    const ports = portsDrawing(Promise.resolve({ url: "x" }));
    expect(pictures(stateFor(documentWith(String.raw`Inline \begin{tikzpicture}\draw (0,0) circle (1);\end{tikzpicture}`), ports))).toHaveLength(0);
    const overlay = String.raw`\begin{tikzpicture}[remember picture,overlay]
\node at (current page.center) {Draft};
\end{tikzpicture}`;
    expect(pictures(stateFor(documentWith(overlay), ports))).toHaveLength(0);
  });

  it("treats two drawings of the same source and preamble as the same widget", () => {
    const ports = portsDrawing(Promise.resolve({ url: "x" }));
    const [first] = pictures(stateFor(documentWith(PICTURE), ports));
    const [second] = pictures(stateFor(documentWith(`${PICTURE}\n`), ports));
    const [other] = pictures(stateFor(documentWith(PICTURE.replace("1,1", "2,2")), ports));
    expect(first.widget.eq(second.widget)).toBe(true);
    expect(first.widget.eq(other.widget)).toBe(false);
  });

  it("passes no preamble for a file without its own document class", () => {
    const ports = portsDrawing(Promise.resolve({ url: "x" }));
    const state = stateFor(`${PICTURE}\n`, ports, PICTURE.length + 1);
    const [found] = pictures(state);
    found.widget.toDOM(mount(state));
    expect(ports.renderPicture).toHaveBeenCalledWith(PICTURE, "");
  });

  it("hides the begin and end lines of the panels inside a figure", () => {
    const doc = documentWith(String.raw`\begin{figure}
\begin{minipage}{0.45\linewidth}
Left panel.
\end{minipage}
\end{figure}`);
    const state = stateFor(doc, { resolveImage: async () => null });
    const hidden: string[] = [];
    const cursor = state.field(visualAtomicField).decorations.iter();
    while (cursor.value) {
      if (!(cursor.value as Decoration).spec.widget && cursor.to > cursor.from) hidden.push(doc.slice(cursor.from, cursor.to));
      cursor.next();
    }
    expect(hidden).toContain(String.raw`\begin{minipage}{0.45\linewidth}`);
    expect(hidden).toContain(String.raw`\end{minipage}`);
  });
});
