// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  setFocus: vi.fn(async () => {}),
  ran: [] as string[],
}));

vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ label: "main", setFocus: mocks.setFocus }) }));
vi.mock("@/lib/compile-preview", () => ({
  recompileWithPreview: () => mocks.ran.push("recompile"),
  togglePreviewPane: () => mocks.ran.push("togglePreview"),
  togglePane: (pane: string) => mocks.ran.push(pane === "editor" ? "toggleEditor" : "toggleAssistant"),
}));
vi.mock("@/features/synctex", () => ({ forwardFromCursor: async () => mocks.ran.push("forwardSync") }));
vi.mock("@/lib/terminal-open", () => ({ openNewTerminal: () => mocks.ran.push("newTerminal") }));
vi.mock("@/components/editor/diff/turn-diff", () => ({ toggleDiffPanel: () => mocks.ran.push("toggleDiffPanel") }));
vi.mock("@/lib/zen-mode", () => ({ toggleZenMode: () => mocks.ran.push("toggleZenMode") }));
vi.mock("@/features/open-folder", () => ({
  openFolderWithPicker: async () => mocks.ran.push("openFolder"),
  openNewWindow: async () => mocks.ran.push("newWindow"),
}));
vi.mock("@/components/editor/editor-tabs", () => ({ frontFilePath: () => "chapters/intro.tex" }));
vi.mock("@/components/editor/editor-tab-actions", () => ({
  stepEditorTab: (step: number) => mocks.ran.push(step > 0 ? "nextTab" : "previousTab"),
}));
vi.mock("@/store/compile", () => ({ useCompileStore: { getState: () => ({ recompile: () => mocks.ran.push("compileOnly") }) } }));
vi.mock("@/components/files/file-path-actions", () => ({
  FILE_PATH_ACTIONS: {
    copyPath: (path: string) => mocks.ran.push(`copyPath ${path}`),
    copyRelativePath: (path: string) => mocks.ran.push(`copyRelativePath ${path}`),
    revealInFileManager: (path: string) => mocks.ran.push(`revealInFileManager ${path}`),
  },
}));
vi.mock("@/features/actions/ActionsButton", () => ({ toggleActionsMenu: () => mocks.ran.push("openActions") }));
vi.mock("@/features/actions/runner", () => ({ runLastAgain: async () => mocks.ran.push("runLastAction") }));
vi.mock("@/lib/pane-focus", () => ({ cyclePaneFocus: (backwards: boolean) => mocks.ran.push(backwards ? "focusPreviousPart" : "focusNextPart") }));

import { runPreviewCommand } from "@/lib/preview-commands";
import { MAIN_SHORTCUTS, PREVIEW_SHORTCUT_ROUTES, shortcutForMain } from "@/lib/preview-shortcuts";
import { NATIVE_MENU_SHORTCUTS } from "@/lib/native-dock-shortcuts";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { SHORTCUT_DEFINITIONS, type ShortcutBinding, type ShortcutId, useShortcutStore } from "@/store/shortcuts";
import { useTourStore } from "@/store/tours";

function press(binding: ShortcutBinding): KeyboardEvent {
  const backquote = binding.key === "`" || binding.key === "~";
  return new KeyboardEvent("keydown", {
    key: binding.key,
    code: backquote ? "Backquote" : "",
    ctrlKey: Boolean(binding.mod || binding.ctrl),
    shiftKey: Boolean(binding.shift),
    altKey: Boolean(binding.alt),
  });
}

const SETTINGS_EFFECTS: Partial<Record<ShortcutId, () => boolean>> = {
  commandPalette: () => useSettingsStore.getState().paletteOpen,
  searchDocuments: () => useSettingsStore.getState().searchOpen,
  shortcutReference: () => useSettingsStore.getState().hotkeysOpen,
  openSettings: () => useSettingsStore.getState().settingsOpen,
  newProject: () => useSettingsStore.getState().newProjectOpen,
  toggleTerminal: () => useSettingsStore.getState().terminalOpen,
  toggleSidebar: () => !useSettingsStore.getState().showTree,
};

beforeEach(() => {
  mocks.ran.length = 0;
  mocks.setFocus.mockClear();
  useFilesStore.setState({ projectId: "paper" });
  useTourStore.setState({ activeTourId: null });
  useSettingsStore.setState({ paletteOpen: false, searchOpen: false, hotkeysOpen: false, settingsOpen: false, newProjectOpen: false, terminalOpen: false, showTree: true });
});

describe("the detached PDF window's keyboard table", () => {
  it("decides where every app shortcut runs", () => {
    expect(Object.keys(PREVIEW_SHORTCUT_ROUTES).sort()).toEqual(SHORTCUT_DEFINITIONS.map(({ id }) => id).sort());
    expect(PREVIEW_SHORTCUT_ROUTES.zoomIn.runs).toBe("window");
    expect(PREVIEW_SHORTCUT_ROUTES.recompile).toEqual({ runs: "main", raise: false });
    expect(PREVIEW_SHORTCUT_ROUTES.forwardSync).toEqual({ runs: "main", raise: false });
    expect(PREVIEW_SHORTCUT_ROUTES.commandPalette).toEqual({ runs: "main", raise: true });
  });

  it.each([false, true])("sends each main shortcut pressed in the window to main once (macOS menu keys handled by the menu: %s)", (nativeMenu) => {
    const { bindings } = useShortcutStore.getState();
    for (const { id } of SHORTCUT_DEFINITIONS) {
      const route = PREVIEW_SHORTCUT_ROUTES[id];
      const claimed = shortcutForMain(press(bindings[id]), bindings, nativeMenu);
      if (route.runs !== "main" || !bindings[id].key) {
        expect(claimed === null || claimed !== id, id).toBe(true);
        continue;
      }
      expect(claimed, id).toBe(nativeMenu && NATIVE_MENU_SHORTCUTS.has(id) ? null : id);
    }
  });

  it("leaves the PDF's own keys and the interface zoom to the window", () => {
    const { bindings } = useShortcutStore.getState();
    for (const key of [
      { key: "f", ctrlKey: true },
      { key: "r", ctrlKey: true, shiftKey: true },
      { key: "Escape" },
      { key: "PageDown" },
      { key: "ArrowDown" },
      { key: " " },
      { key: "Home" },
      { key: "j" },
      { key: "k" },
      { key: "=", ctrlKey: true },
      { key: "-", ctrlKey: true },
      { key: "0", ctrlKey: true },
    ]) {
      expect(shortcutForMain(new KeyboardEvent("keydown", key), bindings, false), key.key).toBeNull();
    }
  });

  it.each(MAIN_SHORTCUTS.map((id) => [id]))("runs %s in the main window and raises it only when the result shows there", async (id) => {
    await runPreviewCommand("paper", { action: "shortcut", id }, true);
    const effect = SETTINGS_EFFECTS[id];
    if (effect) expect(effect(), id).toBe(true);
    else expect(mocks.ran.join(" "), id).toContain(id);
    const route = PREVIEW_SHORTCUT_ROUTES[id];
    expect(mocks.setFocus.mock.calls.length, id).toBe(route.runs === "main" && route.raise ? 1 : 0);
  });

  it("acts on the editor's front file for the file path keys", async () => {
    await runPreviewCommand("paper", { action: "shortcut", id: "copyRelativePath" }, true);
    expect(mocks.ran).toEqual(["copyRelativePath chapters/intro.tex"]);
  });

  it("does nothing during a tour, and ignores ids the window may not send", async () => {
    useTourStore.setState({ activeTourId: "workspace" });
    await runPreviewCommand("paper", { action: "shortcut", id: "commandPalette" }, true);
    useTourStore.setState({ activeTourId: null });
    await runPreviewCommand("paper", { action: "shortcut", id: "zoomIn" as never }, true);
    await runPreviewCommand("paper", { action: "shortcut", id: "notesGraph" as never }, true);
    expect(useSettingsStore.getState().paletteOpen).toBe(false);
    expect(mocks.ran).toEqual([]);
    expect(mocks.setFocus).not.toHaveBeenCalled();
  });
});
