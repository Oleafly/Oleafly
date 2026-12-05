import { type EditorState, StateEffect, StateField, type Transaction } from "@codemirror/state";

export interface Overtyped {
  from: number;
  to: number;
  text: string;
}

export const OVERTYPED_LIMIT = 51_200;

export const clearOvertyped = StateEffect.define<null>();

type Runs = readonly Overtyped[];

function typedOverSelection(tr: Transaction): Runs | null {
  if (!tr.isUserEvent("input.type")) return null;
  const ranges = tr.startState.selection.ranges;
  if (ranges.every((range) => range.empty)) return null;
  const runs: Overtyped[] = [];
  let valid = true;
  tr.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
    const replaced = ranges.some((range) => range.from === fromA && range.to === toA);
    if (!replaced || fromA === toA || inserted.length === 0 || inserted.lines > 1 || toA - fromA > OVERTYPED_LIMIT) {
      valid = false;
      return;
    }
    runs.push({ from: fromB, to: toB, text: tr.startState.sliceDoc(fromA, toA) });
  });
  return valid && runs.length > 0 ? runs : null;
}

function keepsTyping(tr: Transaction): boolean {
  return tr.isUserEvent("input.type") || tr.isUserEvent("delete.backward");
}

function caretsInside(state: EditorState, runs: Runs): boolean {
  return state.selection.ranges.every(
    (range) => range.empty && runs.some((run) => range.head > run.from && range.head <= run.to),
  );
}

export const overtypedField = StateField.define<Runs | null>({
  create: () => null,
  update(runs, tr) {
    if (tr.effects.some((effect) => effect.is(clearOvertyped))) return null;
    const fresh = typedOverSelection(tr);
    if (fresh) return fresh;
    if (!runs) return null;
    let next = runs;
    if (tr.docChanged) {
      if (!keepsTyping(tr)) return null;
      next = runs.map((run) => ({ ...run, from: tr.changes.mapPos(run.from, -1), to: tr.changes.mapPos(run.to, 1) }));
    }
    return caretsInside(tr.state, next) ? next : null;
  },
});

export function overtypedText(state: EditorState, from: number, to: number): string | null {
  const runs = state.field(overtypedField, false);
  return runs?.find((run) => run.from === from && run.to === to)?.text ?? null;
}
