import type { Extension, RangeSet, RangeValue, SelectionRange } from "@codemirror/state";
import { type BlockInfo, BlockType, Direction, EditorView, RectangleMarker, layer } from "@codemirror/view";
import { hasRtlText } from "@oleafly/latex/text-direction";
import { visualModeActive } from "./visual/facets";

const NEWLINE_PX = 8;
const CORNER = "4px";
const SAME_EDGE_PX = 1;

interface Run {
  left: number;
  right: number;
}

interface Row {
  runs: Run[];
  top: number;
  bottom: number;
}

const selectionTheme = EditorView.baseTheme({
  ".cm-selectionLayer": { display: "none !important" },
  ".cm-selectionTopLeft": { borderTopLeftRadius: CORNER },
  ".cm-selectionTopRight": { borderTopRightRadius: CORNER },
  ".cm-selectionBottomLeft": { borderBottomLeftRadius: CORNER },
  ".cm-selectionBottomRight": { borderBottomRightRadius: CORNER },
});

function withBox(runs: Run[], box: Run, split: boolean): Run[] {
  const joins = (run: Run) =>
    !split || (box.left <= run.right + SAME_EDGE_PX && box.right >= run.left - SAME_EDGE_PX);
  const joined = runs.filter(joins);
  const left = Math.min(box.left, ...joined.map((run) => run.left));
  const right = Math.max(box.right, ...joined.map((run) => run.right));
  return [...runs.filter((run) => !joins(run)), { left, right }];
}

function insideWidget(view: EditorView, node: Node): boolean {
  for (let element = node.parentElement; element && element !== view.contentDOM; element = element.parentElement) {
    if (element.contentEditable === "false" || element.dataset.selection === "none") return true;
  }
  return false;
}

function insideAtomicRange(view: EditorView, sets: readonly RangeSet<RangeValue>[], node: Node): boolean {
  const pos = view.posAtDOM(node, 0);
  let inside = false;
  for (const set of sets) {
    set.between(pos, pos + 1, (from, to) => {
      if (from > pos || to <= pos) return;
      inside = true;
      return false;
    });
  }
  return inside;
}

function textBoxes(view: EditorView, range: Range): DOMRect[] {
  const owner = view.dom.ownerDocument;
  const sets = view.state.facet(EditorView.atomicRanges).map((source) => source(view));
  const root = range.commonAncestorContainer;
  const walker = owner.createTreeWalker(root.nodeType === Node.TEXT_NODE ? (root.parentNode ?? root) : root, NodeFilter.SHOW_TEXT);
  const part = owner.createRange();
  const boxes: DOMRect[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node) || insideWidget(view, node) || insideAtomicRange(view, sets, node)) continue;
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : (node.nodeValue?.length ?? 0);
    if (end <= start) continue;
    part.setStart(node, start);
    part.setEnd(node, end);
    boxes.push(...part.getClientRects());
  }
  return boxes;
}

function textRows(view: EditorView, from: number, to: number, split: boolean): Row[] {
  const range = view.dom.ownerDocument.createRange();
  const start = view.domAtPos(from);
  const end = view.domAtPos(to);
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset);
  const rows: Row[] = [];
  const textOnly = view.state.facet(visualModeActive);
  const found = textOnly ? textBoxes(view, range) : [...range.getClientRects()];
  const boxes = found.filter((box) => box.height > 0).sort((a, b) => a.top - b.top);
  for (const { left, right, top, bottom } of boxes) {
    const row = rows.at(-1);
    if (row && (top + bottom) / 2 < row.bottom) {
      row.runs = withBox(row.runs, { left, right }, split || textOnly);
      row.bottom = Math.max(row.bottom, bottom);
    } else rows.push({ runs: [{ left, right }], top, bottom });
  }
  return rows;
}

function fillHeight(rows: Row[], top: number, bottom: number): Row[] {
  return rows.map((row, index) => ({
    ...row,
    top: index === 0 ? top : Math.round((rows[index - 1].bottom + row.top) / 2),
    bottom: index === rows.length - 1 ? bottom : Math.round((row.bottom + rows[index + 1].top) / 2),
  }));
}

function partRows(view: EditorView, block: BlockInfo, from: number, to: number, lines: readonly Row[]): Row[] {
  return textRows(view, from, to, hasRtlText(view.state.sliceDoc(block.from, block.to))).map((part) => {
    const middle = (part.top + part.bottom) / 2;
    const line = lines.find((row) => middle >= row.top && middle < row.bottom) ?? part;
    return { ...part, top: line.top, bottom: line.bottom };
  });
}

function newlineRun(rtl: boolean, left: number, right: number): Run {
  return rtl ? { left: left - NEWLINE_PX, right: left } : { left: right, right: right + NEWLINE_PX };
}

function lineRows(view: EditorView, block: BlockInfo, top: number, bottom: number, range: SelectionRange): Row[] {
  const from = Math.max(range.from, block.from);
  const to = Math.min(range.to, block.to);
  const lines = block.from < block.to ? fillHeight(textRows(view, block.from, block.to, false), top, bottom) : [];
  const textOnly = view.state.facet(visualModeActive);
  if (lines.length === 0 && block.from < block.to && textOnly) return [];
  const rows = to - from === block.to - block.from ? lines : partRows(view, block, from, to, lines);
  if (range.to <= block.to || textOnly) return rows;
  const rtl = view.textDirectionAt(block.from) === Direction.RTL;
  const last = rows.at(-1);
  if (last) {
    const left = Math.min(...last.runs.map((run) => run.left));
    const right = Math.max(...last.runs.map((run) => run.right));
    last.runs = withBox(last.runs, newlineRun(rtl, left, right), true);
    return rows;
  }
  const end = view.coordsAtPos(to, -1) ?? view.coordsAtPos(to, 1);
  if (!end) return rows;
  return [{ runs: [newlineRun(rtl, end.left, end.right)], top: lines.at(-1)?.top ?? top, bottom }];
}

function selectedRows(view: EditorView, range: SelectionRange): Row[] {
  const content = view.contentDOM.getBoundingClientRect();
  const y = (height: number) => Math.round(view.documentTop + height * view.scaleY);
  const rows: Row[] = [];
  for (const outer of view.viewportLineBlocks) {
    if (outer.to < range.from || outer.from > range.to) continue;
    for (const block of Array.isArray(outer.type) ? outer.type : [outer]) {
      if (block.to < range.from || block.from > range.to) continue;
      const top = y(block.top);
      const bottom = y(block.bottom);
      if (block.type === BlockType.Text) rows.push(...lineRows(view, block, top, bottom, range));
      else if (range.from <= block.from && range.to >= block.to && !view.state.facet(visualModeActive)) {
        rows.push({ runs: [{ left: content.left, right: content.right }], top, bottom });
      }
    }
  }
  return rows;
}

function cornersOf(run: Run, row: Row, above: Row | undefined, below: Row | undefined): string[] {
  const over = above && Math.abs(above.bottom - row.top) <= SAME_EDGE_PX ? above.runs : [];
  const under = below && Math.abs(below.top - row.bottom) <= SAME_EDGE_PX ? below.runs : [];
  const leftOut = (others: readonly Run[]) =>
    others.every((other) => other.left > run.left + SAME_EDGE_PX || other.right <= run.left);
  const rightOut = (others: readonly Run[]) =>
    others.every((other) => other.right < run.right - SAME_EDGE_PX || other.left >= run.right);
  const classes: string[] = [];
  if (leftOut(over)) classes.push("cm-selectionTopLeft");
  if (rightOut(over)) classes.push("cm-selectionTopRight");
  if (leftOut(under)) classes.push("cm-selectionBottomLeft");
  if (rightOut(under)) classes.push("cm-selectionBottomRight");
  return classes;
}

function rangeMarkers(view: EditorView, range: SelectionRange): readonly RectangleMarker[] {
  const scroller = view.scrollDOM.getBoundingClientRect();
  const baseLeft = scroller.left - view.scrollDOM.scrollLeft * view.scaleX;
  const baseTop = scroller.top - view.scrollDOM.scrollTop * view.scaleY;
  const rows = selectedRows(view, range);
  return rows.flatMap((row, index) =>
    row.runs.map(
      (run) =>
        new RectangleMarker(
          ["cm-selectionBackground", ...cornersOf(run, row, rows[index - 1], rows[index + 1])].join(" "),
          run.left - baseLeft,
          row.top - baseTop,
          Math.max(0, run.right - run.left),
          Math.max(0, row.bottom - row.top),
        ),
    ),
  );
}

const textSelectionLayer = layer({
  above: false,
  class: "cm-textSelectionLayer",
  update: (update) => update.docChanged || update.selectionSet || update.viewportChanged,
  markers: (view) =>
    view.state.selection.ranges.filter((range) => !range.empty).flatMap((range) => rangeMarkers(view, range)),
});

export function textSelection(): Extension {
  return [textSelectionLayer, selectionTheme];
}
