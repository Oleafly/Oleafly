// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import en from "@/i18n/locales/en/editor.json" with { type: "json" };
import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };
import enWorkspace from "@/i18n/locales/en/workspace.json" with { type: "json" };
import { EDITOR_KEY_DEFAULTS, useEditorKeymapStore } from "@/store/editor-keymap";
import { useFilesStore } from "@/store/files";
import { useKeymapProfileStore } from "@/store/keymap-profiles";
import { useSettingsStore } from "@/store/settings";
import { useShortcutStore } from "@/store/shortcuts";
import { HotkeysModal } from "./HotkeysModal";

const hotkeys = en.hotkeys;
const actions = enSettings.shortcuts.actions;
const builtIn = enSettings.shortcuts.builtIn.labels;
const editorKeys = enSettings.shortcuts.editorKeys.labels;

function setPlatform(value: string) {
  Object.defineProperty(navigator, "platform", { value, configurable: true });
}

function keysOf(rowId: string): string[] {
  return within(screen.getByTestId(rowId))
    .getAllByText((_, element) => element?.getAttribute("data-slot") === "kbd")
    .map((kbd) => kbd.textContent ?? "");
}

function open() {
  useSettingsStore.setState({ hotkeysOpen: true });
  render(<HotkeysModal />);
}

describe("HotkeysModal", () => {
  beforeEach(() => {
    setPlatform("Win32");
    useSettingsStore.setState({ hotkeysOpen: false, settingsOpen: false, settingsInitialSection: "general", notes: false });
    useFilesStore.setState({ activePath: null });
    useShortcutStore.getState().resetAll();
    useEditorKeymapStore.setState({ keys: { ...EDITOR_KEY_DEFAULTS } });
  });

  afterEach(() => {
    setPlatform("");
    useShortcutStore.getState().resetAll();
  });

  it("renders nothing while closed", () => {
    const { container } = render(<HotkeysModal />);
    expect(container).toBeEmptyDOMElement();
  });

  it("lists every application shortcut with the key it has now", () => {
    open();
    expect(screen.getByRole("dialog")).toHaveAccessibleName(hotkeys.title);
    for (const id of ["recompile", "forwardSync", "toggleTerminal", "toggleSidebar", "focusNextPart", "zoomIn"] as const) {
      expect(screen.getByTestId(`app-${id}`)).toHaveTextContent(actions[id].label);
    }
    expect(keysOf("app-recompile")).toEqual(["Ctrl", "Enter"]);
    expect(keysOf("app-forwardSync")).toEqual(["Ctrl", "Shift", "J"]);
    expect(keysOf("app-focusPreviousPart")).toEqual(["Shift", "F6"]);
  });

  it("lists the terminal split shortcuts under Terminal", () => {
    open();
    expect(screen.getByTestId("app-splitTerminalSideBySide")).toHaveTextContent(actions.splitTerminalSideBySide.label);
    expect(keysOf("app-splitTerminalSideBySide")).toEqual(["Ctrl", "Shift", "D"]);
    expect(keysOf("app-splitTerminalStacked")).toEqual(["Ctrl", "Shift", "Alt", "D"]);
    const terminal = screen.getByRole("heading", { name: hotkeys.categories.terminal }).parentElement;
    expect(terminal && within(terminal).getByTestId("app-splitTerminalStacked")).toBeInTheDocument();
  });

  it("shows Cmd+D and Cmd+Shift+D for the terminal splits on macOS", () => {
    setPlatform("MacIntel");
    useShortcutStore.getState().resetAll();
    open();
    expect(keysOf("app-splitTerminalSideBySide")).toEqual(["⌘", "D"]);
    expect(keysOf("app-splitTerminalStacked")).toEqual(["⌘", "⇧", "D"]);
  });

  it("follows a rebound shortcut", () => {
    const { bindings } = useShortcutStore.getState();
    useShortcutStore.setState({ bindings: { ...bindings, forwardSync: { key: "p", mod: true, alt: true } } });
    open();
    expect(keysOf("app-forwardSync")).toEqual(["Ctrl", "Alt", "P"]);
  });

  it("uses macOS glyphs on a Mac", () => {
    setPlatform("MacIntel");
    open();
    expect(keysOf("app-recompile")).toEqual(["⌘", "↵"]);
    expect(keysOf("built-in-redo")).toEqual(["⌘", "⇧", "Z", "⌘", "Y"]);
  });

  it("groups the file path shortcuts under Explorer", () => {
    open();
    const files = enWorkspace.files;
    expect(screen.getByTestId("app-copyPath")).toHaveTextContent(files.copyPath);
    expect(screen.getByRole("heading", { name: files.title })).toBeInTheDocument();
  });

  it("derives editor-key rows from the remappable bindings and skips unbound ones", () => {
    open();
    expect(keysOf("editor-key-deleteLine")).toEqual(["Ctrl", "Shift", "K"]);
    expect(keysOf("editor-key-selectNextOccurrence")).toEqual(["Ctrl", "D"]);
    expect(keysOf("editor-key-gotoLine")).toEqual(["Ctrl", "G"]);
    expect(screen.queryByTestId("editor-key-titleCase")).not.toBeInTheDocument();
    expect(screen.queryByTestId("editor-key-uppercase")).not.toBeInTheDocument();
  });

  it("lists the fixed editor keys and hides one that a bound editor key takes over", () => {
    useEditorKeymapStore.setState({ keys: { ...EDITOR_KEY_DEFAULTS, titleCase: "F12" } });
    open();
    expect(screen.getByTestId("built-in-findReferences")).toHaveTextContent(builtIn.findReferences);
    expect(screen.getByTestId("editor-key-toggleTabFocus")).toHaveTextContent(builtIn.toggleTabFocusMode);
    expect(screen.queryByTestId("built-in-goToDefinition")).not.toBeInTheDocument();
    expect(screen.queryByTestId("built-in-insertBlankLine")).not.toBeInTheDocument();
  });

  it("shows the keys of the profile in use, and drops a fixed key the profile gives away", () => {
    useFilesStore.setState({ activePath: "main.tex" });
    useKeymapProfileStore.getState().select("texstudio");
    try {
      open();
      expect(keysOf("app-recompile")).toEqual(["F5"]);
      expect(keysOf("editor-key-inlineMath")).toEqual(["Ctrl", "Shift", "M"]);
      expect(keysOf("editor-key-closeEnvironment")).toEqual(["Alt", "Enter", "Ctrl", "Alt", "."]);
      expect(keysOf("editor-key-askAi")).toEqual(["Ctrl", "J"]);
      expect(screen.queryByTestId("built-in-selectAllMatches")).not.toBeInTheDocument();
    } finally {
      useKeymapProfileStore.getState().select("oleafly");
    }
  });

  it("lists the Typst keys only while a Typst file is open", () => {
    useFilesStore.setState({ activePath: "chapters/intro.typ" });
    open();
    expect(screen.getByRole("heading", { name: hotkeys.categories.typst })).toBeInTheDocument();
    expect(screen.getByTestId("built-in-typstContinueList")).toHaveTextContent(builtIn.typstContinueList);
    expect(keysOf("built-in-typstMathPair")).toEqual(["$", "Space"]);
    expect(screen.getByTestId("built-in-slashCommandMenu")).toBeInTheDocument();
    expect(screen.queryByTestId("editor-key-closeEnvironment")).not.toBeInTheDocument();
  });

  it("lists the LaTeX keys for a LaTeX file", () => {
    useFilesStore.setState({ activePath: "main.tex" });
    open();
    expect(keysOf("editor-key-closeEnvironment")).toEqual(["Ctrl", "Alt", "."]);
    expect(screen.queryByTestId("built-in-typstContinueList")).not.toBeInTheDocument();
    expect(screen.queryByTestId("built-in-markdownStrike")).not.toBeInTheDocument();
  });

  it("lists the Markdown keys for a Markdown file without the slash menu", () => {
    useFilesStore.setState({ activePath: "README.md" });
    open();
    expect(screen.getByTestId("built-in-markdownStrike")).toHaveTextContent(builtIn.noteStrike);
    expect(screen.queryByTestId("built-in-slashCommandMenu")).not.toBeInTheDocument();
  });

  it("filters on label, category and key, and says when nothing matches", () => {
    open();
    const search = screen.getByLabelText(hotkeys.searchLabel);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    fireEvent.change(search, { target: { value: actions.forwardSync.label } });
    expect(screen.getByTestId("app-forwardSync")).toBeInTheDocument();
    expect(screen.queryByTestId("app-recompile")).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: "F6" } });
    expect(screen.getByTestId("app-focusNextPart")).toBeInTheDocument();

    fireEvent.change(search, { target: { value: "no such shortcut" } });
    expect(screen.getByRole("status")).toHaveTextContent(hotkeys.empty);
  });

  it("shows a new search's results from the top of the list", () => {
    open();
    const list = screen.getByTestId("app-recompile").closest(".overflow-auto") as HTMLElement;
    list.scrollTop = 240;
    fireEvent.change(screen.getByLabelText(hotkeys.searchLabel), { target: { value: "zoom" } });
    expect(list.scrollTop).toBe(0);
  });

  it("closes from the backdrop and from the header button", () => {
    open();
    fireEvent.mouseDown(screen.getAllByLabelText(hotkeys.close)[0]);
    expect(useSettingsStore.getState().hotkeysOpen).toBe(false);
  });

  it("hands off to the shortcut settings section", async () => {
    open();
    fireEvent.click(screen.getByLabelText(hotkeys.openSettings));
    expect(useSettingsStore.getState().hotkeysOpen).toBe(false);
    expect(useSettingsStore.getState().settingsInitialSection).toBe("shortcuts");
    await waitFor(() => expect(useSettingsStore.getState().settingsOpen).toBe(true));
  });

  it("names editor keys from the Settings catalog", () => {
    open();
    expect(screen.getByTestId("editor-key-toggleComment")).toHaveTextContent(editorKeys.toggleComment);
  });
});
