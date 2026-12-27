import { recompileWithPreview, togglePane, togglePreviewPane } from "@/lib/compile-preview";
import { cyclePaneFocus } from "@/lib/pane-focus";
import { projectCovered } from "@/lib/project-covered";
import type { MainShortcut } from "@/lib/preview-shortcuts";
import { useCompileStore } from "@/store/compile";
import { useSettingsStore } from "@/store/settings";
import { useTourStore } from "@/store/tours";

const settings = () => useSettingsStore.getState();

async function onFrontFile(id: "copyPath" | "copyRelativePath" | "revealInFileManager"): Promise<void> {
  const [{ frontFilePath }, { FILE_PATH_ACTIONS }] = await Promise.all([
    import("@/components/editor/editor-tabs"),
    import("@/components/files/file-path-actions"),
  ]);
  const path = frontFilePath();
  if (path) FILE_PATH_ACTIONS[id](path);
}

function stepTab(step: 1 | -1): Promise<void> {
  return import("@/components/editor/editor-tab-actions").then((tabs) => tabs.stepEditorTab(step));
}

const ACTIONS: Readonly<Record<MainShortcut, () => unknown>> = {
  recompile: () => recompileWithPreview(),
  compileOnly: () => useCompileStore.getState().recompile(),
  forwardSync: () => import("@/features/synctex").then((synctex) => synctex.forwardFromCursor()),
  commandPalette: () => settings().setPaletteOpen(!settings().paletteOpen),
  searchDocuments: () => settings().setSearchOpen(!settings().searchOpen),
  shortcutReference: () => settings().setHotkeysOpen(true),
  openSettings: () => settings().setSettingsOpen(true),
  newProject: () => settings().setNewProjectOpen(true),
  toggleTerminal: () => settings().toggleTerminal(),
  newTerminal: () => import("@/lib/terminal-open").then((terminals) => terminals.openNewTerminal()),
  toggleSidebar: () => settings().toggleTree(),
  toggleEditor: () => togglePane("editor"),
  togglePreview: () => togglePreviewPane(),
  toggleAssistant: () => togglePane("assistant"),
  toggleDiffPanel: () => import("@/components/editor/diff/turn-diff").then((diff) => diff.toggleDiffPanel()),
  toggleZenMode: () => import("@/lib/zen-mode").then((zen) => zen.toggleZenMode()),
  openFolder: () => import("@/features/open-folder").then((folders) => folders.openFolderWithPicker()),
  newWindow: () => import("@/features/open-folder").then((folders) => folders.openNewWindow()),
  copyPath: () => onFrontFile("copyPath"),
  copyRelativePath: () => onFrontFile("copyRelativePath"),
  revealInFileManager: () => onFrontFile("revealInFileManager"),
  nextTab: () => stepTab(1),
  previousTab: () => stepTab(-1),
  openActions: () => import("@/features/actions/ActionsButton").then((actions) => actions.toggleActionsMenu()),
  runLastAction: () => import("@/features/actions/runner").then((actions) => void actions.runLastAgain()),
  focusNextPart: () => cyclePaneFocus(false),
  focusPreviousPart: () => cyclePaneFocus(true),
};

const ANYWHERE: ReadonlySet<MainShortcut> = new Set(["openSettings", "openFolder", "newProject", "newWindow", "commandPalette", "searchDocuments", "shortcutReference"]);

export async function runMainShortcut(id: MainShortcut): Promise<boolean> {
  if (useTourStore.getState().activeTourId) return false;
  if (!ANYWHERE.has(id) && projectCovered()) return false;
  await ACTIONS[id]();
  return true;
}
