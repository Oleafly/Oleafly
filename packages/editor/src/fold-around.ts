import { foldable, foldCode, foldedRanges, foldEffect, foldKeymap } from "@codemirror/language";
import type { EditorState, Line } from "@codemirror/state";
import { BlockType, type Command, EditorView, type KeyBinding } from "@codemirror/view";
import type { FoldRange } from "./fold-cursors";

function isClosed(state: EditorState, { from: start }: FoldRange): boolean {
  let closed = false;
  foldedRanges(state).between(start, start, (from, to) => {
    closed ||= from <= start && start < to;
  });
  return closed;
}

function showsText(view: EditorView, at: number): boolean {
  const { type } = view.lineBlockAt(at);
  return Array.isArray(type)
    ? type.some((part) => part.type === BlockType.Text && part.from <= at && at <= part.to)
    : type === BlockType.Text;
}

function rowHiding(state: EditorState, line: Line): number | null {
  let start = line.from;
  foldedRanges(state).between(line.from, line.to, (from, to) => {
    if (line.to <= to) start = Math.min(start, from);
  });
  return start < line.from ? state.doc.lineAt(start).number : null;
}

function openBlocksAroundCursors(view: EditorView): FoldRange[] {
  const { state } = view;
  const { doc } = state;
  const rows = state.selection.ranges.map(({ head }) => doc.lineAt(head).number);
  const ahead = new Set(rows);
  const blocks: FoldRange[] = [];
  let inside: number[] = [];
  let row = rows.at(-1) ?? 0;
  while (row > 0 && ahead.size + inside.length > 0) {
    if (ahead.delete(row)) inside.push(row);
    const line = doc.line(row);
    const hidingRow = ahead.size === 0 ? rowHiding(state, line) : null;
    row = hidingRow ?? row - 1;
    if (hidingRow !== null || inside.length === 0) continue;
    const block = foldable(state, line.from, line.to);
    if (!block || isClosed(state, block) || !showsText(view, block.from)) continue;
    const lastRow = doc.lineAt(block.to).number;
    if ((inside.at(-1) ?? 0) > lastRow) continue;
    blocks.push(block);
    inside = inside.filter((other) => other > lastRow);
  }
  return blocks.reverse();
}

export const foldAround: Command = (view) => {
  const { state } = view;
  const { doc } = state;
  const blocks = openBlocksAroundCursors(view);
  if (blocks.length === 0) return false;
  const folded = ({ from, to }: FoldRange) =>
    `${state.phrase("Folded lines")} ${doc.lineAt(from).number} ${state.phrase("to")} ${doc.lineAt(to).number}.`;
  view.dispatch({
    effects: blocks.flatMap((block) => [foldEffect.of(block), EditorView.announce.of(folded(block))]),
    scrollIntoView: true,
  });
  return true;
};

const thenShowCursor = (run: Command): Command => (view) => {
  const done = run(view);
  if (done) view.dispatch({ scrollIntoView: true });
  return done;
};

export const foldKeys: readonly KeyBinding[] = foldKeymap.map(({ run, ...binding }) => ({
  ...binding,
  run: run === foldCode ? foldAround : run && thenShowCursor(run),
}));
