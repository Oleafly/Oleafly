import { startCompletion } from "@codemirror/autocomplete";
import {
  copyLineDown,
  copyLineUp,
  cursorSubwordBackward,
  cursorSubwordForward,
  selectParentSyntax,
  selectSubwordBackward,
  selectSubwordForward,
  toggleBlockComment,
} from "@codemirror/commands";
import {
  findNext,
  findPrevious,
  openSearchPanel,
  SearchQuery,
  selectSelectionMatches,
  setSearchQuery,
} from "@codemirror/search";
import { type Extension, Prec } from "@codemirror/state";
import { type Command, type KeyBinding, keymap } from "@codemirror/view";
import { openReplacePanel } from "@oleafly/editor";
import { type BuiltInKeyId, builtInKeys } from "@/lib/built-in-keys";
import { announceSave } from "@/lib/save-hooks";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";

function findSelection(step: Command): Command {
  return (view) => {
    const { from, to } = view.state.selection.main;
    const text = view.state.sliceDoc(from, to);
    if (!text || text.includes("\n")) return false;
    view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: text })) });
    return step(view);
  };
}

const toggleWordWrap: Command = () => {
  const settings = useSettingsStore.getState();
  settings.setEditorLineWrap(!settings.editorLineWrap);
  return true;
};

const saveFile: Command = () => {
  const files = useFilesStore.getState();
  announceSave(files.activePath, files.saveActive());
  return true;
};

function bind(id: BuiltInKeyId, run: Command, shift?: Command): KeyBinding[] {
  return builtInKeys(id).map((key) => ({ key, run, shift, preventDefault: true }));
}

export const vscodeKeymap: Extension = [
  Prec.high(keymap.of(bind("expandSelection", selectParentSyntax))),
  Prec.low(
    keymap.of([
      ...bind("copyLineUp", copyLineUp),
      ...bind("copyLineDown", copyLineDown),
      ...bind("changeAllOccurrences", selectSelectionMatches),
      ...bind("findWithSelection", openSearchPanel),
      ...bind("findSelectionNext", findSelection(findNext)),
      ...bind("findSelectionPrevious", findSelection(findPrevious)),
      ...bind("openReplace", openReplacePanel),
      ...bind("wordPartLeft", cursorSubwordBackward, selectSubwordBackward),
      ...bind("wordPartRight", cursorSubwordForward, selectSubwordForward),
      ...bind("toggleBlockComment", toggleBlockComment),
      ...bind("triggerAutocomplete", startCompletion),
      ...bind("toggleWordWrap", toggleWordWrap),
      ...bind("saveFile", saveFile),
    ]),
  ),
];
