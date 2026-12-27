import type { SnippetRecord } from "@oleafly/snippets";
import { getEditorView } from "@/components/editor/cm/controller";
import { getWysiwygEditor, isWysiwygActive } from "@/components/editor/wysiwyg/controller";
import { useFilesStore } from "@/store/files";
import { fitsAtCursor } from "./insert-at-cursor";
import { snippetDialectForPath, snippetLanguageForPath } from "./language";
import { snippetFits } from "./records";
import { useSnippetStore } from "./store";

/** Whether text is selected in the open document, also while a menu has the focus. */
export function textSelected(): boolean {
  if (isWysiwygActive()) return getWysiwygEditor()?.state.selection.empty === false;
  return getEditorView()?.state.selection.ranges.some((range) => !range.empty) ?? false;
}

/** The snippets that wrap text of the kind at the cursor: those you use most, then those with a shortcut. */
export function wrappersHere(records: readonly SnippetRecord[]): SnippetRecord[] {
  const { activePath } = useFilesStore.getState();
  const language = snippetLanguageForPath(activePath);
  if (!language) return [];
  const dialect = snippetDialectForPath(activePath);
  const { useCounts } = useSnippetStore.getState();
  const rank = (record: SnippetRecord) => (useCounts[record.id] ?? 0) + (record.keys ? 0.5 : 0);
  return records
    .filter((record) => record.wraps && record.regex === null && snippetFits(record, language, dialect) && fitsAtCursor(record, language))
    .sort((a, b) => rank(b) - rank(a));
}

/** With text selected, the snippets that wrap it come first. */
export function wrapsFirst(records: readonly SnippetRecord[]): readonly SnippetRecord[] {
  if (!textSelected()) return records;
  const wrappers = new Set(wrappersHere(records));
  return [...wrappers, ...records.filter((record) => !wrappers.has(record))];
}
