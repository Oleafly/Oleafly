import type { CompletionContext } from "@codemirror/autocomplete";
import type { EditorState } from "@codemirror/state";
import { getEditorDocumentPath } from "./controller";

export interface CompletionRequestGuard {
  readonly path: string | null;
}

export function createCompletionRequestGuard(_context: CompletionContext): CompletionRequestGuard {
  return { path: getEditorDocumentPath() };
}

export function completionRequestIsCurrent(guard: CompletionRequestGuard, _state: EditorState): boolean {
  return getEditorDocumentPath() === guard.path;
}
