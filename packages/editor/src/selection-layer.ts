import type { Extension, SelectionRange } from "@codemirror/state";
import { type BlockInfo, BlockType, Direction, EditorView, RectangleMarker, layer } from "@codemirror/view";

const NEWLINE_PX = 8;
const CORNER = "4px";
const SAME_EDGE_PX = 1;

interface Row {
  left: number;
  right: number;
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

function textRows(view: EditorView, from: number, to: number): Row[] {
  const range = view.dom.ownerDocument.createRange();
  const start = view.domAtPos(from);
  const end = view.domAtPos(to);
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset);
  const rows: Row[] = [];
  const boxes = [...range.getClientRects()].filter((box) => box.height > 0).sort((a, b) => a.top - b.top);
  for (const { left, right, top, bottom } of boxes) {
    const row = rows.at(-1);
    if (row && (top + bottom) / 2 < row.bottom) {
      row.left = Math.min(row.left, left);
      row.right = Math.max(row.right, right);
      row.bottom = Math.max(row.bottom, bottom);
    } else rows.push({ left, right, top, bottom });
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

function partRows(view: EditorView, from: number, to: number, lines: readonly Row[]): Row[] {
  return textRows(view, from, to).map((part) => {
    const middle = (part.top + part.bottom) / 2;
    const line = lines.find((row) => middle >= row.top && middle < row.bottom) ?? part;
    return { ...part, top: line.top, bottom: line.bottom };
  });
}

function lineRows(view: EditorView, block: BlockInfo, top: number, bottom: number, range: SelectionRange): Row[] {
  const from = Math.max(range.from, block.from);
  const to = Math.min(range.to, block.to);
  const lines = block.from < block.to ? fillHeight(textRows(view, block.from, block.to), top, bottom) : [];
  const rows = to - from === block.to - block.from ? lines : partRows(view, from, to, lines);
  if (range.to <= block.to) return rows;
  const last = rows.at(-1);
  if (last) {
    last.right += NEWLINE_PX;
    return rows;
  }
  const end = view.coordsAtPos(to, -1) ?? view.coordsAtPos(to, 1);
  if (!end) return rows;
  return [{ left: end.right, right: end.right + NEWLINE_PX, top: lines.at(-1)?.top ?? top, bottom }];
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
      else if (range.from <= block.from && range.to >= block.to) {
        rows.push({ left: content.left, right: content.right, top, bottom });
      }
    }
  }
  return rows;
}

function cornersOf(row: Row, above: Row | undefined, below: Row | undefined): string[] {
  const over = above && Math.abs(above.bottom - row.top) <= SAME_EDGE_PX ? above : undefined;
  const under = below && Math.abs(below.top - row.bottom) <= SAME_EDGE_PX ? below : undefined;
  const leftOut = (other: Row | undefined) =>
    !other || other.left > row.left + SAME_EDGE_PX || other.right <= row.left;
  const rightOut = (other: Row | undefined) =>
    !other || other.right < row.right - SAME_EDGE_PX || other.left >= row.right;
  const classes: string[] = [];
  if (leftOut(over)) classes.push("cm-selectionTopLeft");
  if (rightOut(over)) classes.push("cm-selectionTopRight");
  if (leftOut(under)) classes.push("cm-selectionBottomLeft");
  if (rightOut(under)) classes.push("cm-selectionBottomRight");
  return classes;
}

function rangeMarkers(view: EditorView, range: SelectionRange): readonly RectangleMarker[] {
  if (view.textDirection === Direction.RTL) return RectangleMarker.forRange(view, "cm-selectionBackground", range);
  const scroller = view.scrollDOM.getBoundingClientRect();
  const baseLeft = scroller.left - view.scrollDOM.scrollLeft * view.scaleX;
  const baseTop = scroller.top - view.scrollDOM.scrollTop * view.scaleY;
  const rows = selectedRows(view, range);
  return rows.map(
    (row, index) =>
      new RectangleMarker(
        ["cm-selectionBackground", ...cornersOf(row, rows[index - 1], rows[index + 1])].join(" "),
        row.left - baseLeft,
        row.top - baseTop,
        Math.max(0, row.right - row.left),
        Math.max(0, row.bottom - row.top),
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
