import { acceptCompletion, selectedCompletionIndex } from "@codemirror/autocomplete";
import { type Extension, Prec } from "@codemirror/state";
import { type EditorView, keymap } from "@codemirror/view";
import { acceptGhostSuggestion } from "./ghost-completion";
import { vimOwnsInput } from "./latex-structure-commands";
import { nextMathCell, previousMathCell, tabOutOfMath } from "./math-keys";
import { loadedSnippetRuntime } from "./snippets/loader";

type TabStep = (view: EditorView) => boolean;

export function acceptSelectedCompletion(view: EditorView): boolean {
  if (selectedCompletionIndex(view.state) === null) return false;
  if (!acceptCompletion(view)) acceptGhostSuggestion(view, "ai-or-word");
  return true;
}

const TAB_STEPS: readonly TabStep[] = [
  (view) => (loadedSnippetRuntime()?.onLastSnippetField(view.state) ?? false) && nextMathCell(view),
  (view) => loadedSnippetRuntime()?.fieldOrPopup(view) ?? false,
  acceptSelectedCompletion,
  (view) => acceptGhostSuggestion(view, "snippet"),
  (view) => loadedSnippetRuntime()?.expandTabTrigger(view) ?? false,
  (view) => acceptGhostSuggestion(view, "ai-or-word"),
  nextMathCell,
  tabOutOfMath,
];

export function runTabOrder(view: EditorView): boolean {
  return !vimOwnsInput(view) && TAB_STEPS.some((step) => step(view));
}

function runShiftTab(view: EditorView): boolean {
  if (vimOwnsInput(view)) return false;
  return (loadedSnippetRuntime()?.previousSnippetField(view) ?? false) || previousMathCell(view);
}

const tabOrder: Extension = Prec.highest(keymap.of([{ key: "Tab", run: runTabOrder, shift: runShiftTab }]));

export function tabOrderKeymap(): Extension {
  return tabOrder;
}
