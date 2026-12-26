// @vitest-environment jsdom

import { buildLibrary, parseSnippetFile } from "@oleafly/snippets";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import common from "@/i18n/locales/en/common.json" with { type: "json" };
import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };
import type { VscodeEditor } from "@/lib/settings-file/native";
import { useEditorKeymapStore } from "@/store/editor-keymap";
import { useKeymapProfileStore } from "@/store/keymap-profiles";
import { bindingKey, type ShortcutId, useShortcutStore } from "@/store/shortcuts";

const native = vi.hoisted(() => ({
  editors: [] as VscodeEditor[],
  picked: null as { name: string; text: string } | null,
}));
vi.mock("@/lib/settings-file/native", () => ({
  findVscodeKeybindings: async () => native.editors,
  pickSettingsFile: async () => native.picked,
}));

const saveAction = vi.hoisted(() => vi.fn(async (_action: unknown) => undefined));
vi.mock("@/features/actions/store", async (original) => ({ ...(await original<typeof import("@/features/actions/store")>()), saveAction }));

import { useActionStore } from "@/features/actions/store";
import { testAction } from "@/features/actions/test-helpers";
import { useSnippetStore } from "@/features/snippets/store";
import { ShortcutsSection } from "./ShortcutsSection";

const S = enSettings.shortcuts;
const appKey = (id: ShortcutId) => bindingKey(useShortcutStore.getState().bindings[id]);

function startRecording(testId: string): HTMLElement {
  const row = screen.getByTestId(testId);
  fireEvent.click(within(row).getByRole("button", { name: /^Edit / }));
  return within(row).getByRole("button", { name: /^Recording / });
}

async function choose(item: string) {
  const user = userEvent.setup();
  await user.click(screen.getByTestId("keymap-profile-trigger"));
  await user.click(await screen.findByRole("menuitem", { name: item }));
}

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(navigator, "platform", { value: "Win32", configurable: true });
  native.editors = [];
  native.picked = null;
  useKeymapProfileStore.getState().adopt([], "oleafly");
  useKeymapProfileStore.setState({ edits: {} });
  useKeymapProfileStore.getState().reset();
});

describe("a key that is taken", () => {
  it("moves with Enter and leaves the other action without one", () => {
    render(<ShortcutsSection />);
    const capture = startRecording("shortcut-row-recompile");
    fireEvent.keyDown(capture, { key: "k", ctrlKey: true });
    expect(screen.getByRole("alert")).toHaveTextContent(S.error.conflict.replace("{{action}}", S.actions.commandPalette.label));
    expect(appKey("recompile")).toBe("Mod-Enter");

    fireEvent.keyDown(capture, { key: "Enter" });
    expect([appKey("recompile"), appKey("commandPalette")]).toEqual(["Mod-k", ""]);
    expect(screen.getByTestId("shortcut-row-commandPalette")).toHaveTextContent(S.application.unbound);
  });

  it("moves away from one of the user's actions, which is named first", () => {
    const crop = { ...testAction("crop", [], { name: "Crop the figure", keys: "Alt-Shift-F3" }), source: "mine" as const, changed: false };
    useActionStore.setState({ records: [crop] });
    render(<ShortcutsSection />);
    const capture = startRecording("shortcut-row-recompile");
    fireEvent.keyDown(capture, { key: "F3", altKey: true, shiftKey: true });
    expect(screen.getByRole("alert")).toHaveTextContent(S.error.conflict.replace("{{action}}", "Crop the figure"));
    expect(saveAction).not.toHaveBeenCalled();
    fireEvent.keyDown(capture, { key: "Enter" });
    expect(appKey("recompile")).toBe("Alt-Shift-F3");
    expect(saveAction).toHaveBeenCalledWith({ ...crop, keys: "" });
    useActionStore.setState({ records: [] });
  });

  it("moves away from every snippet that has it, unless the shortcut never works in the document", () => {
    const initial = useSnippetStore.getState();
    const saveRecord = vi.fn(async () => undefined);
    const entries = {
      hl: { name: "Highlight", body: "x", keys: "Alt-Shift-F4", languages: ["latex"] },
      quote: { name: "Quote", body: "y", keys: "Alt-Shift-F4", languages: ["typst"] },
    };
    const files = [parseSnippetFile(JSON.stringify(entries), "mine", "user")];
    useSnippetStore.setState({ saveRecord, library: buildLibrary({ files, disabledCollections: new Set(), overrides: [], disabledRegex: new Set() }) });
    const pressed = { key: "F4", altKey: true, shiftKey: true };
    render(<ShortcutsSection />);

    fireEvent.keyDown(startRecording("shortcut-row-assistantEffort"), pressed);
    expect(appKey("assistantEffort")).toBe("Alt-Shift-F4");
    useShortcutStore.getState().resetBinding("assistantEffort");
    expect(saveRecord).not.toHaveBeenCalled();

    const capture = startRecording("shortcut-row-recompile");
    fireEvent.keyDown(capture, pressed);
    expect(screen.getByRole("alert")).toHaveTextContent(S.error.conflict.replace("{{action}}", "Highlight"));
    expect(saveRecord).not.toHaveBeenCalled();
    fireEvent.keyDown(capture, { key: "Enter" });
    expect(appKey("recompile")).toBe("Alt-Shift-F4");
    expect(saveRecord.mock.calls).toEqual([
      ["mine", expect.objectContaining({ id: "hl" })],
      ["mine", expect.objectContaining({ id: "quote" })],
    ]);
    expect(saveRecord.mock.calls.flat().filter((part) => typeof part === "object" && "keys" in part)).toEqual([]);
    useSnippetStore.setState(initial, true);
  });

  it("stays where it is with Escape, and another key can be tried first", () => {
    render(<ShortcutsSection />);
    const capture = startRecording("shortcut-row-recompile");
    fireEvent.keyDown(capture, { key: "k", ctrlKey: true });
    fireEvent.keyDown(capture, { key: "F4" });
    expect(appKey("recompile")).toBe("F4");
    fireEvent.keyDown(startRecording("shortcut-row-recompile"), { key: "k", ctrlKey: true });
    fireEvent.keyDown(screen.getByRole("button", { name: /^Recording / }), { key: "Escape" });
    expect([appKey("recompile"), appKey("commandPalette")]).toEqual(["F4", "Mod-k"]);
  });

  it("shows the key that was pressed and answers from the keyboard, with focus back on the key", async () => {
    const user = userEvent.setup();
    render(<ShortcutsSection />);
    const row = within(screen.getByTestId("shortcut-row-recompile"));
    const capture = startRecording("shortcut-row-recompile");
    await user.keyboard("{Control>}k{/Control}");
    expect(capture).toHaveTextContent("Ctrl+K");
    await user.keyboard("{Tab}");
    expect(row.getByRole("button", { name: S.conflicts.useHere })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(row.queryByRole("alert")).not.toBeInTheDocument();
    expect(capture).toHaveFocus();
    expect(appKey("commandPalette")).toBe("Mod-k");

    await user.click(capture);
    await user.keyboard("{Control>}k{/Control}{Tab}{Enter}");
    expect([appKey("recompile"), appKey("commandPalette")]).toEqual(["Mod-k", ""]);
    expect(capture).toHaveFocus();
  });

  it("is left alone with Cancel, or by moving on to something else", async () => {
    const user = userEvent.setup();
    render(<ShortcutsSection />);
    const row = within(screen.getByTestId("shortcut-row-recompile"));
    for (const leave of [() => user.click(row.getByRole("button", { name: common.actions.cancel })), () => user.keyboard("{Tab}{Tab}")]) {
      startRecording("shortcut-row-recompile");
      await user.keyboard("{Control>}k{/Control}");
      expect(row.getByRole("alert")).toBeInTheDocument();
      await leave();
      expect(row.queryByRole("alert")).not.toBeInTheDocument();
      expect([appKey("recompile"), appKey("commandPalette")]).toEqual(["Mod-Enter", "Mod-k"]);
    }
  });

  it("can't be taken from undo", () => {
    render(<ShortcutsSection />);
    const capture = startRecording("shortcut-row-recompile");
    fireEvent.keyDown(capture, { key: "z", ctrlKey: true });
    expect(screen.queryByRole("button", { name: new RegExp(S.conflicts.useHere) })).not.toBeInTheDocument();
    fireEvent.keyDown(capture, { key: "Enter" });
    expect(appKey("recompile")).toBe("Mod-Enter");
  });

  it("is cleared with Backspace, and the reset brings it back", () => {
    render(<ShortcutsSection />);
    fireEvent.keyDown(startRecording("shortcut-row-recompile"), { key: "Backspace" });
    expect(appKey("recompile")).toBe("");
    fireEvent.click(within(screen.getByTestId("shortcut-row-recompile")).getByRole("button", { name: /^Reset / }));
    expect(appKey("recompile")).toBe("Mod-Enter");
  });

  it("is pointed out when two actions already share it", () => {
    useShortcutStore.getState().setBinding("recompile", { key: "k", mod: true });
    render(<ShortcutsSection />);
    const notice = screen.getByTestId("key-conflicts");
    expect(notice).toHaveTextContent("Ctrl+K");
    fireEvent.click(within(notice).getByRole("button", { name: S.conflicts.keep.replace("{{action}}", S.actions.recompile.label) }));
    expect([appKey("recompile"), appKey("commandPalette")]).toEqual(["Mod-k", ""]);
    expect(screen.queryByTestId("key-conflicts")).not.toBeInTheDocument();
  });
});

describe("the profile menu", () => {
  it("lists the profiles, then saving, importing and exporting, with the one in use marked", async () => {
    render(<ShortcutsSection />);
    const trigger = screen.getByTestId("keymap-profile-trigger");
    expect(trigger).toHaveAccessibleName(`${S.profiles.label}: Oleafly`);
    await userEvent.setup().click(trigger);
    const menu = await screen.findByRole("menu");
    const names = (role: string) => within(menu).getAllByRole(role).map((item) => item.textContent);
    expect(names("menuitemradio")).toEqual(["Oleafly", "TeXstudio", "Texmaker"]);
    expect(within(menu).getByRole("menuitemradio", { checked: true })).toHaveTextContent("Oleafly");
    expect(names("menuitem")).toEqual([S.profiles.saveAs, S.profiles.importFile, S.profiles.importVscode, S.profiles.export]);
    for (const heading of [S.profiles.heading, S.profiles.import]) expect(within(menu).getByText(heading)).toBeInTheDocument();
    expect(within(menu).queryByText(S.profiles.saved)).not.toBeInTheDocument();
  });

  it("offers to undo, rename and delete only where that does something", async () => {
    useKeymapProfileStore.getState().select("texstudio");
    useShortcutStore.getState().setBinding("recompile", { key: "F4" });
    useKeymapProfileStore.getState().select("texmaker");
    useKeymapProfileStore.getState().saveAs("Thesis");
    render(<ShortcutsSection />);
    await userEvent.setup().click(screen.getByTestId("keymap-profile-trigger"));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByText(S.profiles.saved)).toBeInTheDocument();
    expect(within(menu).getByRole("menuitemradio", { checked: true })).toHaveTextContent("Thesis");
    expect(within(menu).getByRole("menuitemradio", { name: /^TeXstudio/ })).toHaveTextContent("[edited]");
    for (const item of [S.profiles.rename, S.profiles.delete]) expect(within(menu).getByRole("menuitem", { name: item })).toBeInTheDocument();
    expect(within(menu).queryByRole("menuitem", { name: S.profiles.undoChanges })).not.toBeInTheDocument();
  });

  it("says when a built-in profile was changed, and puts it back after asking", async () => {
    window.confirm = () => true;
    render(<ShortcutsSection />);
    expect(screen.queryByTestId("keymap-profile-edited")).not.toBeInTheDocument();
    fireEvent.keyDown(startRecording("shortcut-row-recompile"), { key: "F4" });
    expect(screen.getByTestId("keymap-profile-edited")).toHaveTextContent(S.profiles.edited);
    await choose(S.profiles.undoChanges);
    await waitFor(() => expect(appKey("recompile")).toBe("Mod-Enter"));
  });

  it("saves the keys in use under a name nobody has taken", async () => {
    useKeymapProfileStore.getState().select("texstudio");
    render(<ShortcutsSection />);
    await choose(S.profiles.saveAs);
    const field = screen.getByRole("textbox", { name: S.profiles.name });
    fireEvent.change(field, { target: { value: "texmaker" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(screen.getByRole("alert")).toHaveTextContent(S.profiles.nameTaken.replace("{{name}}", "texmaker"));
    fireEvent.change(field, { target: { value: "Thesis" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(useKeymapProfileStore.getState().custom).toMatchObject([{ name: "Thesis", base: "texstudio" }]);
    expect(screen.getByTestId("keymap-profile")).toHaveTextContent("Thesis");
  });

  it("shows what VS Code's file holds, then makes a profile of it", async () => {
    native.editors = [
      { name: "VS Code", files: [{ profile: null, text: '[{"key":"f9","command":"latex-workshop.build"},{"key":"f3","command":"x.y"}]' }] },
    ];
    render(<ShortcutsSection />);
    await choose(S.profiles.importVscode);
    const dialog = await screen.findByTestId("vscode-import", {}, { timeout: 15_000 });
    await waitFor(() => expect(within(dialog).getByText(S.actions.recompile.label)).toBeInTheDocument());
    expect(dialog).toHaveTextContent(S.vscode.skipped_one.replace("{{count}}", "1"));
    fireEvent.click(within(dialog).getByTestId("vscode-import-submit"));
    expect(useKeymapProfileStore.getState().custom).toMatchObject([{ name: "VS Code", app: { recompile: "F9" } }]);
    expect(appKey("recompile")).toBe("F9");
  }, 20_000);

  it("imports a profile file straight away and leaves out what it can't use", async () => {
    native.picked = {
      name: "lab.keys.json",
      text: '{"type":"oleafly-keyboard-profile","basedOn":"texmaker","shortcuts":{"teleport":"F2"},"editorKeys":{"fraction":"F4"}}',
    };
    render(<ShortcutsSection />);
    await choose(S.profiles.importFile);
    await waitFor(() => expect(useKeymapProfileStore.getState().custom).toHaveLength(1));
    expect(useKeymapProfileStore.getState().custom[0]).toMatchObject({ name: "lab", base: "texmaker" });
    expect(useEditorKeymapStore.getState().keys).toMatchObject({ fraction: "F4", commentLine: "Mod-t" });
  });
});
