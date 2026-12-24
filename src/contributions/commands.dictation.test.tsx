// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commandKeys, commandKeywords, commandLabel, commandsFor, registry, type AppContext } from "@oleafly/registry";
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { bindingKey, useShortcutStore } from "@/store/shortcuts";

const mocks = vi.hoisted(() => ({
  tauri: true,
  request: vi.fn(),
  release: vi.fn(),
  hold: false,
  reveal: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/core")>()),
  isTauri: () => mocks.tauri,
}));
vi.mock("@/lib/dictation", () => ({ requestDictation: mocks.request, releaseDictation: mocks.release }));
vi.mock("@/store/dictation", () => ({ useDictationStore: { getState: () => ({ hold: mocks.hold }) } }));
vi.mock("@/features/assistant-handoff", () => ({ handoffToAssistant: vi.fn(), revealAssistant: mocks.reveal }));
vi.mock("@/lib/log", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/log")>()),
  logError: mocks.logError,
}));
vi.mock("@/store/files", () => ({
  useFilesStore: { getState: () => ({ engine: null, engineLoaded: false, activePath: null }) },
}));
vi.mock("@/components/editor/cm/controller", () => ({
  getEditorView: vi.fn(),
  wrapSelection: vi.fn(),
  insertAtCursor: vi.fn(),
}));
vi.mock("@/features/export", () => ({ exportCurrentPdf: vi.fn() }));
vi.mock("@/features/synctex", () => ({ forwardFromCursor: vi.fn() }));
vi.mock("@/lib/tauri", () => ({ clearBuildCache: vi.fn() }));
vi.mock("@/store/settings", () => ({ useSettingsStore: { getState: () => ({}) } }));
vi.mock("@/store/compile", () => ({ useCompileStore: { getState: () => ({}) } }));
vi.mock("@/store/citation", () => ({ useCitationStore: { getState: () => ({}) } }));

import { registerPaletteCommands } from "./commands";

const project: AppContext = { projectId: "thesis-1", projectKind: null, theme: "light" };

function dictationCommand() {
  return commandsFor("palette", project).find((command) => command.id === "palette.start-dictation");
}

const BINDING = { key: "F8" };
const original = useShortcutStore.getState().bindings;

function press(init: KeyboardEventInit, type: "keydown" | "keyup" = "keydown") {
  const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
  document.body.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  registry.commands.length = 0;
  mocks.tauri = true;
  mocks.request.mockReset();
  mocks.release.mockReset();
  mocks.hold = false;
  mocks.reveal.mockReset();
  mocks.logError.mockReset();
  registerPaletteCommands();
});

afterEach(() => {
  registry.commands.length = 0;
  useShortcutStore.setState({ bindings: original });
});

describe("Start dictation", () => {
  it("is a palette command on Mod-Shift-Space that follows a key the person chooses", () => {
    const command = dictationCommand();
    expect(command && commandLabel(command, project)).toBe(enShell.commands.startDictation.label);
    expect(command && commandKeywords(command, project)).toContain("microphone");
    expect(command && commandKeys(command, project)).toBe(bindingKey({ key: " ", mod: true, shift: true }));
    useShortcutStore.setState((state) => ({ bindings: { ...state.bindings, startDictation: BINDING } }));
    expect(command && commandKeys(command, project)).toBe(bindingKey(BINDING));
  });

  it("only appears in the desktop app", () => {
    mocks.tauri = false;
    expect(dictationCommand()).toBeUndefined();
  });

  it("starts dictation in a shown composer, or opens the assistant first", async () => {
    mocks.request.mockReturnValueOnce(true);
    dictationCommand()?.run(project);
    await vi.waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1));
    expect(mocks.reveal).not.toHaveBeenCalled();
    mocks.request.mockReturnValueOnce(false);
    dictationCommand()?.run(project);
    await vi.waitFor(() => expect(mocks.reveal).toHaveBeenCalledTimes(1));
  });

  it("logs a start that could not load", async () => {
    mocks.request.mockImplementationOnce(() => {
      throw new Error("chunk failed");
    });
    dictationCommand()?.run(project);
    await vi.waitFor(() => expect(mocks.logError).toHaveBeenCalledWith("start dictation", expect.any(Error)));
  });

  it("answers the key the person assigned and nothing else", async () => {
    useShortcutStore.setState((state) => ({ bindings: { ...state.bindings, startDictation: BINDING } }));
    mocks.request.mockReturnValue(true);
    expect(press({ key: "F9" }).defaultPrevented).toBe(false);
    expect(press({ key: "F8", repeat: true }).defaultPrevented).toBe(false);
    const pressed = press({ key: "F8" });
    expect(pressed.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1));
  });

  it("stops when the held keys are let go with Hold to record on, and not otherwise", async () => {
    useShortcutStore.setState((state) => ({ bindings: { ...state.bindings, startDictation: BINDING } }));
    mocks.request.mockReturnValue(true);
    press({ key: "F8" });
    press({ key: "F8" }, "keyup");
    await vi.waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1));
    expect(mocks.release).not.toHaveBeenCalled();
    mocks.hold = true;
    press({ key: "F8" });
    press({ key: "Shift" }, "keyup");
    press({ key: "F8" }, "keyup");
    await vi.waitFor(() => expect(mocks.release).toHaveBeenCalledTimes(1));
    press({ key: "F8" }, "keyup");
    expect(mocks.release).toHaveBeenCalledTimes(1);
  });

  it("stops when a letter is let go on a keyboard layout of another script", async () => {
    useShortcutStore.setState((state) => ({ bindings: { ...state.bindings, startDictation: { key: "k", ctrl: true } } }));
    mocks.request.mockReturnValue(true);
    mocks.hold = true;
    press({ key: "ن", code: "KeyK", ctrlKey: true });
    press({ key: "ن", code: "KeyK", ctrlKey: true }, "keyup");
    await vi.waitFor(() => expect(mocks.release).toHaveBeenCalledTimes(1));
  });

  it("leaves a key alone that something else already handled", () => {
    useShortcutStore.setState((state) => ({ bindings: { ...state.bindings, startDictation: BINDING } }));
    const event = new KeyboardEvent("keydown", { key: "F8", cancelable: true });
    event.preventDefault();
    document.body.dispatchEvent(event);
    expect(mocks.request).not.toHaveBeenCalled();
  });
});
