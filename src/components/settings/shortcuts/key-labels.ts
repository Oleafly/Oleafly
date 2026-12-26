import { i18n } from "@/i18n";
import type { Resources } from "@/i18n/resources-types";
import { type BuiltInKeyId, builtInKeyLabelId } from "@/lib/built-in-keys";
import type { KeyAction } from "@/lib/keymap-conflicts";
import { EDITOR_KEY_DEFINITIONS, type EditorKeyId } from "@/store/editor-keymap";

export function builtInLabel(id: BuiltInKeyId): string {
  const labelId = builtInKeyLabelId(id);
  return i18n.t(($) => $.settings.shortcuts.builtIn.labels[labelId]);
}

const BUILT_IN_BY_ACTION = new Map(EDITOR_KEY_DEFINITIONS.map(({ id, builtIn }) => [id, builtIn]));

// Actions the editor's toolbar and menus already have a name for.
const SHARED_LABELS: Partial<Record<EditorKeyId, () => string>> = {
  underline: () => i18n.t(($) => $.editor.toolbar.underline),
  subscript: () => i18n.t(($) => $.editor.toolbar.subscript),
  superscript: () => i18n.t(($) => $.editor.toolbar.superscript),
  fraction: () => i18n.t(($) => $.editor.toolbar.fraction),
  inlineMath: () => i18n.t(($) => $.editor.contextMenu.inlineMath),
  displayMath: () => i18n.t(($) => $.editor.contextMenu.displayMath),
  equation: () => i18n.t(($) => $.editor.contextMenu.numberedEquation),
};

type OwnLabelId = keyof Resources["settings"]["shortcuts"]["editorKeys"]["labels"];

function editorActionLabel(id: EditorKeyId): string {
  const builtIn = BUILT_IN_BY_ACTION.get(id);
  if (builtIn) return builtInLabel(builtIn);
  const shared = SHARED_LABELS[id];
  return shared ? shared() : i18n.t(($) => $.settings.shortcuts.editorKeys.labels[id as OwnLabelId]);
}

export function keyActionLabel(action: KeyAction): string {
  if (action.kind === "editor") return editorActionLabel(action.id);
  return i18n.t(($) => $.settings.shortcuts.actions[action.id].label);
}
