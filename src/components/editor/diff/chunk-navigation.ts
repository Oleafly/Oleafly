import { getChunks } from "@codemirror/merge";
import type { EditorView } from "@codemirror/view";
import { scrollEditorPositionLocally } from "@oleafly/editor";

export type ChunkDirection = "next" | "prev";

export interface ChangeRange {
  fromA: number;
  toA: number;
  fromB: number;
  toB: number;
}

export function chunkIndexFor(
  chunks: readonly ChangeRange[],
  side: "a" | "b",
  head: number,
  dir: ChunkDirection,
): number | null {
  for (let i = chunks.length - 1; i >= 0; i--) {
    const chunk = chunks[i];
    const [from, to] = side === "b" ? [chunk.fromB, chunk.toB] : [chunk.fromA, chunk.toA];
    if (to < head) return i + 1;
    if (from <= head) {
      if (chunks.length === 1) return null;
      return i + (dir === "prev" ? 0 : 1);
    }
  }
  return 0;
}

export function stepTarget(
  ranges: readonly ChangeRange[],
  side: "a" | "b",
  head: number,
  dir: ChunkDirection,
  wrap: boolean,
): number | null {
  const index = chunkIndexFor(ranges, side, head, dir);
  if (index === null) return null;
  if (wrap) return (index + (dir === "prev" ? ranges.length - 1 : 0)) % ranges.length;
  if (dir === "next") return index < ranges.length ? index : null;
  return index > 0 ? index - 1 : null;
}

function landOn(view: EditorView, range: ChangeRange, side: "a" | "b"): void {
  const from = side === "b" ? range.fromB : range.fromA;
  view.dispatch({ selection: { anchor: from }, userEvent: "select.byChunk" });
  scrollEditorPositionLocally(view, from);
  view.focus();
}

export function goChange(
  view: EditorView | null,
  ranges: readonly ChangeRange[],
  side: "a" | "b",
  dir: ChunkDirection,
  wrap = true,
): boolean {
  if (!view || ranges.length === 0) return false;
  const target = stepTarget(ranges, side, view.state.selection.main.head, dir, wrap);
  if (target === null) return false;
  landOn(view, ranges[target], side);
  return true;
}

export function enterChange(
  view: EditorView | null,
  ranges: readonly ChangeRange[],
  side: "a" | "b",
  dir: ChunkDirection,
): boolean {
  if (!view || ranges.length === 0) return false;
  landOn(view, ranges[dir === "next" ? 0 : ranges.length - 1], side);
  return true;
}

function chunksOf(view: EditorView | null) {
  const info = view ? getChunks(view.state) : null;
  return info?.chunks.length && info.side ? { chunks: info.chunks, side: info.side } : null;
}

export function goChunk(view: EditorView | null, dir: ChunkDirection, wrap = true): boolean {
  const found = chunksOf(view);
  return found ? goChange(view, found.chunks, found.side, dir, wrap) : false;
}

export function enterChunk(view: EditorView | null, dir: ChunkDirection): boolean {
  const found = chunksOf(view);
  return found ? enterChange(view, found.chunks, found.side, dir) : false;
}
