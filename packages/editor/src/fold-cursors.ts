import { foldedRanges, foldEffect, unfoldEffect } from "@codemirror/language";
import {
  EditorSelection,
  EditorState,
  type SelectionRange,
  StateEffect,
  type StateEffectType,
  StateField,
  type Transaction,
} from "@codemirror/state";

export interface FoldRange {
  readonly from: number;
  readonly to: number;
}

const placeLeft = StateEffect.define<EditorSelection>();

const leftPlace = StateField.define<EditorSelection | null>({
  create: () => null,
  update(place, { changes, effects, selection }) {
    for (const effect of effects) if (effect.is(placeLeft)) return effect.value;
    return selection ? null : (place?.map(changes) ?? null);
  },
});

function blocksIn(transaction: Transaction, type: StateEffectType<FoldRange>): FoldRange[] {
  return transaction.effects.flatMap((effect) => (effect.is(type) ? [effect.value] : []));
}

function closedAround(state: EditorState, { ranges }: EditorSelection): FoldRange[] {
  const closed: FoldRange[] = [];
  for (const range of ranges) {
    foldedRanges(state).between(range.from, range.to, (from, to) => {
      closed.push({ from, to });
    });
  }
  return closed;
}

function movedOutOf(blocks: readonly FoldRange[], range: SelectionRange): SelectionRange {
  const shown = (start: number) => blocks.reduceRight((at, { from, to }) => (from < at && at < to ? from : at), start);
  const anchor = shown(range.anchor);
  const head = shown(range.head);
  if (anchor === range.anchor && head === range.head) return range;
  return anchor === head ? EditorSelection.cursor(head, -1) : EditorSelection.range(anchor, head);
}

const cursorsLeaveAndReturn = EditorState.transactionFilter.of((transaction) => {
  const closing = blocksIn(transaction, foldEffect);
  const opening = blocksIn(transaction, unfoldEffect);
  if (transaction.docChanged || closing.length + opening.length === 0) return transaction;
  const { startState, newSelection } = transaction;
  const place = (transaction.selection ? null : startState.field(leftPlace)) ?? newSelection;
  const closed = closedAround(startState, place)
    .filter(({ from, to }) => !opening.some((block) => block.from === from && block.to === to))
    .concat(closing)
    .sort((a, b) => a.from - b.from);
  const ranges = place.ranges.map((range) => movedOutOf(closed, range));
  const hidden = ranges.some((range, index) => range !== place.ranges[index]);
  const selection = hidden ? EditorSelection.create(ranges, place.mainIndex) : place;
  if (selection.eq(newSelection)) return transaction;
  return [transaction, { selection, effects: hidden ? placeLeft.of(place) : [] }];
});

export const cursorsAroundFolds = [leftPlace, cursorsLeaveAndReturn];
