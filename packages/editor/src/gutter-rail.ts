import { type Extension, type RangeSet, RangeSetBuilder, RangeValue, StateEffect, type Text } from "@codemirror/state";
import { type BlockInfo, BlockType, EditorView, gutter, GutterMarker, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { loadsDocument, remoteChange } from "./collaboration";
import { editorColor } from "./color-roles";
import { hideGutterLabel, showGutterLabel } from "./gutter-label";
import { editorMessage } from "./messages";
import { BLOCK_SOURCES, type BlockLanguage, type BlockSource, blocksAt, type CurrentBlock, currentBlock } from "./rail-blocks";
import { textBlock } from "./scroll-surface";
import type { StructureBlock } from "./sticky-structure";
import { StructureReader } from "./structure-reader";

export interface LineChange {
  readonly kind: "added" | "modified" | "deleted";
  readonly line: number;
  readonly lines: number;
}

export type LineComparison = (doc: Text) => readonly LineChange[];

export interface LineChangePort {
  forOpenFile(): LineComparison;
  subscribe(onChange: () => void): () => void;
}

export interface GutterRailOptions {
  readonly blocks?: { readonly language: BlockLanguage; readonly parent: boolean };
  readonly changes?: LineChangePort;
}

const LABEL_DELAY_MS = 250;
const FADE_ROWS = 6;
const JUMP_ROWS = 3;
const COMPARE_DELAY_MS = 100;
const INSTANT_COMPARE_MS = 2;

const rowAt = (view: EditorView, position: number): BlockInfo => textBlock(view.lineBlockAt(position));

function labelFor({ name, from, end }: StructureBlock, doc: Text): string {
  const line = doc.lineAt(from).number;
  if (end === null) return editorMessage("rail.unclosed", { name, line });
  return editorMessage("rail.block", { name, range: `${line}–${doc.lineAt(end).number}` });
}

function sameBlock(left: StructureBlock | null, right: StructureBlock | null): boolean {
  return (
    left !== null &&
    right !== null &&
    left.name === right.name &&
    left.from === right.from &&
    left.end === right.end &&
    left.to === right.to
  );
}

class BlockLine {
  readonly dom = document.createElement("div");
  block: StructureBlock | null = null;
  private drawn = "";

  constructor(kind: "current" | "parent") {
    this.dom.className = `cm-railLine cm-railLine-${kind}`;
    this.dom.style.display = "none";
  }

  draw(block: StructureBlock, top: number, height: number, fade: number): void {
    this.block = block;
    const next = `${top} ${height} ${fade}`;
    if (next === this.drawn) return;
    this.drawn = next;
    const { style, classList } = this.dom;
    style.display = "";
    style.top = `${top}px`;
    style.height = `${height}px`;
    style.setProperty("--cm-rail-fade", `${fade}px`);
    classList.toggle("cm-railLine-unclosed", fade > 0);
  }

  hide(): void {
    this.block = null;
    this.drawn = "";
    this.dom.style.display = "none";
  }
}

class BlockLines {
  readonly dom = document.createElement("div");
  private readonly current = new BlockLine("current");
  private readonly parent = new BlockLine("parent");
  private readonly lines = [this.parent, this.current];
  private readonly reader: StructureReader<readonly StructureBlock[]>;
  private shown: CurrentBlock | null = null;
  private pointer: { line: BlockLine; y: number } | null = null;
  private labelTimer: ReturnType<typeof setTimeout> | null = null;
  private labelled = false;

  constructor(
    private readonly view: EditorView,
    private readonly source: BlockSource,
    private readonly showsParent: boolean,
  ) {
    this.dom.className = "cm-railLines";
    this.reader = new StructureReader(view, source, () => this.refresh());
    for (const line of this.lines) {
      this.dom.append(line.dom);
      line.dom.addEventListener("mousemove", (event) => this.point(line, event.clientY));
      line.dom.addEventListener("click", () => this.jump(line));
    }
    this.dom.addEventListener("mousedown", (event) => event.preventDefault());
    this.dom.addEventListener("mouseleave", this.leave);
    view.scrollDOM.addEventListener("scroll", this.leave, { passive: true });
    view.dom.addEventListener("focusout", this.leave);
    window.addEventListener("blur", this.leave);
    this.refresh();
  }

  update(update: ViewUpdate): void {
    const read = this.reader.update(update);
    if (update.docChanged) this.leave();
    if (read || update.selectionSet) this.refresh();
    else if (update.geometryChanged || update.viewportChanged) this.place();
  }

  destroy(): void {
    this.leave();
    this.reader.destroy();
    this.view.scrollDOM.removeEventListener("scroll", this.leave);
    this.view.dom.removeEventListener("focusout", this.leave);
    window.removeEventListener("blur", this.leave);
  }

  private refresh(): void {
    const { reader, view } = this;
    const { doc, selection } = view.state;
    const { head } = selection.main;
    const around = blocksAt(reader.structure, reader.doc, reader.positionThen(head)).map(({ name, from, end, to }) => ({
      name,
      from: reader.positionNow(from),
      end: end === null ? null : reader.positionNow(end),
      to: reader.positionNow(to),
    }));
    const entry = this.source.entryAt?.(view.state, head);
    if (entry) around.push(entry);
    this.shown = currentBlock(around, doc);
    this.place();
  }

  private place(): void {
    const { view, shown } = this;
    const hoveredLine = this.pointer?.line ?? null;
    const hoveredBefore = hoveredLine?.block ?? null;
    const cursor = rowAt(view, view.state.selection.main.head).bottom;
    const reached = this.draw(this.current, shown?.block, cursor);
    this.draw(this.parent, this.showsParent ? shown?.parent : null, reached);
    if (hoveredLine && (!hoveredLine.block || !sameBlock(hoveredBefore, hoveredLine.block))) {
      this.leave();
    }
  }

  private draw(line: BlockLine, block: StructureBlock | null | undefined, reached: number): number {
    if (!block) {
      line.hide();
      return reached;
    }
    const { view } = this;
    const { top } = rowAt(view, block.from);
    let { bottom } = rowAt(view, block.to);
    let fade = 0;
    if (block.end === null) {
      const row = view.defaultLineHeight;
      bottom = Math.min(bottom, reached + FADE_ROWS * row);
      fade = Math.min(bottom - top, Math.max(bottom - reached, 2 * row));
    }
    const pixels = (value: number) => value / view.scaleY;
    line.draw(block, pixels(top + view.documentPadding.top), pixels(bottom - top), pixels(fade));
    return bottom;
  }

  private point(line: BlockLine, y: number): void {
    this.pointer = { line, y };
    if (this.labelled) this.label();
    else this.labelTimer ??= setTimeout(() => this.label(), LABEL_DELAY_MS);
  }

  private label(): void {
    const { pointer, view } = this;
    if (!pointer?.line.block) return;
    this.labelled = true;
    showGutterLabel(labelFor(pointer.line.block, view.state.doc), pointer.line.dom.getBoundingClientRect().right, pointer.y);
  }

  private readonly leave = (): void => {
    if (this.labelTimer !== null) clearTimeout(this.labelTimer);
    this.labelTimer = null;
    this.pointer = null;
    if (this.labelled) hideGutterLabel();
    this.labelled = false;
  };

  private jump({ block }: BlockLine): void {
    if (!block) return;
    this.leave();
    const { view } = this;
    const { doc, selection } = view.state;
    const atEnd = block.end !== null && doc.lineAt(selection.main.head).number === doc.lineAt(block.end).number;
    const target = block.end === null || atEnd ? block.from : block.end;
    view.dispatch({
      selection: { anchor: target },
      effects: EditorView.scrollIntoView(target, { y: "nearest", yMargin: JUMP_ROWS * view.defaultLineHeight }),
      userEvent: "select",
    });
    view.focus();
  }
}

class BlockLinesMarker extends GutterMarker {
  constructor(private readonly plugin: ViewPlugin<BlockLines>) {
    super();
  }

  override toDOM(view: EditorView): Node {
    return view.plugin(this.plugin)?.dom ?? document.createElement("div");
  }
}

class ChangeRange extends RangeValue {
  constructor(
    readonly kind: LineChange["kind"],
    override readonly startSide: number,
    override readonly endSide: number,
  ) {
    super();
  }
}

const ADDED = new ChangeRange("added", -1, 1);
const MODIFIED = new ChangeRange("modified", -1, 1);
const DELETED_ABOVE = new ChangeRange("deleted", -1, -1);
const DELETED_BELOW = new ChangeRange("deleted", 1, 1);

function changeRanges(doc: Text, changes: readonly LineChange[]): RangeSet<ChangeRange> {
  const builder = new RangeSetBuilder<ChangeRange>();
  for (const { kind, line, lines } of changes) {
    if (kind !== "deleted") {
      builder.add(doc.line(line).from, doc.line(line + lines - 1).to, kind === "added" ? ADDED : MODIFIED);
    } else if (line === 0) {
      builder.add(0, 0, DELETED_ABOVE);
    } else {
      const { to } = doc.line(line);
      builder.add(to, to, DELETED_BELOW);
    }
  }
  return builder.finish();
}

function sameRanges(left: RangeSet<ChangeRange>, right: RangeSet<ChangeRange>): boolean {
  const [a, b] = [left.iter(), right.iter()];
  while (a.value && a.value === b.value && a.from === b.from && a.to === b.to) {
    a.next();
    b.next();
  }
  return a.value === null && b.value === null;
}

const SVG = "http://www.w3.org/2000/svg";
const GLYPHS = {
  added: "M5 1.4v7.2M1.4 5h7.2",
  modified: "M1.2 6.1C2.3 3.5 3.7 3.7 5 5s2.7 1.5 3.8-1.1",
};

interface RowChanges {
  text: "added" | "modified" | null;
  above: boolean;
  below: boolean;
}

class ChangeMarker extends GutterMarker {
  constructor(private readonly row: RowChanges) {
    super();
  }

  override toDOM(): Node {
    const { text, above, below } = this.row;
    const dom = document.createElement("div");
    dom.className = "cm-changeMark";
    if (text) {
      const glyph = document.createElementNS(SVG, "svg");
      glyph.setAttribute("viewBox", "0 0 10 10");
      glyph.setAttribute("class", `cm-changeMark-${text}`);
      const path = document.createElementNS(SVG, "path");
      path.setAttribute("d", GLYPHS[text]);
      glyph.append(path);
      dom.append(glyph);
    }
    for (const side of [above && "above", below && "below"]) {
      if (!side) continue;
      const bar = document.createElement("span");
      bar.className = `cm-changeMark-deleted cm-changeMark-${side}`;
      dom.append(bar);
    }
    return dom;
  }
}

const markers = new Map<string, ChangeMarker>();

function markerFor(row: RowChanges): GutterMarker | null {
  if (!row.text && !row.above && !row.below) return null;
  const key = `${row.text} ${row.above} ${row.below}`;
  let marker = markers.get(key);
  if (!marker) {
    marker = new ChangeMarker(row);
    markers.set(key, marker);
  }
  return marker;
}

const changesCompared = StateEffect.define<null>();

class ChangeMarks {
  private changes: LineComparison;
  private ranges: RangeSet<ChangeRange>;
  private cost = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly unsubscribe: () => void;

  constructor(
    private readonly view: EditorView,
    private readonly port: LineChangePort,
  ) {
    this.changes = port.forOpenFile();
    this.ranges = this.compare(view.state.doc);
    this.unsubscribe = port.subscribe(() => this.compareSoon());
  }

  update(update: ViewUpdate): void {
    const loaded = loadsDocument(update);
    if (!loaded && !update.docChanged) return;
    const remote = update.transactions.some((transaction) => transaction.annotation(remoteChange));
    if (loaded) this.changes = this.port.forOpenFile();
    if (loaded || (!remote && this.cost <= INSTANT_COMPARE_MS)) {
      if (this.timer !== null) {
        clearTimeout(this.timer);
        this.timer = null;
      }
      this.ranges = this.compare(update.state.doc);
      return;
    }
    this.ranges = this.ranges.map(update.changes);
    this.compareSoon();
  }

  destroy(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.unsubscribe();
  }

  markerFor(block: BlockInfo): GutterMarker | null {
    const row: RowChanges = { text: null, above: false, below: false };
    this.ranges.between(block.from, block.to, (from, to, change) => {
      if (change === DELETED_ABOVE) row.above = true;
      else if (change === DELETED_BELOW && to === block.to) row.below = true;
      else row.text = from <= block.from && to >= block.to && change === ADDED ? "added" : "modified";
    });
    return markerFor(row);
  }

  private compare(doc: Text): RangeSet<ChangeRange> {
    const started = performance.now();
    const ranges = changeRanges(doc, this.changes(doc));
    this.cost = performance.now() - started;
    return ranges;
  }

  private compareSoon(): void {
    this.timer ??= setTimeout(() => {
      this.timer = null;
      const ranges = this.compare(this.view.state.doc);
      if (sameRanges(this.ranges, ranges)) return;
      this.ranges = ranges;
      this.view.dispatch({ effects: changesCompared.of(null) });
    }, Math.max(COMPARE_DELAY_MS, 10 * this.cost));
  }
}

const THEME = EditorView.theme({
  ".cm-gutterRail": { position: "relative", boxSizing: "border-box" },
  ".cm-gutterRail-blocks": { width: "8px" },
  ".cm-gutterRail-changes": { width: "0.95em" },
  ".cm-gutterRail-blocks.cm-gutterRail-changes": { width: "calc(8px + 0.9em)" },
  ".cm-gutterRail .cm-gutterElement": { position: "relative", padding: "0" },
  ".cm-railLines": {
    position: "absolute",
    zIndex: "1",
    top: "0",
    left: "0",
    width: "8px",
    visibility: "visible",
    pointerEvents: "auto",
  },
  ".cm-railLine": {
    position: "absolute",
    left: "0",
    width: "100%",
    color: "var(--cm-cursor-custom, var(--cm-cursor, var(--primary)))",
    cursor: "pointer",
  },
  ".cm-railLine::before": {
    content: '""',
    position: "absolute",
    top: "0.3em",
    bottom: "0.3em",
    left: "3px",
    width: "2px",
    borderRadius: "1px",
    backgroundColor: "currentColor",
  },
  ".cm-railLine:hover::before": { left: "2px", width: "4px", borderRadius: "2px" },
  ".cm-railLine-parent": { opacity: "0.35" },
  ".cm-railLine-parent:hover": { opacity: "0.7" },
  ".cm-railLine-unclosed::before": {
    borderRadius: "0",
    backgroundColor: "transparent",
    backgroundImage: "linear-gradient(currentColor 5px, transparent 5px)",
    backgroundSize: "100% 8px",
    WebkitMaskImage: "linear-gradient(to top, transparent, #000 var(--cm-rail-fade))",
    maskImage: "linear-gradient(to top, transparent, #000 var(--cm-rail-fade))",
  },
  ".cm-changeMark": { textAlign: "center" },
  ".cm-gutterRail-blocks .cm-changeMark": { marginLeft: "8px" },
  ".cm-changeMark svg": {
    display: "inline-block",
    width: "0.7em",
    height: "0.7em",
    verticalAlign: "middle",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "1.7",
    strokeLinecap: "round",
  },
  ".cm-changeMark-added": { color: `var(--cm-theme-added, ${editorColor("command")})` },
  ".cm-changeMark-modified": { color: `var(--cm-theme-modified, ${editorColor("value")})` },
  ".cm-changeMark-deleted": {
    position: "absolute",
    right: "0.12em",
    width: "0.7em",
    height: "2px",
    borderRadius: "1px",
    backgroundColor: `var(--cm-theme-deleted, ${editorColor("structure")})`,
  },
  ".cm-changeMark-above": { top: "-1px" },
  ".cm-changeMark-below": { bottom: "-1px" },
  "@media (forced-colors: active)": {
    ".cm-railLine, .cm-changeMark-deleted": { forcedColorAdjust: "none", color: "CanvasText" },
    ".cm-railLine-current": { color: "Highlight" },
    ".cm-changeMark-deleted": { backgroundColor: "CanvasText" },
  },
});

export function gutterRail({ blocks, changes }: GutterRailOptions): Extension {
  if (!blocks && !changes) return [];
  const blockLines =
    blocks && ViewPlugin.define((view) => new BlockLines(view, BLOCK_SOURCES[blocks.language], blocks.parent));
  const changeMarks = changes && ViewPlugin.define((view) => new ChangeMarks(view, changes));

  return [
    THEME,
    blockLines ?? [],
    changeMarks ?? [],
    gutter({
      class: ["cm-gutterRail", blocks && "cm-gutterRail-blocks", changes && "cm-gutterRail-changes"].filter(Boolean).join(" "),
      ...(blockLines && { initialSpacer: () => new BlockLinesMarker(blockLines) }),
      ...(changeMarks && {
        lineMarker: (view: EditorView, block: BlockInfo) => view.plugin(changeMarks)?.markerFor(block) ?? null,
        widgetMarker: (view: EditorView, _widget: unknown, block: BlockInfo) =>
          block.type === BlockType.WidgetRange ? (view.plugin(changeMarks)?.markerFor(block) ?? null) : null,
        lineMarkerChange: (update: ViewUpdate) =>
          loadsDocument(update) ||
          update.transactions.some(({ effects }) => effects.some((effect) => effect.is(changesCompared))),
      }),
    }),
  ];
}
