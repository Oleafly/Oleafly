import { RangeSet, RangeSetBuilder, type EditorState, StateField } from "@codemirror/state";
import { GutterMarker, gutterLineClass } from "@codemirror/view";
import { getChunks } from "@codemirror/merge";

class NumberCellMarker extends GutterMarker {
  constructor(readonly elementClass: string) {
    super();
  }
}

const INSERTED_NUMBER = new NumberCellMarker("cm-insertedNumber");
export const DELETED_NUMBER = new NumberCellMarker("cm-deletedNumber");

function numberCells(state: EditorState): RangeSet<GutterMarker> {
  const info = getChunks(state);
  if (!info?.side) return RangeSet.empty;
  const original = info.side === "a";
  const marker = original ? DELETED_NUMBER : INSERTED_NUMBER;
  const builder = new RangeSetBuilder<GutterMarker>();
  for (const chunk of info.chunks) {
    const [from, to] = original ? [chunk.fromA, chunk.toA] : [chunk.fromB, chunk.toB];
    if (from >= to) continue;
    const last = state.doc.lineAt(to - 1).number;
    for (let number = state.doc.lineAt(from).number; number <= last; number++) {
      const start = state.doc.line(number).from;
      builder.add(start, start, marker);
    }
  }
  return builder.finish();
}

export const changedNumberCells = StateField.define<RangeSet<GutterMarker>>({
  create: numberCells,
  update: (cells, transaction) =>
    getChunks(transaction.state)?.chunks === getChunks(transaction.startState)?.chunks
      ? cells
      : numberCells(transaction.state),
  provide: (field) => gutterLineClass.from(field),
});
