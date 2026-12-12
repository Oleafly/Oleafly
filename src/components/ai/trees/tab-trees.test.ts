// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({
  stopAgentTab: vi.fn(),
  flushOpenFilesToDisk: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  invoke: vi.fn(),
}));
vi.mock("../tabs/agent-tab-frame", async (original) => ({
  ...(await original<typeof import("../tabs/agent-tab-frame")>()),
  stopAgentTab: calls.stopAgentTab,
}));
vi.mock("@/lib/external-file-changes", async (original) => ({
  ...(await original<typeof import("@/lib/external-file-changes")>()),
  flushOpenFilesToDisk: calls.flushOpenFilesToDisk,
}));

import { invoke } from "@tauri-apps/api/core";
import { initTestI18n } from "@/components/ai/acp/tests/ui-fixtures";
import { loadNamespace } from "@/i18n";
import { APP_ERROR_PREFIX } from "@/lib/app-error";
import type { ChatTree } from "@/lib/chat-trees";
import { useCollabEditorGate } from "@/lib/collab-live-bridge";
import { SharedReadOnlyError } from "@/lib/shared-document-writes";
import { useChatTreesStore } from "@/store/chat-trees";
import { useFilesStore } from "@/store/files";
import { readOnlyFolderMessage, useFolderAccessStore } from "@/store/folder-access";
import { type AgentTab, holdAgentTab, useAgentTabs, useAgentTabStatus } from "../tabs/agent-tabs";
import {
  applyChatTree,
  chooseTabTree,
  defaultTabTree,
  discardTabTree,
  newTabTree,
  prepareTabTree,
  resolveTreeConflict,
  settleNewTabTree,
  syncTabTrees,
  type TreeSight,
  treeVerdict,
} from "./tab-trees";
import { agentTab, chatTree } from "./tests/fixtures";

const call = vi.mocked(invoke);
const PROJECT = "paper";

function tabs(): readonly AgentTab[] {
  return useAgentTabs.getState().tabs(PROJECT);
}

function tabOf(id: string): AgentTab {
  const tab = tabs().find((entry) => entry.id === id);
  if (!tab) throw new Error(`no tab ${id}`);
  return tab;
}

function answer(routes: Record<string, (args: Record<string, unknown>) => unknown>) {
  call.mockImplementation(async (command: string, args?: unknown) => {
    const route = routes[command];
    if (!route) throw new Error(`unexpected ${command}`);
    return route((args ?? {}) as Record<string, unknown>);
  });
}

function commands(name: string) {
  return call.mock.calls.filter(([command]) => command === name).map(([, args]) => args);
}

function listed(trees: ChatTree[]) {
  useChatTreesStore.setState({ trees: { [PROJECT]: trees } });
}

beforeAll(async () => {
  await initTestI18n();
  await Promise.all([loadNamespace("errors"), loadNamespace("collab"), loadNamespace("shell")]);
});

beforeEach(() => {
  localStorage.clear();
  call.mockReset();
  calls.stopAgentTab.mockReset();
  calls.flushOpenFilesToDisk.mockReset().mockResolvedValue(undefined);
  useAgentTabs.setState({ layouts: {} });
  useAgentTabStatus.setState({ byTab: {} });
  useChatTreesStore.setState({ trees: {}, worktrees: {}, changes: {}, applied: {}, busy: {}, creating: {}, failures: {} });
  useFilesStore.setState({ projectId: PROJECT });
});

describe("a new tab's workspace", () => {
  it("works in the checkout until another tab's conversation uses it, then gets a worktree or an own copy", () => {
    const first = agentTab();
    expect(defaultTabTree(null, [first], true)).toEqual({ mode: "checkout" });
    expect(defaultTabTree(PROJECT, [first], true)).toEqual({ mode: "checkout" });
    const talking = agentTab({ conversation: { kind: "builtin", chatId: "c1" } });
    expect(defaultTabTree(PROJECT, [talking], true)).toEqual({ mode: "worktree", treeId: null });
    expect(defaultTabTree(PROJECT, [talking], false)).toEqual({ mode: "copy", treeId: null });
    const elsewhere = agentTab({ conversation: { kind: "builtin", chatId: "c2" }, tree: { mode: "copy", treeId: "aaaaaaaaaaaa" } });
    expect(defaultTabTree(PROJECT, [elsewhere], true)).toEqual({ mode: "checkout" });
  });

  it("fixes a new tab's guess once the project's Git state is known, unless the user chose already", async () => {
    const [first] = tabs();
    useAgentTabs.getState().updateTab(PROJECT, first.id, { conversation: { kind: "builtin", chatId: "c1" } });
    expect(newTabTree(PROJECT)).toEqual({ mode: "copy", treeId: null });
    const added = useAgentTabs.getState().openTab(PROJECT, { tree: newTabTree(PROJECT) });
    answer({ git_head_oid: () => "abc123" });
    settleNewTabTree(PROJECT, added.id);
    await vi.waitFor(() => expect(tabOf(added.id).tree).toEqual({ mode: "worktree", treeId: null }));
    expect(newTabTree(PROJECT)).toEqual({ mode: "worktree", treeId: null });
  });

  it("hands the project folder back to a + tab that has not started once the tab using the folder closes", () => {
    const [first] = tabs();
    useAgentTabs.getState().updateTab(PROJECT, first.id, { conversation: { kind: "builtin", chatId: "c1" } });
    const waiting = useAgentTabs.getState().openTab(PROJECT, { tree: newTabTree(PROJECT) });
    const behind = useAgentTabs.getState().openTab(PROJECT, { tree: newTabTree(PROJECT) });
    useAgentTabs.getState().activateTab(PROJECT, waiting.id);
    expect(tabOf(waiting.id).tree).toEqual({ mode: "copy", treeId: null });

    useAgentTabs.getState().closeTab(PROJECT, first.id);

    expect(tabOf(waiting.id).tree).toEqual({ mode: "checkout" });
    expect(tabOf(behind.id).tree).toEqual({ mode: "copy", treeId: null });
  });

  it("keeps the folder with a tab that still uses it, and a tree the user picked", () => {
    const [first] = tabs();
    useAgentTabs.getState().updateTab(PROJECT, first.id, { conversation: { kind: "builtin", chatId: "c1" } });
    const picked = useAgentTabs.getState().openTab(PROJECT, { tree: newTabTree(PROJECT) });
    chooseTabTree(PROJECT, picked.id, "worktree");
    const extra = useAgentTabs.getState().openTab(PROJECT, { tree: newTabTree(PROJECT) });

    useAgentTabs.getState().closeTab(PROJECT, extra.id);
    expect(tabOf(picked.id).tree).toEqual({ mode: "worktree", treeId: null });
    useAgentTabs.getState().closeTab(PROJECT, first.id);

    expect(tabOf(picked.id).tree).toEqual({ mode: "worktree", treeId: null });
  });
});

describe("restoring a tab's tree", () => {
  const sight = (key: string | null): TreeSight => ({ key });

  it("finds the tree of the conversation a tab shows", () => {
    const tab = agentTab({ conversation: { kind: "acp", sessionId: "s1", agentId: "codex" } });
    const tree = chatTree({ conversationKey: "acp:s1", mode: "copy" });
    expect(treeVerdict(tab, [tree], undefined)).toEqual({ kind: "set", tree: { mode: "copy", treeId: tree.id } });
  });

  it("binds the tab's own tree to the conversation its first message created", () => {
    const tree = chatTree();
    const tab = agentTab({ conversation: { kind: "builtin", chatId: "c1" }, tree: { mode: "worktree", treeId: tree.id } });
    expect(treeVerdict(tab, [tree], sight(null))).toEqual({ kind: "bind", tree, key: "builtin:c1" });
  });

  it("goes back to the checkout for an opened conversation without a tree and resets on New chat", () => {
    const tree = chatTree({ conversationKey: "builtin:c1" });
    const opened = agentTab({ conversation: { kind: "builtin", chatId: "c2" }, tree: { mode: "worktree", treeId: tree.id } });
    expect(treeVerdict(opened, [tree], sight("builtin:c1"))).toEqual({ kind: "set", tree: { mode: "checkout" } });
    const emptied = agentTab({ tree: { mode: "worktree", treeId: tree.id } });
    expect(treeVerdict(emptied, [tree], sight("builtin:c1"))).toEqual({ kind: "reset" });
  });

  it("sends a + tab back to the checkout when it opens a conversation that never had a tree, but keeps a restored tab's mode", () => {
    const tab = agentTab({ conversation: { kind: "builtin", chatId: "old" }, tree: { mode: "worktree", treeId: null } });
    expect(treeVerdict(tab, [], sight(null))).toEqual({ kind: "set", tree: { mode: "checkout" } });
    expect(treeVerdict(tab, [], undefined)).toEqual({ kind: "keep" });
  });

  it("keeps a checkout conversation reopened from history in a + tab in the checkout", () => {
    listed([]);
    useChatTreesStore.setState({ worktrees: { [PROJECT]: true } });
    const [first] = tabs();
    useAgentTabs.getState().updateTab(PROJECT, first.id, { conversation: { kind: "builtin", chatId: "c1" } });
    const seen = new Map<string, TreeSight>();
    const plus = useAgentTabs.getState().openTab(PROJECT, { tree: newTabTree(PROJECT) });
    expect(plus.tree).toEqual({ mode: "worktree", treeId: null });
    syncTabTrees(PROJECT, seen);

    useAgentTabs.getState().showConversation(PROJECT, { kind: "builtin", chatId: "old-checkout-chat" });
    syncTabTrees(PROJECT, seen);

    expect(tabOf(plus.id)).toMatchObject({
      conversation: { kind: "builtin", chatId: "old-checkout-chat" },
      tree: { mode: "checkout" },
    });
  });

  it("keeps the mode but drops a tree that is gone, so the next message makes a fresh one", () => {
    const tab = agentTab({ conversation: { kind: "builtin", chatId: "c1" }, tree: { mode: "copy", treeId: "dddddddddddd" } });
    expect(treeVerdict(tab, [], undefined)).toEqual({ kind: "set", tree: { mode: "copy", treeId: null } });
    expect(treeVerdict(agentTab(), [], undefined)).toEqual({ kind: "keep" });
  });

  it("restores every tab of the project from the listed trees on load and binds a provisional one", async () => {
    const [first] = tabs();
    const second = useAgentTabs.getState().openTab(PROJECT);
    useAgentTabs.getState().updateTab(PROJECT, first.id, { conversation: { kind: "builtin", chatId: "c1" } });
    useAgentTabs.getState().updateTab(PROJECT, second.id, {
      conversation: { kind: "builtin", chatId: "c2" },
      tree: { mode: "copy", treeId: "bbbbbbbbbbbb" },
    });
    const restored = chatTree({ id: "aaaaaaaaaaaa", conversationKey: "builtin:c1" });
    const provisional = chatTree({ id: "bbbbbbbbbbbb", conversationKey: `tab:${second.id}`, mode: "copy" });
    listed([restored, provisional]);
    answer({ chat_tree_set_conversation: () => ({ ...provisional, conversationKey: "builtin:c2" }) });

    syncTabTrees(PROJECT, new Map());

    expect(tabOf(first.id).tree).toEqual({ mode: "worktree", treeId: "aaaaaaaaaaaa" });
    await vi.waitFor(() =>
      expect(commands("chat_tree_set_conversation")).toEqual([{ treeId: "bbbbbbbbbbbb", conversationKey: "builtin:c2" }]),
    );
    expect(tabOf(second.id).tree).toEqual({ mode: "copy", treeId: "bbbbbbbbbbbb" });
  });
});

describe("creating a tab's tree before its first message", () => {
  it("lets a checkout tab work in the project without creating anything", async () => {
    const [tab] = tabs();
    expect(await prepareTabTree(PROJECT, tab.id, "Hello")).toBe(PROJECT);
    expect(call).not.toHaveBeenCalled();
  });

  it("creates the tree once under the tab's key, keeps its id in the tab and hands back the work id", async () => {
    const tab = useAgentTabs.getState().openTab(PROJECT, { tree: { mode: "worktree", treeId: null } });
    const tree = chatTree({ conversationKey: `tab:${tab.id}` });
    let finish: (value: ChatTree) => void = () => {};
    call.mockImplementation(() => new Promise((resolve) => (finish = resolve as typeof finish)));
    const first = prepareTabTree(PROJECT, tab.id, "Rewrite the introduction");
    const second = prepareTabTree(PROJECT, tab.id, "Rewrite the introduction");
    expect(useChatTreesStore.getState().creating[tab.id]).toBe("worktree");
    finish(tree);

    expect(await first).toBe(tree.virtualProjectId);
    expect(await second).toBe(tree.virtualProjectId);
    expect(commands("chat_tree_create")).toEqual([
      { projectId: PROJECT, conversationKey: `tab:${tab.id}`, mode: "worktree", title: "Rewrite the introduction" },
    ]);
    expect(tabOf(tab.id).tree).toEqual({ mode: "worktree", treeId: tree.id });
    expect(useChatTreesStore.getState().creating[tab.id]).toBeUndefined();
    expect(await prepareTabTree(PROJECT, tab.id, "Again")).toBe(tree.virtualProjectId);
    expect(commands("chat_tree_create")).toHaveLength(1);
    expect(calls.flushOpenFilesToDisk).not.toHaveBeenCalled();
  });

  it("discards the tree and hands back nothing when the tab closes while its tree is created", async () => {
    listed([]);
    const [first] = tabs();
    useAgentTabs.getState().updateTab(PROJECT, first.id, { conversation: { kind: "builtin", chatId: "c1" } });
    const plus = useAgentTabs.getState().openTab(PROJECT, { tree: { mode: "worktree", treeId: null } });
    let release: (tree: ChatTree) => void = () => {};
    answer({
      chat_tree_create: () => new Promise((resolve) => (release = resolve)),
      chat_tree_discard: () => undefined,
    });

    const flight = prepareTabTree(PROJECT, plus.id, "hello");
    useAgentTabs.getState().closeTab(PROJECT, plus.id);
    release(chatTree({ id: "aaaaaaaaaaaa", conversationKey: `tab:${plus.id}` }));

    expect(await flight).toBeNull();
    expect(commands("chat_tree_discard")).toEqual([{ treeId: "aaaaaaaaaaaa" }]);
    expect(useChatTreesStore.getState().trees[PROJECT]).toEqual([]);
    expect(useChatTreesStore.getState().creating[plus.id]).toBeUndefined();
  });

  it("saves open files before copying, and reports a failure in the backend's words without a tree", async () => {
    const tab = useAgentTabs.getState().openTab(PROJECT, { tree: { mode: "copy", treeId: null } });
    answer({ chat_tree_create: () => Promise.reject(new Error(`${APP_ERROR_PREFIX}{"code":"chat_tree.no_git"}`)) });

    expect(await prepareTabTree(PROJECT, tab.id, null)).toBeNull();
    expect(calls.flushOpenFilesToDisk).toHaveBeenCalledWith(PROJECT, expect.any(String));
    expect(useChatTreesStore.getState().failures[tab.id]).toEqual({
      mode: "copy",
      message: expect.stringContaining("Own copy"),
    });
    expect(tabOf(tab.id).tree).toEqual({ mode: "copy", treeId: null });
  });

  it("starts a fresh CLI conversation in a tree of its own instead of the shown conversation's", async () => {
    const [first] = tabs();
    useAgentTabs.getState().updateTab(PROJECT, first.id, { conversation: { kind: "builtin", chatId: "c0" } });
    const tab = useAgentTabs.getState().openTab(PROJECT, {
      conversation: { kind: "acp", sessionId: "s1", agentId: "codex" },
      tree: { mode: "copy", treeId: "aaaaaaaaaaaa" },
    });
    listed([chatTree({ id: "aaaaaaaaaaaa", conversationKey: "acp:s1", mode: "copy" })]);
    useChatTreesStore.setState({ worktrees: { [PROJECT]: true } });
    const fresh = chatTree({ id: "cccccccccccc", conversationKey: `tab:${tab.id}` });
    answer({ chat_tree_create: () => fresh });

    expect(await prepareTabTree(PROJECT, tab.id, null, true)).toBe(fresh.virtualProjectId);
    expect(commands("chat_tree_create")).toEqual([
      { projectId: PROJECT, conversationKey: `tab:${tab.id}`, mode: "worktree", title: null },
    ]);
    const seen = new Map<string, TreeSight>([[tab.id, { key: "acp:s1" }]]);
    syncTabTrees(PROJECT, seen);
    expect(tabOf(tab.id).tree).toEqual({ mode: "worktree", treeId: fresh.id });
  });

  it("drops an unused provisional tree when the user picks another workspace, and not after the first message", async () => {
    const tree = chatTree({ conversationKey: "tab:pending" });
    const tab = useAgentTabs.getState().openTab(PROJECT, { tree: { mode: "worktree", treeId: tree.id } });
    listed([{ ...tree, conversationKey: `tab:${tab.id}` }]);
    answer({ chat_tree_discard: () => undefined });

    chooseTabTree(PROJECT, tab.id, "checkout");
    expect(tabOf(tab.id).tree).toEqual({ mode: "checkout" });
    await vi.waitFor(() => expect(commands("chat_tree_discard")).toEqual([{ treeId: tree.id }]));

    useAgentTabs.getState().updateTab(PROJECT, tab.id, { conversation: { kind: "builtin", chatId: "c9" } });
    chooseTabTree(PROJECT, tab.id, "copy");
    expect(tabOf(tab.id).tree).toEqual({ mode: "checkout" });
  });
});

describe("a tree that a starting or failed conversation works in", () => {
  function provisional() {
    const tab = useAgentTabs.getState().openTab(PROJECT, { tree: { mode: "worktree", treeId: "aaaaaaaaaaaa" } });
    const tree = chatTree({ id: "aaaaaaaaaaaa", conversationKey: `tab:${tab.id}` });
    listed([tree]);
    answer({ chat_tree_discard: () => undefined, chat_tree_set_conversation: () => tree });
    return { tab, tree };
  }

  it("is not discarded from the Workspace menu while an agent starts in it, and is once the start is over", async () => {
    const { tab, tree } = provisional();
    const release = holdAgentTab(tab.id);

    chooseTabTree(PROJECT, tab.id, "checkout");
    expect(tabOf(tab.id).tree).toEqual({ mode: "worktree", treeId: tree.id });
    expect(commands("chat_tree_discard")).toEqual([]);

    release();
    chooseTabTree(PROJECT, tab.id, "checkout");
    expect(tabOf(tab.id).tree).toEqual({ mode: "checkout" });
    await vi.waitFor(() => expect(commands("chat_tree_discard")).toEqual([{ treeId: tree.id }]));
  });

  it("is not discarded from the Workspace menu while the first turn runs", () => {
    const { tab, tree } = provisional();
    useAgentTabStatus.getState().report(tab.id, { running: true });
    chooseTabTree(PROJECT, tab.id, "copy");
    expect(tabOf(tab.id).tree).toEqual({ mode: "worktree", treeId: tree.id });
  });

  it("is given to the tab's conversation when the tab closes before that worked, and never discarded", async () => {
    const { tab, tree } = provisional();
    useAgentTabs.getState().updateTab(PROJECT, tab.id, { conversation: { kind: "acp", sessionId: "s1", agentId: "codex" } });

    useAgentTabs.getState().closeTab(PROJECT, tab.id);

    await vi.waitFor(() =>
      expect(commands("chat_tree_set_conversation")).toEqual([{ treeId: tree.id, conversationKey: "acp:s1" }]),
    );
    expect(commands("chat_tree_discard")).toEqual([]);
  });

  it("is discarded with an unused tab", async () => {
    const { tab, tree } = provisional();
    useAgentTabs.getState().closeTab(PROJECT, tab.id);
    await vi.waitFor(() => expect(commands("chat_tree_discard")).toEqual([{ treeId: tree.id }]));
    expect(commands("chat_tree_set_conversation")).toEqual([]);
  });
});

describe("applying and discarding a tree", () => {
  it("saves the project's open buffers first, applies, refreshes the project and keeps the outcome", async () => {
    const tree = chatTree();
    const order: string[] = [];
    const prepare = vi.fn(async () => {
      order.push("flush");
      return 1;
    });
    const applyState = vi.fn(async () => true);
    useFilesStore.setState({ prepareExternalMutation: prepare, applyProjectStateChanged: applyState });
    const projectState = { projectId: PROJECT, revision: 2 };
    answer({
      chat_tree_apply: () => {
        order.push("apply");
        return { applied: ["main.tex"], conflicts: [{ path: "refs.bib", reason: "both_changed", detail: null }], commit: null, projectState };
      },
      chat_tree_changes: () => ({ files: [] }),
    });

    const result = await applyChatTree(PROJECT, tree);

    expect(order).toEqual(["flush", "apply"]);
    expect(commands("chat_tree_apply")).toEqual([{ treeId: tree.id, paths: null }]);
    expect(applyState).toHaveBeenCalledWith(projectState);
    expect(result.conflicts).toHaveLength(1);
    expect(useChatTreesStore.getState().applied[tree.id]).toBe(result);
    expect(useChatTreesStore.getState().busy[tree.id]).toBeUndefined();
  });

  it("writes nothing into a project the user can only view or whose folder is read-only, and says why", async () => {
    const tree = chatTree();
    const prepare = vi.fn(async () => 1);
    useFilesStore.setState({ prepareExternalMutation: prepare });
    answer({ chat_tree_changes: () => ({ files: [] }) });

    useCollabEditorGate.setState({ projectId: PROJECT, viewer: true });
    await expect(applyChatTree(PROJECT, tree)).rejects.toThrow(SharedReadOnlyError);
    useCollabEditorGate.setState({ projectId: null, viewer: false });

    useFolderAccessStore.setState({ projectId: PROJECT, status: { read_only: true } as never });
    await expect(applyChatTree(PROJECT, tree)).rejects.toThrow(readOnlyFolderMessage());
    useFolderAccessStore.setState({ projectId: null, status: null });

    expect(prepare).not.toHaveBeenCalled();
    expect(commands("chat_tree_apply")).toEqual([]);
    expect(useChatTreesStore.getState().busy[tree.id]).toBeUndefined();
  });

  it("stops the tab, closes the tree's terminals, removes the tree and keeps the mode for the next message", async () => {
    const tree = chatTree();
    const tab = useAgentTabs.getState().openTab(PROJECT, {
      conversation: { kind: "builtin", chatId: "c1" },
      tree: { mode: "worktree", treeId: tree.id },
    });
    listed([tree]);
    answer({
      term_list: () => [{ id: "term-1" }],
      term_kill: () => undefined,
      chat_tree_discard: () => undefined,
    });

    await discardTabTree(PROJECT, tab, tree);

    expect(calls.stopAgentTab).toHaveBeenCalledWith(tab.id);
    expect(commands("term_kill")).toEqual([{ id: "term-1", projectId: tree.virtualProjectId }]);
    expect(commands("chat_tree_discard")).toEqual([{ treeId: tree.id }]);
    expect(useChatTreesStore.getState().trees[PROJECT]).toEqual([]);
    expect(tabOf(tab.id).tree).toEqual({ mode: "worktree", treeId: null });
    expect(tabOf(tab.id).conversation).toEqual({ kind: "builtin", chatId: "c1" });
  });
});

describe("resolving a file that could not be applied", () => {
  const conflicted = (tree: ChatTree, path: string) =>
    useChatTreesStore.setState({
      trees: { [PROJECT]: [tree] },
      applied: {
        [tree.id]: {
          applied: [],
          conflicts: [
            { path, reason: "both_changed", detail: null },
            { path: "refs.bib", reason: "both_changed", detail: null },
          ],
          commit: null,
          projectState: null,
        },
      },
    });

  function file(over: Record<string, unknown>) {
    return { path: "main.tex", status: "modified", base: "a", tree: "chat", project: "mine", binary: false, tooLarge: false, ...over };
  }

  it("marks a file resolved without touching the project, and drops only its conflict", async () => {
    const tree = chatTree();
    conflicted(tree, "main.tex");
    const write = vi.fn();
    useFilesStore.setState({ writeProjectFile: write });
    answer({ chat_tree_resolve: () => undefined, chat_tree_changes: () => ({ files: [] }) });

    expect(await resolveTreeConflict(PROJECT, tree, "main.tex", false)).toBe(true);

    expect(commands("chat_tree_resolve")).toEqual([{ treeId: tree.id, path: "main.tex" }]);
    expect(write).not.toHaveBeenCalled();
    expect(useChatTreesStore.getState().applied[tree.id]?.conflicts.map((conflict) => conflict.path)).toEqual(["refs.bib"]);
    expect(useChatTreesStore.getState().busy[tree.id]).toBeUndefined();
    await vi.waitFor(() => expect(commands("chat_tree_changes")).toEqual([{ treeId: tree.id }]));
  });

  it("writes the chat's version into the project through the files store, then resolves it", async () => {
    const tree = chatTree();
    conflicted(tree, "main.tex");
    const order: string[] = [];
    const write = vi.fn(async () => {
      order.push("write");
    });
    useFilesStore.setState({ writeProjectFile: write });
    answer({
      chat_tree_file: () => file({}),
      chat_tree_resolve: () => {
        order.push("resolve");
      },
      chat_tree_changes: () => ({ files: [] }),
    });

    expect(await resolveTreeConflict(PROJECT, tree, "main.tex", true)).toBe(true);

    expect(write).toHaveBeenCalledWith(PROJECT, "main.tex", "chat");
    expect(order).toEqual(["write", "resolve"]);
  });

  it("deletes the project's file when the chat deleted it, and leaves a file it cannot read alone", async () => {
    const tree = chatTree();
    conflicted(tree, "main.tex");
    const remove = vi.fn(async () => {});
    const write = vi.fn();
    useFilesStore.setState({ deleteEntry: remove, writeProjectFile: write });
    answer({
      chat_tree_file: () => file({ status: "deleted", tree: null }),
      chat_tree_resolve: () => undefined,
      chat_tree_changes: () => ({ files: [] }),
    });

    expect(await resolveTreeConflict(PROJECT, tree, "main.tex", true)).toBe(true);
    expect(remove).toHaveBeenCalledWith("main.tex");

    call.mockClear();
    answer({ chat_tree_file: () => file({ tree: null, tooLarge: true }), chat_tree_changes: () => ({ files: [] }) });
    expect(await resolveTreeConflict(PROJECT, tree, "refs.bib", true)).toBe(false);
    expect(commands("chat_tree_resolve")).toEqual([]);
    expect(write).not.toHaveBeenCalled();
  });
});
