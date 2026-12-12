// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { useAgentTabs } from "@/components/ai/tabs/agent-tabs";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import type { ChatTurnChanges } from "@/store/chats";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { matchesShortcut, shortcutLabel, useShortcutStore } from "@/store/shortcuts";
import { sessionFor, useChangesSession } from "./changes/changes-session";
import { openTurnChanges, showDiffPanel, toggleDiffPanel } from "./turn-diff";

const PROJECT = "paper";
const TURN: ChatTurnChanges & { snapshotId: string } = {
  snapshotId: "snap-1",
  files: [],
  moreFiles: 0,
  skipped: [],
  overlapped: false,
  unavailable: null,
};

function tabs() {
  return useAgentTabs.getState();
}

beforeEach(() => {
  localStorage.clear();
  useAgentTabs.setState({ layouts: {} });
  useChangesSession.setState({ sessions: {} });
  useAcpSessionsStore.setState({ sessions: {} });
  useFilesStore.setState({ projectId: PROJECT });
  useSettingsStore.setState({ assistantOpen: false, chatFloating: false });
});

describe("openTurnChanges", () => {
  it("switches the tab that shows the chat to its Diff, asks for the turn and file, and shows the assistant", () => {
    const [first] = tabs().tabs(PROJECT);
    const shows = tabs().openTab(PROJECT, { conversation: { kind: "builtin", chatId: "c1" } });
    tabs().activateTab(PROJECT, first.id);
    const conversation = { kind: "chat", chatId: "c1" } as const;

    openTurnChanges({ projectId: PROJECT, conversation, turn: TURN, path: "sections/intro.tex" });

    expect(tabs().tabs(PROJECT)).toHaveLength(2);
    expect(tabs().activeTabId(PROJECT)).toBe(shows.id);
    expect(tabs().tabs(PROJECT)[1]).toMatchObject({ id: shows.id, view: "diff" });
    expect(sessionFor(useChangesSession.getState(), "changes:chat:c1").request).toMatchObject({
      snapshotId: "snap-1",
      path: "sections/intro.tex",
    });
    expect(useSettingsStore.getState().assistantOpen).toBe(true);
  });

  it("opens a chat no tab shows in a new tab, once", () => {
    const conversation = { kind: "chat", chatId: "c2" } as const;

    openTurnChanges({ projectId: PROJECT, conversation, turn: TURN });
    openTurnChanges({ projectId: PROJECT, conversation, turn: TURN });

    const [, opened] = tabs().tabs(PROJECT);
    expect(tabs().tabs(PROJECT)).toHaveLength(2);
    expect(opened).toMatchObject({ conversation: { kind: "builtin", chatId: "c2" }, view: "diff" });
    expect(sessionFor(useChangesSession.getState(), "changes:chat:c2").request).toMatchObject({ path: null });
  });

  it("finds a CLI session's tab by its session, and opens one only when the agent is known", () => {
    openTurnChanges({ projectId: PROJECT, conversation: { kind: "acp", sessionId: "s1" }, turn: TURN });
    expect(tabs().tabs(PROJECT)).toHaveLength(1);
    expect(useSettingsStore.getState().assistantOpen).toBe(false);

    useAcpSessionsStore.setState({ sessions: { s1: { id: "s1", agentId: "codex" } } } as never);
    openTurnChanges({ projectId: PROJECT, conversation: { kind: "acp", sessionId: "s1" }, turn: TURN });
    const shows = tabs().tabs(PROJECT)[1];
    expect(shows).toMatchObject({ runtime: "acp", agentId: "codex", view: "diff" });

    useAcpSessionsStore.setState({ sessions: {} });
    tabs().activateTab(PROJECT, tabs().tabs(PROJECT)[0].id);
    openTurnChanges({ projectId: PROJECT, conversation: { kind: "acp", sessionId: "s1" }, turn: TURN, path: "main.tex" });
    expect(tabs().activeTabId(PROJECT)).toBe(shows.id);
    expect(sessionFor(useChangesSession.getState(), "changes:acp:s1").request).toMatchObject({ path: "main.tex" });
  });

  it("switches the real project's tab to its Diff when the card comes from a chat's own workspace", () => {
    const [first] = tabs().tabs(PROJECT);
    tabs().updateTab(PROJECT, first.id, {
      conversation: { kind: "builtin", chatId: "c1" },
      tree: { mode: "worktree", treeId: "aaaaaaaaaaaa" },
    });

    openTurnChanges({ projectId: `${PROJECT}~aaaaaaaaaaaa`, conversation: { kind: "chat", chatId: "c1" }, turn: TURN });

    expect(tabs().tabs(PROJECT)).toEqual([expect.objectContaining({ id: first.id, view: "diff" })]);
    expect(localStorage.getItem(`oleafly.assistant.layout.${PROJECT}~aaaaaaaaaaaa`)).toBeNull();
  });

  it("does nothing for a card that belongs to no conversation", () => {
    openTurnChanges({ projectId: PROJECT, conversation: null, turn: TURN, path: "main.tex" });

    expect(tabs().tabs(PROJECT)[0].view).toBe("chat");
    expect(useChangesSession.getState().sessions).toEqual({});
    expect(useSettingsStore.getState().assistantOpen).toBe(false);
  });
});

describe("showing and hiding a tab's Diff", () => {
  it("shows the active tab's Diff, then goes back to its chat while the assistant is open", () => {
    const [tab] = tabs().tabs(PROJECT);

    toggleDiffPanel();
    expect(tabs().tabs(PROJECT)[0]).toMatchObject({ id: tab.id, view: "diff" });
    expect(useSettingsStore.getState().assistantOpen).toBe(true);

    toggleDiffPanel();
    expect(tabs().tabs(PROJECT)[0].view).toBe("chat");
  });

  it("brings a hidden assistant back on its Diff instead of leaving it", () => {
    toggleDiffPanel();
    useSettingsStore.setState({ assistantOpen: false });

    toggleDiffPanel();

    expect(tabs().tabs(PROJECT)[0].view).toBe("diff");
    expect(useSettingsStore.getState().assistantOpen).toBe(true);
  });

  it("does nothing without a project", () => {
    useFilesStore.setState({ projectId: null });

    showDiffPanel();
    toggleDiffPanel();

    expect(tabs().tabs(null)[0].view).toBe("chat");
    expect(useSettingsStore.getState().assistantOpen).toBe(false);
  });

  it("ships its shortcut without a key, which never fires and reads as not set", () => {
    const binding = useShortcutStore.getState().bindings.toggleDiffPanel;
    expect(binding.key).toBe("");
    const press = { key: "d", code: "KeyD", metaKey: true, ctrlKey: false, shiftKey: false, altKey: false } as KeyboardEvent;
    expect(matchesShortcut(press, binding)).toBe(false);
    expect(shortcutLabel(binding)).toBe("Not set");
  });
});
