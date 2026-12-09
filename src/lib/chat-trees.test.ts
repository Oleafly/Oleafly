import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import {
  chatTreeApply,
  chatTreeBaseProjectId,
  chatTreeChanges,
  chatTreeCreate,
  chatTreeDiscard,
  chatTreeFile,
  chatTreeList,
  chatTreeProjectId,
  chatTreeResolve,
  chatTreeSetConversation,
} from "./chat-trees";

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

describe("chat workspace commands", () => {
  it("sends each command with the arguments the backend reads", async () => {
    vi.mocked(invoke).mockResolvedValue({});
    await chatTreeCreate("paper", "builtin:chat-1", "worktree");
    await chatTreeCreate("paper", "tab:2", "copy", "Fix the intro");
    await chatTreeList("paper");
    await chatTreeSetConversation("0123456789ab", "acp:session");
    await chatTreeChanges("0123456789ab");
    await chatTreeFile("0123456789ab", "sections/intro.tex");
    await chatTreeApply("0123456789ab");
    await chatTreeApply("0123456789ab", ["main.tex"]);
    await chatTreeResolve("0123456789ab", "sections/intro.tex");
    await chatTreeDiscard("0123456789ab");
    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["chat_tree_create", { projectId: "paper", conversationKey: "builtin:chat-1", mode: "worktree", title: null }],
      ["chat_tree_create", { projectId: "paper", conversationKey: "tab:2", mode: "copy", title: "Fix the intro" }],
      ["chat_tree_list", { projectId: "paper" }],
      ["chat_tree_set_conversation", { treeId: "0123456789ab", conversationKey: "acp:session" }],
      ["chat_tree_changes", { treeId: "0123456789ab" }],
      ["chat_tree_file", { treeId: "0123456789ab", path: "sections/intro.tex" }],
      ["chat_tree_apply", { treeId: "0123456789ab", paths: null }],
      ["chat_tree_apply", { treeId: "0123456789ab", paths: ["main.tex"] }],
      ["chat_tree_resolve", { treeId: "0123456789ab", path: "sections/intro.tex" }],
      ["chat_tree_discard", { treeId: "0123456789ab" }],
    ]);
  });
});

describe("tree project ids", () => {
  it("joins a project and a tree the way the backend resolves them", () => {
    const id = chatTreeProjectId("paper", "0123456789ab");
    expect(id).toBe("paper~0123456789ab");
    expect(chatTreeBaseProjectId(id)).toBe("paper");
    expect(chatTreeBaseProjectId("paper")).toBe("paper");
  });

  it("treats anything else as a plain project id", () => {
    for (const id of [
      "paper",
      "paper~",
      "~0123456789ab",
      "paper~0123456789AB",
      "paper~0123456789a",
      "paper~0123456789ab~0123456789ab",
      "pa/per~0123456789ab",
    ]) {
      expect(chatTreeBaseProjectId(id)).toBe(id);
    }
  });
});
