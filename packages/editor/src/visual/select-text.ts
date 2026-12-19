import { ensureSyntaxTree } from "@codemirror/language";
import { EditorSelection, type EditorState, type RangeSet, type RangeValue } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { visualModeActive } from "./facets";

const PARSE_BUDGET_MS = 200;
const BLANK = /\s/u;

interface Span {
  readonly from: number;
  readonly to: number;
}

function documentBody(state: EditorState): Span | null {
  const tree = ensureSyntaxTree(state, state.doc.length, PARSE_BUDGET_MS);
  if (!tree) return null;
  let body: Span | null = null;
  tree.iterate({
    enter: (node) => {
      if (body) return false;
      if (!node.type.is("DocumentEnvironment")) return undefined;
      const content = node.node.getChild("Content");
      if (content) body = { from: content.from, to: content.to };
      return false;
    },
  });
  return body;
}

function atomicEnd(sets: readonly RangeSet<RangeValue>[], pos: number): number {
  let end = pos;
  for (const set of sets) {
    set.between(pos, pos, (from, to) => {
      if (from <= pos && to > end) end = to;
    });
  }
  return end;
}

function atomicStart(sets: readonly RangeSet<RangeValue>[], pos: number): number {
  let start = pos;
  for (const set of sets) {
    set.between(pos, pos, (from, to) => {
      if (to >= pos && from < start) start = from;
    });
  }
  return start;
}

function textSpan(view: EditorView, body: Span): Span {
  const { doc } = view.state;
  const sets = view.state.facet(EditorView.atomicRanges).map((source) => source(view));
  let from = body.from;
  let to = body.to;
  for (let moved = true; moved && from < to; ) {
    const before = from;
    while (from < to && BLANK.test(doc.sliceString(from, from + 1))) from += 1;
    from = Math.min(to, atomicEnd(sets, from));
    moved = from !== before;
  }
  for (let moved = true; moved && to > from; ) {
    const before = to;
    while (to > from && BLANK.test(doc.sliceString(to - 1, to))) to -= 1;
    to = Math.max(from, atomicStart(sets, to));
    moved = to !== before;
  }
  return { from, to };
}

export function selectVisualText(view: EditorView): boolean {
  if (!view.state.facet(visualModeActive)) return false;
  const body = documentBody(view.state);
  if (!body) return false;
  const { from, to } = textSpan(view, body);
  view.dispatch({ selection: EditorSelection.range(from, to), userEvent: "select" });
  return true;
}
