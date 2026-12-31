import { syntaxTree } from "@codemirror/language";
import type { EditorState, Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { NodeType, Tree } from "@lezer/common";
import { highlightTree } from "@lezer/highlight";
import { loadsDocument } from "./collaboration";
import { editorColor, SYNTAX_ROLES, type SyntaxRole } from "./color-roles";
import {
  layoutLine,
  type MinimapGeometry,
  type MinimapInput,
  minimapGeometry,
  type RoleSpan,
  scrollAfterDrag,
  scrollCenteredOn,
} from "./minimap-layout";
import { END_ROOM, editorEndRoomPx, endRoomChanged, minimapRoomChanged, textBlock } from "./scroll-surface";
import { MINIMAP_ROOM } from "./sticky-scroll";
import { syntaxRoleHighlighter } from "./syntax-colors";
import { rtlLineStarts } from "./text-direction";
import { watchEditorTheme } from "./theme-watcher";
import { visualModeActive } from "./visual/facets";

const ROW = 2;
const BAR_SHARE = 0.75;
const MAX_WIDTH = 100;
const MIN_EDITOR_WIDTH = 480;
const INSET = 8;
const SCROLLBAR = 10;
const OVERSCAN = 0.5;
const REDRAW_MS = 120;
const TEXT_ALPHA = 0.6;
const HEADING = SYNTAX_ROLES.indexOf("heading") + 1;

interface Row {
  readonly first: number;
  readonly count: number;
  readonly from: number;
  readonly text: string;
}

interface Picture {
  readonly first: number;
  readonly last: number;
  readonly lines: readonly Row[];
  readonly spans: readonly (readonly RoleSpan[])[];
  readonly rtl: ReadonlySet<number>;
  readonly parsed: boolean;
}

function endOf({ from, text }: Row): number {
  return from + text.length;
}

function linesBetween(view: EditorView, first: number, last: number, columns: number): Row[] {
  const { doc } = view.state;
  const rowHeight = view.defaultLineHeight;
  const lines: Row[] = [];
  for (let block = view.lineBlockAtHeight(first * rowHeight); ; block = view.lineBlockAt(block.to + 1)) {
    const text = textBlock(block);
    const row = Math.round(text.top / rowHeight);
    if (row >= last) break;
    if (row !== lines.at(-1)?.first) {
      const { from } = text;
      const count = Math.max(1, Math.round(text.height / rowHeight));
      const to = Math.min(doc.lineAt(from).to, from + count * columns);
      lines.push({ first: row, count, from, text: doc.sliceString(from, to) });
    }
    if (block.to >= doc.length) break;
  }
  return lines;
}

function highlightBetween(
  tree: Tree,
  at: number,
  from: number,
  to: number,
  found: (from: number, to: number, role: SyntaxRole) => void,
): void {
  tree.children.forEach((child, index) => {
    const start = at + tree.positions[index];
    if (start >= to || start + child.length <= from) return;
    if (child instanceof Tree && child.type.isAnonymous) {
      highlightBetween(child, start, from, to, found);
      return;
    }
    const part = child instanceof Tree ? child : new Tree(NodeType.none, [child], [0], child.length);
    highlightTree(
      part,
      syntaxRoleHighlighter,
      (begin, end, role) => found(begin + start, end + start, role.split(" ")[0] as SyntaxRole),
      Math.max(0, from - start),
      Math.min(child.length, to - start),
    );
  });
}

function rolesOf(state: EditorState, lines: readonly Row[]): RoleSpan[][] {
  const tree = syntaxTree(state);
  const spans: RoleSpan[][] = lines.map(() => []);
  for (let index = 0; index < lines.length; ) {
    const { from } = lines[index];
    let line = index;
    while (lines[index + 1]?.from === endOf(lines[index]) + 1) index += 1;
    highlightBetween(tree, 0, from, endOf(lines[index]), (start, end, id) => {
      const role = SYNTAX_ROLES.indexOf(id) + 1;
      while (endOf(lines[line]) <= start) line += 1;
      for (let at = line; at <= index && lines[at].from < end; at += 1) {
        spans[at].push({ from: start - lines[at].from, to: end - lines[at].from, role });
      }
    });
    index += 1;
  }
  return spans;
}

class Minimap {
  width = 0;
  private readonly dom = document.createElement("div");
  private readonly canvas = document.createElement("canvas");
  private readonly slider = document.createElement("div");
  private readonly unwatch: () => void;
  private columns = 0;
  private colors: readonly string[] | null = null;
  private drawn: { first: number; last: number; ratio: number; parsed: boolean } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private drag: { readonly id: number; readonly pointer: number; readonly scroll: number } | null = null;
  private destroyed = false;

  constructor(private readonly view: EditorView) {
    this.dom.className = "cm-minimap";
    this.dom.setAttribute("aria-hidden", "true");
    this.slider.className = "cm-minimapSlider";
    this.dom.append(this.canvas, this.slider);
    this.dom.style.display = "none";
    this.dom.addEventListener("mousedown", (event) => event.preventDefault());
    this.dom.addEventListener("pointerdown", this.press);
    this.dom.addEventListener("pointermove", this.move);
    this.dom.addEventListener("pointerup", this.release);
    this.dom.addEventListener("pointercancel", this.release);
    this.dom.addEventListener("lostpointercapture", this.release);
    view.scrollDOM.append(this.dom);
    view.scrollDOM.addEventListener("scroll", this.refresh, { passive: true });
    window.addEventListener("resize", this.onWindowResize);
    this.unwatch = watchEditorTheme(view, () => {
      this.colors = null;
      this.redraw();
    });
    this.resize();
  }

  update(update: ViewUpdate) {
    const endRoomUpdated = update.transactions.some((transaction) =>
      transaction.effects.some((effect) => effect.is(endRoomChanged)),
    );
    if (
      update.geometryChanged ||
      endRoomUpdated ||
      update.state.facet(visualModeActive) !== update.startState.facet(visualModeActive)
    ) {
      this.resize();
    }
    if (loadsDocument(update) || update.state.tabSize !== update.startState.tabSize) this.redraw();
    else if (update.docChanged || update.heightChanged || this.recolored(update)) this.redrawSoon();
  }

  destroy() {
    this.destroyed = true;
    if (this.timer !== null) clearTimeout(this.timer);
    this.unwatch();
    window.removeEventListener("resize", this.onWindowResize);
    this.view.scrollDOM.removeEventListener("scroll", this.refresh);
    this.view.dom.style.removeProperty(MINIMAP_ROOM);
    this.dom.remove();
  }

  private readonly onWindowResize = () => {
    if (this.drawn && this.drawn.ratio !== devicePixelRatio) this.refresh();
  };

  private notifyRoomChanged() {
    queueMicrotask(() => {
      if (!this.destroyed) this.view.dispatch({ effects: minimapRoomChanged.of(null) });
    });
  }

  private readonly refresh = () => {
    this.view.requestMeasure({
      key: this.refresh,
      read: () => this.read(),
      write: (frame) => frame && this.paint(frame.geometry, frame.picture),
    });
  };

  private readonly redraw = () => {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.drawn = null;
    this.refresh();
  };

  private redrawSoon() {
    this.timer ??= setTimeout(this.redraw, REDRAW_MS);
  }

  private recolored(update: ViewUpdate): boolean {
    const tree = syntaxTree(update.state);
    const before = syntaxTree(update.startState);
    return tree !== before && !(this.drawn?.parsed && tree.length > before.length);
  }

  private resize() {
    this.view.requestMeasure({
      key: this,
      read: (view) => {
        const room = view.scrollDOM.clientWidth;
        if (view.state.facet(visualModeActive) || room < MIN_EDITOR_WIDTH) return 0;
        const text = room - view.contentDOM.offsetLeft - Math.max(SCROLLBAR, editorEndRoomPx(view)) - INSET;
        return Math.max(0, Math.floor(text / (view.defaultCharacterWidth / view.scaleX + 1)));
      },
      write: (columns, view) => {
        const width = Math.min(MAX_WIDTH, columns);
        const previousWidth = this.width;
        this.width = width && width + INSET + Math.max(SCROLLBAR, editorEndRoomPx(view));
        if (this.width !== previousWidth) this.notifyRoomChanged();
        if (columns === this.columns) {
          if (this.drawn && this.drawn.ratio !== devicePixelRatio) this.refresh();
          return;
        }
        this.columns = columns;
        this.dom.style.display = width ? "" : "none";
        this.canvas.style.width = `${width}px`;
        const room = `calc(${width + INSET}px + max(${SCROLLBAR}px, var(${END_ROOM}, 0px)))`;
        view.dom.style.setProperty(MINIMAP_ROOM, width ? room : "0px");
        if (this.drawn) this.redrawSoon();
        else this.refresh();
      },
    });
  }

  private input(): MinimapInput {
    const { view } = this;
    return {
      content: view.contentHeight / view.scaleY,
      viewport: view.scrollDOM.clientHeight,
      scroll: view.scrollDOM.scrollTop,
      scale: (ROW * view.scaleY) / view.defaultLineHeight,
    };
  }

  private read(): { geometry: MinimapGeometry; picture: Picture | null } | null {
    const input = this.input();
    if (this.width === 0 || input.viewport === 0) return null;
    const geometry = minimapGeometry(input);
    const top = Math.floor(geometry.offset / ROW);
    const bottom = Math.ceil(Math.min(input.content * input.scale, geometry.offset + input.viewport) / ROW);
    const { drawn, view } = this;
    if (drawn?.ratio === devicePixelRatio && drawn.first <= top && drawn.last >= bottom) {
      return { geometry, picture: null };
    }
    const spare = Math.ceil((bottom - top) * OVERSCAN);
    const first = Math.max(0, top - spare);
    const last = bottom + spare;
    const lines = linesBetween(view, first, last, this.columns);
    const end = lines.at(-1);
    const parsed = !end || syntaxTree(view.state).length >= endOf(end);
    const rtl = rtlLineStarts(
      view.state,
      lines.map((line) => ({ from: line.from, to: endOf(line) })),
    );
    return { geometry, picture: { first, last, lines, spans: rolesOf(view.state, lines), rtl, parsed } };
  }

  private paint({ offset, slider }: MinimapGeometry, picture: Picture | null) {
    if (picture) this.draw(picture);
    if (!this.drawn) return;
    const top = this.drawn.first * ROW - offset;
    this.canvas.style.transform = `translateY(${Math.round(top * devicePixelRatio) / devicePixelRatio}px)`;
    this.slider.style.height = `${slider.height}px`;
    this.slider.style.transform = `translateY(${slider.top}px)`;
  }

  private draw({ first, last, lines, spans, rtl, parsed }: Picture) {
    const context = this.canvas.getContext("2d");
    if (!context) return;
    const ratio = devicePixelRatio;
    const width = Math.min(MAX_WIDTH, this.columns);
    const squeeze = width / this.columns;
    const bar = Math.max(1, Math.floor(ROW * ratio * BAR_SHARE)) / ratio;
    const colors = (this.colors ??= this.readColors());
    this.canvas.style.height = `${(last - first) * ROW}px`;
    this.canvas.width = Math.round(width * ratio);
    this.canvas.height = Math.round((last - first) * ROW * ratio);
    context.scale(ratio, ratio);
    const { tabSize } = this.view.state;
    const bars: number[][] = colors.map(() => []);
    lines.forEach((line, index) => {
      const rows = Math.min(line.count, (lines[index + 1]?.first ?? Number.POSITIVE_INFINITY) - line.first);
      const mirrored = rtl.has(line.from);
      layoutLine(line.text, spans[index], { columns: this.columns, rows, tabSize }, (row, column, cells, role) => {
        const x = mirrored ? this.columns - column - cells : column;
        bars[role].push(x * squeeze, line.first + row - first, cells * squeeze);
      });
    });
    bars.forEach((runs, role) => {
      context.fillStyle = colors[role];
      context.globalAlpha = role === HEADING ? 1 : TEXT_ALPHA;
      for (let at = 0; at < runs.length; at += 3) {
        context.fillRect(runs[at], Math.round(runs[at + 1] * ROW * ratio) / ratio, runs[at + 2], bar);
      }
    });
    this.drawn = { first, last, ratio, parsed };
  }

  private readColors(): string[] {
    const { style } = this.canvas;
    const colors = (["text", ...SYNTAX_ROLES] as const).map((id) => {
      style.color = editorColor(id);
      return getComputedStyle(this.canvas).color;
    });
    style.color = "";
    return colors;
  }

  private readonly press = (event: PointerEvent) => {
    if (event.button !== 0) return;
    const input = this.input();
    const geometry = minimapGeometry(input);
    const y = (event.clientY - this.dom.getBoundingClientRect().top) / this.view.scaleY;
    const { top, height } = geometry.slider;
    if (y < top || y > top + height) this.view.scrollDOM.scrollTop = scrollCenteredOn(y, geometry, input);
    this.drag = { id: event.pointerId ?? 0, pointer: event.clientY, scroll: this.view.scrollDOM.scrollTop };
    this.dom.setPointerCapture(event.pointerId);
    this.dom.classList.add("cm-minimapDragged");
  };

  private readonly move = (event: PointerEvent) => {
    if (!this.drag || (event.pointerId ?? 0) !== this.drag.id) return;
    const distance = (event.clientY - this.drag.pointer) / this.view.scaleY;
    this.view.scrollDOM.scrollTop = scrollAfterDrag(this.drag.scroll, distance, minimapGeometry(this.input()));
  };

  private readonly release = (event: Event) => {
    if (!this.drag) return;
    if ("pointerId" in event && typeof event.pointerId === "number" && event.pointerId !== this.drag.id) return;
    this.drag = null;
    this.dom.classList.remove("cm-minimapDragged");
  };
}

const theme = EditorView.baseTheme({
  ".cm-minimap": {
    position: "sticky",
    top: "0",
    right: `var(${END_ROOM}, 0px)`,
    zIndex: "199",
    flex: "none",
    height: "100%",
    overflow: "hidden",
    paddingLeft: `${INSET}px`,
    paddingRight: `max(0px, calc(${SCROLLBAR}px - var(${END_ROOM}, 0px)))`,
    backgroundColor: editorColor("background"),
    color: editorColor("text"),
    cursor: "default",
    touchAction: "none",
    userSelect: "none",
    WebkitUserSelect: "none",
  },
  ".cm-minimap > canvas": {
    display: "block",
  },
  ".cm-minimapSlider": {
    position: "absolute",
    top: "0",
    left: "0",
    right: "0",
    backgroundColor: "currentColor",
    opacity: "0.07",
    transition: "opacity 100ms ease-out",
  },
  ".cm-minimap:hover > .cm-minimapSlider": { opacity: "0.12" },
  ".cm-minimapDragged > .cm-minimapSlider, .cm-minimapDragged:hover > .cm-minimapSlider": { opacity: "0.18" },
  "@media (forced-colors: active)": {
    ".cm-minimapSlider": { forcedColorAdjust: "none", backgroundColor: "CanvasText" },
  },
});

const plugin = ViewPlugin.fromClass(Minimap, {
  provide: (minimapPlugin) =>
    EditorView.scrollMargins.of((view) => ({ right: view.plugin(minimapPlugin)?.width ?? 0 })),
});

export const minimap: Extension = [plugin, theme];
