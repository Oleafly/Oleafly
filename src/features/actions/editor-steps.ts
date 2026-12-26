import { isolateHistory } from "@codemirror/commands";
import { i18n } from "@/i18n";
import { getEditorView, insertAtCursor } from "@/components/editor/cm/controller";
import { getWysiwygEditor, isWysiwygActive } from "@/components/editor/wysiwyg/controller";
import { ensureAiProviderOrOpenSettings, handoffToAssistant } from "@/features/assistant-handoff";
import { snippetsReady } from "@/features/snippets/store";
import { useFilesStore } from "@/store/files";
import type { EditorSpot } from "./context";

export type Placement = "placed" | "changed" | "nowhere";

/** The place of `text` in the document now, or null when it isn't sure to be the same text. */
function whereNow(document: string, spot: EditorSpot): { from: number; to: number } | null {
  if (document.slice(spot.from, spot.to) === spot.text) return { from: spot.from, to: spot.to };
  const first = document.indexOf(spot.text);
  if (first < 0 || document.includes(spot.text, first + 1)) return null;
  return { from: first, to: first + spot.text.length };
}

/**
 * Puts a program's output in the document. Text typed while the program ran
 * is never written over: then the caller shows the output instead.
 */
export function putText(text: string, spot: EditorSpot | null, how: "replace" | "insert"): Placement {
  if (!spot || useFilesStore.getState().activePath !== spot.path) return "nowhere";
  if (isWysiwygActive()) {
    const editor = getWysiwygEditor();
    if (!editor?.isEditable || !spot.visual) return "nowhere";
    const { from, to } = editor.state.selection;
    if (how === "replace" && editor.state.doc.textBetween(from, to, "\n") !== spot.text) return "changed";
    if (how === "insert" && from !== to) editor.commands.setTextSelection(to);
    insertAtCursor(text);
    return "placed";
  }
  const view = getEditorView();
  if (!view || view.state.readOnly || spot.visual) return "nowhere";
  // Whatever is selected by now stays. The text goes in behind it.
  const end = view.state.selection.main.to;
  const range = how === "insert" ? { from: end, to: end } : spot.text ? whereNow(view.state.doc.toString(), spot) : null;
  if (!range) return "changed";
  view.dispatch({
    changes: { from: range.from, to: range.to, insert: text },
    selection: how === "replace" ? { anchor: range.from, head: range.from + view.state.toText(text).length } : { anchor: range.from + view.state.toText(text).length },
    annotations: isolateHistory.of("full"),
    scrollIntoView: true,
  });
  view.focus();
  return "placed";
}

export async function runSnippetStep(id: string): Promise<string | null> {
  const [, { insertSnippetAtCursor }, { loadSnippetRuntime }] = await Promise.all([
    snippetsReady(),
    import("@/features/snippets/insert-at-cursor"),
    import("@oleafly/editor"),
  ]);
  await loadSnippetRuntime();
  return insertSnippetAtCursor(id) ? null : i18n.t(($) => $.automation.run.snippetFailed);
}

export async function runAssistantStep(prompt: string): Promise<string | null> {
  if (!(await ensureAiProviderOrOpenSettings())) return i18n.t(($) => $.automation.run.noAssistant);
  handoffToAssistant(prompt, { autoSend: true });
  return null;
}
