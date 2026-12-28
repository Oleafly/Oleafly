import { insertSnippet, snippetFitsAt, type SnippetTriggerKind } from "@oleafly/editor/snippets/runtime";
import {
  bodyForSelection,
  bodyUses,
  bodyWithoutSelection,
  findWrapping,
  renderBody,
  type SnippetLanguage,
  type SnippetRecord,
  wrapAffixes,
} from "@oleafly/snippets";
import { getEditorView } from "@/components/editor/cm/controller";
import { getWysiwygEditor, getWysiwygInsertions, isWysiwygActive } from "@/components/editor/wysiwyg/controller";
import { readClipboardText } from "@/lib/clipboard";
import { countUse } from "@/lib/app-usage";
import { logError } from "@/lib/log";
import { useFilesStore } from "@/store/files";
import { snippetLanguageForPath } from "./language";
import { snippetBody, visualEnv } from "./records";
import { useSnippetStore } from "./store";

function insertInVisualEditor(record: SnippetRecord, clipboard: string): boolean {
  const editor = getWysiwygEditor();
  const insertions = getWysiwygInsertions();
  const { activePath, projectName } = useFilesStore.getState();
  const body = snippetBody(record, snippetLanguageForPath(activePath));
  if (!editor?.isEditable || !insertions || !body) return false;
  const selection = insertions.takeSelection(editor.view);
  const filled = bodyForSelection(body) ?? body;
  const affixes = selection ? wrapAffixes(filled) : null;
  const wrapping = affixes ? findWrapping(selection, "", "", affixes) : null;
  if (wrapping) {
    const { before, after } = wrapping.affixes;
    const inner = selection.slice(before.length, selection.length - after.length);
    insertions.insertMarkdown(editor.view, inner, { from: 0, to: inner.length });
    return true;
  }
  const rendered = renderBody(selection ? filled : bodyWithoutSelection(body), visualEnv({ selection, clipboard, fileName: activePath, projectName }));
  const field = rendered.fields.find(({ index }) => index !== 0);
  const exit = { from: rendered.exit, to: rendered.exit };
  insertions.insertMarkdown(editor.view, rendered.text, field?.ranges[0] ?? (rendered.fields.length > 0 ? exit : (rendered.selected ?? exit)));
  useSnippetStore.getState().recordUse(record.id);
  countUse("editor.snippet.insert");
  return true;
}

/** Whether the snippet is meant for the kind of text at the cursor, such as math. */
export function fitsAtCursor(record: SnippetRecord, language: SnippetLanguage): boolean {
  if (isWysiwygActive()) return !record.inEnvironments?.length;
  const view = getEditorView();
  return view === null || snippetFitsAt(view.state, record, view.state.selection.main.from, language);
}

export function insertSnippetAtCursor(recordId: string, kind: Extract<SnippetTriggerKind, "palette" | "key"> = "palette"): boolean {
  const record = useSnippetStore.getState().library.byId(recordId);
  if (!record) return false;
  if (isWysiwygActive()) {
    if (!Object.values(record.bodies).some((body) => body && bodyUses(body, "CLIPBOARD"))) return insertInVisualEditor(record, "");
    readClipboardText()
      .catch(() => "")
      .then((clipboard) => insertInVisualEditor(record, clipboard))
      .catch((error: unknown) => void logError("insert a snippet with the clipboard", error));
    return true;
  }
  const view = getEditorView();
  if (!view) return false;
  const { from, to } = view.state.selection.main;
  if (!insertSnippet(view, record, from, to, kind)) return false;
  countUse("editor.snippet.insert");
  view.focus();
  return true;
}
