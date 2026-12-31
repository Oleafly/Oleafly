import { type BackgroundDocumentChange, editBackgroundDocument, getEditorDocumentPath, getEditorView } from "@oleafly/editor";
import { minimalReplacement } from "@oleafly/editor/minimal-replacement";
import { type UndoStep, undoStep } from "@oleafly/editor/undo-step";
import { isWysiwygActive } from "@/components/editor/wysiwyg/controller";
import { sharedBaseOption } from "@/lib/shared-document-writes";
import { useFilesStore } from "@/store/files";

type Changes = readonly BackgroundDocumentChange[];

function editShownDocument(path: string, text: string, changes: Changes, step: UndoStep): boolean {
  const view = getEditorView();
  const before = view?.state.doc;
  if (!view || !before || isWysiwygActive() || getEditorDocumentPath() !== path || before.toString() !== text) return false;
  step(view, { changes });
  return view.state.doc !== before;
}

export function editOpenFile(
  path: string,
  next: string,
  { changes, step = undoStep() }: { changes?: Changes; step?: UndoStep } = {},
): boolean {
  const files = useFilesStore.getState();
  const text = files.files[path]?.content ?? "";
  const edits = changes ?? [minimalReplacement(text, next)];
  if (editShownDocument(path, text, edits, step)) return true;
  const shown = files.activePath === path;
  if (!files.setContent(path, next, { bumpVersion: shown })) return false;
  if (!shown) editBackgroundDocument(path, text, edits);
  return true;
}

export async function writeProjectText(
  projectId: string | null,
  path: string,
  next: string,
  base: string | undefined,
  step?: UndoStep,
): Promise<boolean> {
  const files = useFilesStore.getState();
  if (files.projectId === projectId && files.files[path] !== undefined) {
    if (!editOpenFile(path, next, { step })) return false;
    await useFilesStore.getState().saveFile(path);
  } else if (projectId) {
    await files.writeProjectFile(projectId, path, next, ...sharedBaseOption(projectId, base));
  }
  return true;
}
