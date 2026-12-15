import { completionStatus, selectedCompletionIndex } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import { tabCandidates } from "@oleafly/snippets";
import { acceptGhostSuggestion, atWordEnd, dismissedSnippetHint } from "../ghost-completion";
import { vimOwnsInput } from "../latex-structure-commands";
import { acceptSelectedCompletion } from "../tab-order";
import { insertSnippet } from "./insert";
import { fitsAt, snippetLookup } from "./lookup";
import { type ActiveField, activeSnippetField, fieldOffersList, nextSnippetField } from "./session";

function typedInField(view: EditorView, field: ActiveField): boolean {
  const main = view.state.selection.main;
  return main.empty && field.ranges.some((range) => main.head > range.from && main.head <= range.to);
}

function popupWins(view: EditorView, field: ActiveField): boolean {
  const selected = selectedCompletionIndex(view.state);
  if (selected === null || completionStatus(view.state) !== "active") return false;
  return fieldOffersList(field) || selected > 0 || typedInField(view, field);
}

export function fieldOrPopup(view: EditorView): boolean {
  const field = activeSnippetField(view.state);
  if (!field) return false;
  if (popupWins(view, field)) return acceptSelectedCompletion(view);
  return acceptGhostSuggestion(view, "ai-or-word") || nextSnippetField(view);
}

export function expandTabTrigger(view: EditorView): boolean {
  const state = view.state;
  if (state.readOnly || vimOwnsInput(view) || state.selection.ranges.some((range) => !range.empty)) return false;
  const head = state.selection.main.head;
  if (!atWordEnd(state, head)) return false;
  const lookup = snippetLookup(state, head);
  if (!lookup?.port.enabled().tab) return false;
  const { port } = lookup;
  const dismissed = dismissedSnippetHint(state);
  const hit = tabCandidates(lookup.index, lookup.ctx, (record) => port.reportSlowRegex(record)).find((candidate) => {
    const from = lookup.offset + candidate.from;
    return (dismissed === null || from < dismissed) && fitsAt(state, candidate.record, from, lookup.language);
  });
  return hit ? insertSnippet(view, hit.record, lookup.offset + hit.from, head, "tab", { captures: hit.captures }) : false;
}
