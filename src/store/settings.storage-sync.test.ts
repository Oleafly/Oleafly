// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isFindingSuppressedHere, suppressFindingHere } from "@/lib/proofreading/ignored";
import { installStorageSync } from "@/lib/storage-sync";
import { TERMINAL_COLOR_THEMES, useSettingsStore } from "./settings";

const changeLocalePreference = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/i18n/desktop", () => ({ changeLocalePreference }));

const PROOFREADING_EVENT = "oleafly:proofreading-settings-changed";

function changeElsewhere(entries: Record<string, string> | null): number {
  if (entries === null) localStorage.clear();
  for (const [key, value] of Object.entries(entries ?? {})) localStorage.setItem(key, value);
  const writes = vi.spyOn(Storage.prototype, "setItem");
  const removals = vi.spyOn(Storage.prototype, "removeItem");
  for (const key of entries === null ? [null] : Object.keys(entries)) {
    window.dispatchEvent(new StorageEvent("storage", { key, storageArea: localStorage }));
  }
  const written = writes.mock.calls.length + removals.mock.calls.length;
  writes.mockRestore();
  removals.mockRestore();
  return written;
}

let uninstall: () => void = () => {};

beforeEach(() => {
  localStorage.clear();
  useSettingsStore.getState().resetToDefaults();
  changeLocalePreference.mockClear();
  uninstall = installStorageSync(window);
});

afterEach(() => uninstall());

describe("settings changed in another window", () => {
  it("applies them here without writing them back", () => {
    const nord = TERMINAL_COLOR_THEMES.nord.colors;
    const written = changeElsewhere({
      "oleafly.fontSize": "18",
      "oleafly.editor.keymap": "vim",
      "oleafly.vim": "1",
      "oleafly.terminal.colorTheme": "nord",
      "oleafly.terminal.background": nord.background,
      "oleafly.terminal.foreground": nord.foreground,
      "oleafly.terminal.cursorColor": nord.cursor,
      "oleafly.notes.fontSize": "18",
      "oleafly.locale": "fr",
      "oleafly.typst.formatterLineWidth": "999",
      "oleafly.pdf.darkMode": "1",
      "oleafly.html.darkMode": "0",
    });

    expect(written).toBe(0);
    expect(useSettingsStore.getState()).toMatchObject({
      editorFontSize: 18,
      editorKeymap: "vim",
      vim: true,
      terminalColorTheme: "nord",
      terminalBackground: nord.background,
      notesFontSize: 18,
      uiLocalePreference: "fr",
      typstFormatterLineWidth: 120,
      pdfDarkMode: "on",
      htmlDarkMode: "off",
    });
    expect(changeLocalePreference).not.toHaveBeenCalled();
  });

  it("leaves this window's own layout alone", () => {
    useSettingsStore.setState({ terminalOpen: true, chatFloating: false, viewMode: "split" });

    changeElsewhere({ "oleafly.ai.floating": "1", "oleafly.ai.composerHeight": "300", "oleafly.fontSize": "20" });

    expect(useSettingsStore.getState()).toMatchObject({
      terminalOpen: true,
      chatFloating: false,
      viewMode: "split",
      aiComposerHeight: 56,
      editorFontSize: 20,
    });
  });

  it("tells the proofreaders only when a proofreading setting changed", () => {
    const heard = vi.fn();
    window.addEventListener(PROOFREADING_EVENT, heard);

    changeElsewhere({ "oleafly.editor.tabSize": "2" });
    changeElsewhere({ "oleafly.harper": "0" });
    window.removeEventListener(PROOFREADING_EVENT, heard);

    expect(heard).toHaveBeenCalledOnce();
    expect((heard.mock.calls[0][0] as CustomEvent).detail).toEqual({ setting: "sync", spellcheck: true, harper: false });
    expect(useSettingsStore.getState().harper).toBe(false);
  });

  it("lets findings come back here when another window turns their Harper rule on again", () => {
    useSettingsStore.getState().setHarperDisabledRules(["AnA", "Hedging"]);
    suppressFindingHere("p", "main.tex", "AnA:abcd1234");
    suppressFindingHere("p", "main.tex", "Hedging:abcd1234");

    changeElsewhere({ "oleafly.harper.disabledRules": JSON.stringify(["Hedging"]) });

    expect(useSettingsStore.getState().harperDisabledRules).toEqual(["Hedging"]);
    expect(isFindingSuppressedHere("p", "main.tex", "AnA:abcd1234")).toBe(false);
    expect(isFindingSuppressedHere("p", "main.tex", "Hedging:abcd1234")).toBe(true);
  });

  it("goes back to the defaults when another window clears storage", () => {
    useSettingsStore.getState().setEditorFontSize(22);
    useSettingsStore.getState().setPdfDarkMode("on");

    expect(changeElsewhere(null)).toBe(0);

    expect(useSettingsStore.getState()).toMatchObject({ editorFontSize: 13, pdfDarkMode: "off" });
  });
});
