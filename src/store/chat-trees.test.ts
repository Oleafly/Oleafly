import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import { chatTree } from "@/components/ai/trees/tests/fixtures";
import type { ChatTree } from "@/lib/chat-trees";
import {
  bindChatTree,
  chatTreeById,
  chatTreeForKey,
  createChatTree,
  discardChatTree,
  loadChatTreeChanges,
  loadChatTrees,
  loadWorktreeSupport,
  useChatTreesStore,
} from "./chat-trees";

const call = vi.mocked(invoke);

function commands(name: string) {
  return call.mock.calls.filter(([command]) => command === name);
}

beforeEach(() => {
  call.mockReset();
  useChatTreesStore.setState({ trees: {}, worktrees: {}, changes: {}, applied: {}, busy: {}, creating: {}, failures: {} });
});

describe("the chat workspace store", () => {
  it("lists a project's trees once for every caller that asks at the same time", async () => {
    let answer: (value: ChatTree[]) => void = () => {};
    call.mockImplementation(() => new Promise((resolve) => (answer = resolve as typeof answer)));
    const first = loadChatTrees("paper");
    const second = loadChatTrees("paper");
    answer([chatTree()]);
    await Promise.all([first, second]);

    expect(commands("chat_tree_list")).toHaveLength(1);
    expect(chatTreeById(useChatTreesStore.getState(), "paper", "0123456789ab")?.branch).toBe("oleafly/intro-1a2b3c");
    call.mockResolvedValueOnce([]);
    await loadChatTrees("paper");
    expect(commands("chat_tree_list")).toHaveLength(2);
    expect(useChatTreesStore.getState().trees.paper).toEqual([]);
  });

  it("offers worktrees only for a Git top folder with a commit", async () => {
    call.mockResolvedValueOnce("abc123");
    expect(await loadWorktreeSupport("paper")).toBe(true);
    call.mockResolvedValueOnce(null);
    expect(await loadWorktreeSupport("notes")).toBe(false);
    call.mockRejectedValueOnce(new Error("no repository"));
    expect(await loadWorktreeSupport("loose")).toBe(false);
    expect(useChatTreesStore.getState().worktrees).toEqual({ paper: true, notes: false, loose: false });
  });

  it("keeps created and rebound trees in the project's list and forgets a discarded one with its changes", async () => {
    call.mockResolvedValueOnce(chatTree());
    const tree = await createChatTree("paper", "tab:t1", "worktree", "Fix the intro");
    expect(call).toHaveBeenLastCalledWith("chat_tree_create", {
      projectId: "paper",
      conversationKey: "tab:t1",
      mode: "worktree",
      title: "Fix the intro",
    });
    call.mockResolvedValueOnce(chatTree({ conversationKey: "builtin:c1" }));
    await bindChatTree(tree, "builtin:c1");
    expect(chatTreeForKey(useChatTreesStore.getState(), "paper", "builtin:c1")?.id).toBe(tree.id);
    expect(useChatTreesStore.getState().trees.paper).toHaveLength(1);

    call.mockResolvedValueOnce({ files: [{ path: "main.tex", status: "modified", added: 2, removed: 1 }] });
    await loadChatTreeChanges(tree.id);
    expect(useChatTreesStore.getState().changes[tree.id]?.files).toHaveLength(1);

    call.mockResolvedValueOnce(undefined);
    await discardChatTree(tree);
    expect(call).toHaveBeenLastCalledWith("chat_tree_discard", { treeId: tree.id });
    expect(useChatTreesStore.getState().trees.paper).toEqual([]);
    expect(useChatTreesStore.getState().changes).toEqual({});
  });

  it("still finds a conversation's tree when linking the two failed, so deleting the chat removes it", async () => {
    call.mockResolvedValueOnce(chatTree({ conversationKey: "tab:t1" }));
    const tree = await createChatTree("paper", "tab:t1", "worktree", null);
    const found = () => chatTreeForKey(useChatTreesStore.getState(), "paper", "builtin:c1")?.id;
    expect(found()).toBeUndefined();
    call.mockRejectedValueOnce(new Error("The disk is full."));
    await expect(bindChatTree(tree, "builtin:c1")).rejects.toThrow("The disk is full.");
    expect(found()).toBe(tree.id);
    expect(chatTreeForKey(useChatTreesStore.getState(), "other", "builtin:c1")).toBeNull();
    call.mockResolvedValueOnce(undefined);
    await discardChatTree(tree);
    expect(found()).toBeUndefined();
  });

  it("keeps the same changes object while nothing changed, so readers do not render again", async () => {
    const files = [{ path: "main.tex", status: "modified", added: 1, removed: 0 }];
    call.mockResolvedValue({ files });
    await loadChatTreeChanges("0123456789ab");
    const first = useChatTreesStore.getState().changes["0123456789ab"];
    await loadChatTreeChanges("0123456789ab");
    expect(useChatTreesStore.getState().changes["0123456789ab"]).toBe(first);
  });
});
