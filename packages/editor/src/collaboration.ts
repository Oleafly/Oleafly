import { invertedEffects, isolateHistory } from "@codemirror/commands";
import {
  Annotation,
  type ChangeSet,
  EditorState,
  StateEffect,
  type Transaction,
  type TransactionSpec,
} from "@codemirror/state";
import type { ViewUpdate } from "@codemirror/view";
import type { LocalOrigin, Utf16Edit } from "./document-session";

export const remoteChange = Annotation.define<boolean>();

export const documentLoad = Annotation.define<boolean>();

export function loadsDocument({ transactions }: ViewUpdate): boolean {
  return transactions.some((transaction) => transaction.annotation(documentLoad));
}

// While a document session is bound, a carriage return in the shared text has
// to count as one character in the editor too, or every offset after it is
// off by one between the editor and everyone else. CodeMirror's default treats
// CRLF as a single line break, so session files split lines on LF only.
export const sessionLineBreaks = EditorState.lineSeparator.of("\n");

type AssistantOrigin = Extract<LocalOrigin, "assistant" | "undo">;

const assistantEdit = StateEffect.define<AssistantOrigin>();

export const assistantEditHistory = invertedEffects.of((transaction) =>
  transaction.effects
    .filter((effect) => effect.is(assistantEdit))
    .map((effect) => assistantEdit.of(effect.value === "undo" ? "assistant" : "undo")),
);

export function byAssistant(origin: AssistantOrigin = "assistant"): Pick<TransactionSpec, "annotations" | "effects"> {
  return { annotations: isolateHistory.of("full"), effects: assistantEdit.of(origin) };
}

const ORIGINS: readonly (readonly [string, LocalOrigin])[] = [
  ["undo", "undo"],
  ["redo", "redo"],
  ["delete.cut", "cut"],
  ["input.paste", "paste"],
];

export function localOrigin(transaction: Transaction): LocalOrigin | undefined {
  const assistant = transaction.effects.find((effect) => effect.is(assistantEdit));
  return assistant?.value ?? ORIGINS.find(([event]) => transaction.isUserEvent(event))?.[1];
}

export function changesToUtf16Edits(changes: ChangeSet): Utf16Edit[] {
  const edits: Utf16Edit[] = [];
  changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    edits.push({ from: fromA, to: toA, insert: inserted.toString() });
  });
  return edits;
}
