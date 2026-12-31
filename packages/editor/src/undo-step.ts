import { history, isolateHistory } from "@codemirror/commands";
import { Annotation, type Text, Transaction, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

const joinsLastStep = Annotation.define<boolean>();

export const editHistory = () =>
  history({ joinToEvent: (transaction, adjacent) => adjacent || transaction.annotation(joinsLastStep) === true });

// CodeMirror only asks joinToEvent about a change stamped less than
// `newGroupDelay` after the last one, however long it really took.
const joinedToLastStep = [joinsLastStep.of(true), Transaction.time.of(0)];

export type UndoStep = (view: EditorView, spec: TransactionSpec) => void;

export function undoStep(): UndoStep {
  let left: Text | null = null;
  return (view, spec) => {
    const before = view.state.doc;
    const step = before === left ? joinedToLastStep : [isolateHistory.of("full")];
    const extra = spec.annotations ? (Array.isArray(spec.annotations) ? spec.annotations : [spec.annotations]) : [];
    view.dispatch({ ...spec, annotations: [...extra, ...step] });
    if (view.state.doc !== before) left = view.state.doc;
  };
}
