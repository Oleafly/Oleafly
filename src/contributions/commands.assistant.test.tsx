import { defaultFilter } from "cmdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commandKeys, commandKeywords, commandLabel, commandsFor, registry, type AppContext } from "@oleafly/registry";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };
import { History } from "lucide-react";
import { useAgentTabChrome } from "@/components/ai/tabs/agent-tab-frame";
import { useAgentTabs } from "@/components/ai/tabs/agent-tabs";
import { bindingKey, useShortcutStore } from "@/store/shortcuts";

const mocks = vi.hoisted(() => ({ setHotkeysOpen: vi.fn(), revealAssistant: vi.fn() }));

vi.mock("@/features/assistant-handoff", () => ({ revealAssistant: mocks.revealAssistant }));
vi.mock("@/components/ai/trees/tab-trees", () => ({ newTabTree: () => ({ mode: "checkout" }), settleNewTabTree: vi.fn() }));
vi.mock("@/store/files", () => ({
  useFilesStore: { getState: () => ({ projectId: "thesis-1", engine: null, engineLoaded: false, activePath: null }) },
}));
vi.mock("@/store/settings", () => ({ useSettingsStore: { getState: () => ({ setHotkeysOpen: mocks.setHotkeysOpen }) } }));
vi.mock("@/components/editor/cm/controller", () => ({ getEditorView: vi.fn(), wrapSelection: vi.fn(), insertAtCursor: vi.fn() }));
vi.mock("@/lib/tauri", () => ({ clearBuildCache: vi.fn() }));

import { registerPaletteCommands } from "./commands";

const project: AppContext = { projectId: "thesis-1", projectKind: null, theme: "light" };
const library: AppContext = { projectId: null, projectKind: null, theme: "light" };

function find(id: string, ctx: AppContext = project) {
  return commandsFor("palette", ctx).find((command) => command.id === id);
}

beforeEach(() => {
  registry.commands.length = 0;
  vi.clearAllMocks();
  registerPaletteCommands();
});

afterEach(() => {
  registry.commands.length = 0;
});

describe("assistant and shortcut commands", () => {
  it("starts a chat and opens chat history in the assistant of an open project", async () => {
    const chat = find("palette.assistant-new-chat");
    const history = find("palette.assistant-history");
    expect(chat && commandLabel(chat, project)).toBe(enAi.header.newChat);
    expect(history && commandLabel(history, project)).toBe(enAi.header.chatHistory);
    expect(find("palette.assistant-history", library)).toBeUndefined();

    const tabs = useAgentTabs.getState();
    const [blank] = tabs.tabs("thesis-1");
    tabs.updateTab("thesis-1", blank.id, { conversation: { kind: "builtin", chatId: "chat-1" } });
    chat?.run(project);
    await vi.dynamicImportSettled();
    expect(useAgentTabs.getState().tabs("thesis-1")).toHaveLength(2);
    const opened = useAgentTabs.getState().activeTabId("thesis-1");
    expect(opened).not.toBe(blank.id);
    expect(mocks.revealAssistant).toHaveBeenCalled();

    chat?.run(project);
    await vi.waitFor(() => expect(mocks.revealAssistant).toHaveBeenCalledTimes(2));
    expect(useAgentTabs.getState().tabs("thesis-1")).toHaveLength(2);

    const openHistory = vi.fn();
    const header = { title: null, untitledLabel: "", menu: [], actions: [{ id: "history", label: "", icon: History, onSelect: openHistory }] };
    useAgentTabChrome.setState({ byTab: { [opened]: { header, logo: null, working: false, owner: {} } as never } });
    history?.run(project);
    await vi.waitFor(() => expect(openHistory).toHaveBeenCalledOnce());
  });

  it("opens the shortcut reference when the reader searches for keyboard shortcuts", () => {
    const command = find("palette.shortcut-reference", library);
    expect(command && commandLabel(command, library)).toBe(enSettings.shortcuts.actions.shortcutReference.label);
    const text = command ? `${commandLabel(command, library)} ${commandKeywords(command, library)}` : "";
    expect(defaultFilter(text, "keyboard shortcuts")).toBeGreaterThan(0);
    expect(command && commandKeys(command, library)).toBe(bindingKey(useShortcutStore.getState().bindings.shortcutReference));

    command?.run(library);
    expect(mocks.setHotkeysOpen).toHaveBeenCalledWith(true);
  });
});
