// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const panels = vi.hoisted(() => ({ props: [] as { tabKey: string; target: unknown }[] }));

vi.mock("@/components/editor/diff/changes/ChangesPanel", () => ({
  ChangesPanel: (props: { tabKey: string; target: unknown }) => {
    panels.props.push(props);
    return <div data-testid="changes-panel">{props.tabKey}</div>;
  },
}));
vi.mock("@/components/ai/trees/TreeChanges", () => ({
  TreeChanges: (props: { tree: { id: string }; tabKey: string }) => (
    <div data-testid="tree-changes">{`${props.tree.id} ${props.tabKey}`}</div>
  ),
}));

import { initTestI18n } from "@/components/ai/acp/tests/ui-fixtures";
import { chatTree } from "@/components/ai/trees/tests/fixtures";
import { maximizeDiff } from "@/components/editor/diff/changes/maximize";
import { useChatTreesStore } from "@/store/chat-trees";
import { useDiffStore } from "@/store/diff";
import { useSettingsStore } from "@/store/settings";
import type { AgentConversationRef, AgentTab } from "./agent-tabs";
import { AgentTabDiff, reviewConversationOf } from "./AgentTabDiff";

function tab(conversation: AgentConversationRef | null, projectId: string | null = "paper"): AgentTab {
  return {
    id: "t1",
    projectId,
    runtime: conversation?.kind === "acp" ? "acp" : "builtin",
    agentId: conversation?.kind === "acp" ? conversation.agentId : null,
    conversation,
    title: null,
    view: "diff",
    split: false,
    tree: { mode: "checkout" },
  };
}

beforeAll(async () => {
  await initTestI18n();
});

beforeEach(() => {
  panels.props.length = 0;
  useDiffStore.setState({ maximized: null });
  useSettingsStore.setState({ showTree: true, assistantOpen: true, terminalOpen: true, workspaceHidden: false });
});

afterEach(() => cleanup());

describe("AgentTabDiff", () => {
  it("shows the changes of the chat the tab shows, keyed by that chat", async () => {
    render(<AgentTabDiff tab={tab({ kind: "builtin", chatId: "c1" })} />);

    expect(await screen.findByTestId("changes-panel")).toHaveTextContent("changes:chat:c1");
    expect(panels.props.at(-1)).toEqual({
      tabKey: "changes:chat:c1",
      target: { projectId: "paper", conversation: { kind: "chat", chatId: "c1" } },
    });
  });

  it("follows a CLI session, and has nothing to show before the tab holds a conversation", async () => {
    const { rerender } = render(<AgentTabDiff tab={tab({ kind: "acp", sessionId: "s1", agentId: "codex" })} />);
    expect(await screen.findByTestId("changes-panel")).toHaveTextContent("changes:acp:s1");

    rerender(<AgentTabDiff tab={tab(null, null)} />);
    expect(panels.props.at(-1)).toEqual({ tabKey: "changes:none", target: { projectId: null, conversation: null } });
  });

  it("gives the assistant its panes back when it leaves a maximized Diff", async () => {
    const { unmount } = render(<AgentTabDiff tab={tab({ kind: "builtin", chatId: "c1" })} />);
    await screen.findByTestId("changes-panel");
    maximizeDiff("changes:chat:c1");
    expect(useSettingsStore.getState()).toMatchObject({ workspaceHidden: true, showTree: false });

    unmount();

    expect(useDiffStore.getState().maximized).toBeNull();
    expect(useSettingsStore.getState()).toMatchObject({ workspaceHidden: false, showTree: true, terminalOpen: true });
  });

  it("leaves another conversation's maximized Diff alone", async () => {
    const { unmount } = render(<AgentTabDiff tab={tab({ kind: "builtin", chatId: "c1" })} />);
    await screen.findByTestId("changes-panel");
    maximizeDiff("changes:chat:c2");

    unmount();

    expect(useDiffStore.getState().maximized?.key).toBe("changes:chat:c2");
    useDiffStore.getState().maximized?.restore();
  });

  it("shows a tree chat's own changes instead of its turns, and says when it has no tree yet", async () => {
    const tree = chatTree({ conversationKey: "builtin:c1" });
    useChatTreesStore.setState({ trees: { paper: [tree] } });
    const treeTab = { ...tab({ kind: "builtin", chatId: "c1" }), tree: { mode: "worktree" as const, treeId: tree.id } };
    const { rerender } = render(<AgentTabDiff tab={treeTab} />);
    expect(await screen.findByTestId("tree-changes")).toHaveTextContent(`${tree.id} changes:chat:c1`);
    expect(panels.props).toEqual([]);

    rerender(<AgentTabDiff tab={{ ...treeTab, tree: { mode: "worktree", treeId: null } }} />);
    expect(await screen.findByTestId("chat-tree-none")).toBeInTheDocument();
  });

  it("names a tab's conversation the way the review and the diff do", () => {
    expect(reviewConversationOf(null)).toBeNull();
    expect(reviewConversationOf({ kind: "builtin", chatId: "c1" })).toEqual({ kind: "chat", chatId: "c1" });
    expect(reviewConversationOf({ kind: "acp", sessionId: "s1", agentId: "codex" })).toEqual({ kind: "acp", sessionId: "s1" });
  });
});
