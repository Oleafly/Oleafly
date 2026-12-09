// @vitest-environment jsdom

import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };
import enWorkspace from "@/i18n/locales/en/workspace.json" with { type: "json" };
import { escapeRegExp } from "@/lib/regexp";
import { EDITOR_KEY_DEFAULTS, useEditorKeymapStore } from "@/store/editor-keymap";
import { useSettingsStore } from "@/store/settings";
import { SHORTCUT_DEFINITIONS, sameShortcutBinding, type ShortcutBinding, useShortcutStore } from "@/store/shortcuts";
import { ShortcutsSection } from "./ShortcutsSection";

const actions = enSettings.shortcuts.actions;
const editorLabels = enSettings.shortcuts.editorKeys.labels;
const terminalKeys = enSettings.shortcuts.terminalKeys;
const findInTerminal = enWorkspace.terminal.find.label;

function setPlatform(value: string) {
  Object.defineProperty(navigator, "platform", { value, configurable: true });
  useShortcutStore.getState().resetAll();
  useEditorKeymapStore.getState().resetAll();
}

function chord(binding: ShortcutBinding, apple: boolean): KeyboardEventInit {
  return {
    key: binding.key,
    metaKey: apple && Boolean(binding.mod),
    ctrlKey: Boolean(binding.ctrl) || (!apple && Boolean(binding.mod)),
    shiftKey: Boolean(binding.shift),
    altKey: Boolean(binding.alt),
  };
}

function conflictWith(label: string): string {
  return enSettings.shortcuts.error.conflict.replace("{{action}}", label);
}

function record(scope: HTMLElement, label: string, keys: KeyboardEventInit) {
  fireEvent.click(within(scope).getByRole("button", { name: new RegExp(`^Edit ${escapeRegExp(label)},`) }));
  fireEvent.keyDown(within(scope).getByRole("button", { name: new RegExp(`^Recording ${escapeRegExp(label)}\\.`) }), keys);
}

function recordEditorKey(id: keyof typeof editorLabels, keys: KeyboardEventInit) {
  const row = screen.getByTestId(`editor-key-row-${id}`);
  fireEvent.click(within(row).getByRole("button", { name: /^Edit / }));
  fireEvent.keyDown(within(row).getByRole("button", { name: /^Recording / }), keys);
  return row;
}

const DOCK = SHORTCUT_DEFINITIONS.filter(({ scope }) => scope === "dock");

beforeEach(() => {
  localStorage.clear();
  setPlatform("Win32");
});

afterEach(() => {
  useSettingsStore.setState({ notes: false });
});

describe("terminal dock shortcuts in Settings", () => {
  it.each(["Win32", "Linux x86_64", "MacIntel"])(
    "take their own defaults without an error while Notes is on (%s)",
    (platform) => {
      setPlatform(platform);
      useSettingsStore.setState({ notes: true });
      render(<ShortcutsSection />);
      const panel = screen.getByRole("tabpanel");
      expect(DOCK.map(({ id }) => id)).toContain("splitTerminalStacked");
      for (const { id, defaultBinding } of DOCK) {
        record(panel, actions[id].label, chord(defaultBinding, platform === "MacIntel"));
        expect(within(panel).queryByText(/^Already assigned to|is reserved by/u), id).not.toBeInTheDocument();
        expect(sameShortcutBinding(useShortcutStore.getState().bindings[id], defaultBinding), id).toBe(true);
      }
    },
    20_000,
  );

  it.each([
    ["Win32", "duplicate", { key: "d", ctrlKey: true, shiftKey: true }, "Mod-Shift-d"],
    ["MacIntel", "selectNextOccurrence", { key: "d", metaKey: true }, "Mod-d"],
  ] as const)("let an editor key share a key with a split shortcut on %s", async (platform, id, keys, recorded) => {
    setPlatform(platform);
    useEditorKeymapStore.getState().setKey(id, "");
    render(<ShortcutsSection />);
    await userEvent.setup().click(screen.getByTestId("shortcuts-tab-editor"));

    const row = recordEditorKey(id, keys);

    expect(row).not.toHaveTextContent(/^Already assigned to/u);
    expect(useEditorKeymapStore.getState().keys[id]).toBe(recorded);
    expect(useEditorKeymapStore.getState().keys[id]).toBe(EDITOR_KEY_DEFAULTS[id]);
  });

  it.each([
    ["MacIntel", "closeTerminal", { key: "f", metaKey: true }, findInTerminal],
    ["MacIntel", "nextTerminal", { key: "k", metaKey: true }, terminalKeys.clear],
    ["MacIntel", "previousTerminal", { key: "ArrowLeft", altKey: true }, terminalKeys.move],
    ["MacIntel", "splitTerminalSideBySide", { key: "ArrowRight", metaKey: true }, terminalKeys.move],
    ["MacIntel", "splitTerminalStacked", { key: "Backspace", metaKey: true }, terminalKeys.delete],
    ["MacIntel", "closeTerminal", { key: "/", ctrlKey: true }, terminalKeys.undo],
    ["Win32", "previousTerminal", { key: "F", ctrlKey: true, shiftKey: true }, findInTerminal],
    ["Win32", "closeTerminal", { key: "C", ctrlKey: true, shiftKey: true }, terminalKeys.copy],
    ["Win32", "nextTerminal", { key: "V", ctrlKey: true, shiftKey: true }, terminalKeys.paste],
    ["Win32", "splitTerminalSideBySide", { key: "ArrowLeft", altKey: true }, terminalKeys.move],
    ["Win32", "splitTerminalStacked", { key: "Delete", ctrlKey: true }, terminalKeys.delete],
    ["Linux x86_64", "splitTerminalStacked", { key: "F10", shiftKey: true }, terminalKeys.menu],
    ["Linux x86_64", "closeTerminal", { key: "C", ctrlKey: true, shiftKey: true }, terminalKeys.copy],
    ["Linux x86_64", "nextTerminal", { key: "V", ctrlKey: true, shiftKey: true }, terminalKeys.paste],
    ["Linux x86_64", "previousTerminal", { key: "ArrowRight", altKey: true }, terminalKeys.move],
    ["Linux x86_64", "splitTerminalSideBySide", { key: "Backspace", ctrlKey: true }, terminalKeys.delete],
  ] as const)("stay off a key a focused terminal keeps for itself on %s (%s)", (platform, id, keys, owner) => {
    setPlatform(platform);
    useShortcutStore.getState().setBinding("commandPalette", { key: "p", mod: true, shift: true });
    useShortcutStore.getState().setBinding("searchDocuments", { key: "g", mod: true, shift: true });
    render(<ShortcutsSection />);
    const panel = screen.getByRole("tabpanel");

    record(panel, actions[id].label, keys);

    expect(within(panel).getByText(conflictWith(owner))).toBeInTheDocument();
    const shortcut = DOCK.find((definition) => definition.id === id);
    expect(shortcut && sameShortcutBinding(useShortcutStore.getState().bindings[id], shortcut.defaultBinding)).toBe(true);
  });

  it.each([
    ["MacIntel", { key: "C", ctrlKey: true, shiftKey: true }, { key: "c", ctrl: true, shift: true, alt: false }],
    ["MacIntel", { key: "ArrowLeft", metaKey: true, shiftKey: true }, { key: "ArrowLeft", mod: true, shift: true, alt: false }],
    ["Win32", { key: "Backspace", ctrlKey: true }, { key: "Backspace", mod: true, shift: false, alt: false }],
    ["Linux x86_64", { key: "ArrowLeft", altKey: true, shiftKey: true }, { key: "ArrowLeft", shift: true, alt: true }],
  ] as const)("take a key the terminal leaves to the program on %s (%j)", (platform, keys, binding) => {
    setPlatform(platform);
    render(<ShortcutsSection />);
    const panel = screen.getByRole("tabpanel");

    record(panel, actions.nextTerminal.label, keys);

    expect(within(panel).queryByText(/^Already assigned to/u)).not.toBeInTheDocument();
    expect(useShortcutStore.getState().bindings.nextTerminal).toEqual(binding);
  });

  it("keep an app-wide action off their keys and stay off each other's", () => {
    render(<ShortcutsSection />);
    const panel = screen.getByRole("tabpanel");
    const sideBySide = { key: "d", ctrlKey: true, shiftKey: true };

    record(panel, actions.commandPalette.label, sideBySide);
    expect(within(panel).getByText(conflictWith(actions.splitTerminalSideBySide.label))).toBeInTheDocument();
    fireEvent.keyDown(within(panel).getByRole("button", { name: /^Recording / }), { key: "Escape" });

    record(panel, actions.splitTerminalStacked.label, sideBySide);
    expect(within(panel).getByText(conflictWith(actions.splitTerminalSideBySide.label))).toBeInTheDocument();
    fireEvent.keyDown(within(panel).getByRole("button", { name: /^Recording / }), { key: "Escape" });

    record(panel, actions.splitTerminalSideBySide.label, { key: "k", ctrlKey: true });
    expect(within(panel).getByText(conflictWith(actions.commandPalette.label))).toBeInTheDocument();
    expect(useShortcutStore.getState().bindings.commandPalette).toEqual({ key: "k", mod: true });
    expect(useShortcutStore.getState().bindings.splitTerminalSideBySide).toEqual({ key: "d", mod: true, shift: true });
  });
});
