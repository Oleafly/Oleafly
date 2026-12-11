// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ toastSuccess: vi.fn(), toastError: vi.fn() }));

vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  invoke: vi.fn(),
}));
vi.mock("@/lib/toast", () => ({ toast: { success: calls.toastSuccess, error: calls.toastError } }));

import { invoke } from "@tauri-apps/api/core";
import { initTestI18n } from "@/components/ai/acp/tests/ui-fixtures";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { useChatTreesStore } from "@/store/chat-trees";
import { useFilesStore } from "@/store/files";
import { useGitStatusStore } from "@/store/git-status";
import { type AgentTab, useAgentTabs, useAgentTabStatus } from "../tabs/agent-tabs";
import { chatTree } from "./tests/fixtures";
import { useTabWork } from "./use-tab-work";

const call = vi.mocked(invoke);
const PROJECT = "paper";
const text = enAi.trees;

function stored(id: string): AgentTab {
  const tab = useAgentTabs.getState().tabs(PROJECT).find((entry) => entry.id === id);
  if (!tab) throw new Error(`no tab ${id}`);
  return tab;
}

function work(id: string) {
  return renderHook(() => useTabWork(useAgentTabs((state) => state.tabs(PROJECT).find((entry) => entry.id === id) ?? stored(id))));
}

beforeAll(async () => {
  await initTestI18n();
});

beforeEach(() => {
  localStorage.clear();
  call.mockReset();
  calls.toastSuccess.mockReset();
  calls.toastError.mockReset();
  useAgentTabs.setState({ layouts: {} });
  useAgentTabStatus.setState({ byTab: {} });
  useChatTreesStore.setState({ trees: {}, worktrees: {}, changes: {}, applied: {}, busy: {}, creating: {}, failures: {} });
  useFilesStore.setState({ projectId: PROJECT });
  useGitStatusStore.setState({ projectId: null, count: 0 });
});

describe("the Workspace menu of a tab", () => {
  it("shows the tab's mode and lets the user change it until the first message", () => {
    useChatTreesStore.setState({ worktrees: { [PROJECT]: true } });
    const tab = useAgentTabs.getState().openTab(PROJECT, { tree: { mode: "worktree", treeId: null } });
    const { result } = work(tab.id);
    expect(result.current?.menu).toMatchObject({ mode: "worktree", git: true, disabled: false, detail: null });
    expect(result.current?.projectId).toBeNull();

    act(() => result.current?.menu?.onChange("checkout"));
    expect(stored(tab.id).tree).toEqual({ mode: "checkout" });
    expect(result.current?.menu).toMatchObject({ mode: "checkout" });
  });

  it("locks once the conversation started and names the worktree's branch", () => {
    const tree = chatTree({ conversationKey: "builtin:c1" });
    useChatTreesStore.setState({ trees: { [PROJECT]: [tree] }, worktrees: { [PROJECT]: true } });
    const tab = useAgentTabs.getState().openTab(PROJECT, {
      conversation: { kind: "builtin", chatId: "c1" },
      tree: { mode: "worktree", treeId: tree.id },
    });
    call.mockResolvedValue({ files: [] });
    const { result } = work(tab.id);
    expect(result.current?.menu).toMatchObject({ mode: "worktree", disabled: true, detail: tree.branch });
    expect(result.current?.projectId).toBe(tree.virtualProjectId);
    act(() => result.current?.menu?.onChange("checkout"));
    expect(stored(tab.id).tree).toEqual({ mode: "worktree", treeId: tree.id });
  });

  it("locks while the tab's first message is on its way, and opens again when it did not start", () => {
    useChatTreesStore.setState({ worktrees: { [PROJECT]: true } });
    const tab = useAgentTabs.getState().openTab(PROJECT, { tree: { mode: "worktree", treeId: null } });
    const { result } = work(tab.id);
    let release = () => {};
    act(() => {
      release = result.current?.hold() ?? release;
    });
    expect(result.current?.menu?.disabled).toBe(true);
    act(() => result.current?.menu?.onChange("checkout"));
    expect(stored(tab.id).tree).toEqual({ mode: "worktree", treeId: null });
    act(() => release());
    expect(result.current?.menu?.disabled).toBe(false);
  });

  it("tells the menu when the project has uncommitted edits a new worktree takes along", () => {
    useChatTreesStore.setState({ worktrees: { [PROJECT]: true } });
    const tab = useAgentTabs.getState().openTab(PROJECT, { tree: { mode: "worktree", treeId: null } });
    const { result } = work(tab.id);
    expect(result.current?.menu?.uncommitted).toBe(false);

    act(() => useGitStatusStore.setState({ projectId: "other", count: 2 }));
    expect(result.current?.menu?.uncommitted).toBe(false);
    act(() => useGitStatusStore.setState({ projectId: PROJECT, count: 2 }));
    expect(result.current?.menu?.uncommitted).toBe(true);
  });

  it("offers the project folder and an own copy without Git", () => {
    const tab = useAgentTabs.getState().openTab(PROJECT, { tree: { mode: "copy", treeId: null } });
    const { result } = work(tab.id);
    expect(result.current?.menu).toMatchObject({ mode: "copy", git: false });
  });
});

describe("the line above the message box", () => {
  it("shows creation progress, then a failure with a one-click switch to the other mode", () => {
    useChatTreesStore.setState({ worktrees: { [PROJECT]: true } });
    const tab = useAgentTabs.getState().openTab(PROJECT, { tree: { mode: "worktree", treeId: null } });
    useChatTreesStore.setState({ creating: { [tab.id]: "worktree" } });
    const { result } = work(tab.id);
    expect(result.current?.notice).toMatchObject({ title: text.creating.worktree, busy: true, tone: "neutral" });
    expect(result.current?.menu?.disabled).toBe(true);

    act(() =>
      useChatTreesStore.setState({
        creating: {},
        failures: { [tab.id]: { mode: "worktree", message: "No Git here. Choose Own copy instead." } },
      }),
    );
    expect(result.current?.notice).toMatchObject({
      tone: "error",
      title: text.failed.worktree,
      description: "No Git here. Choose Own copy instead.",
    });
    const action = result.current?.notice?.actions?.[0];
    expect(action?.label).toBe(text.switchTo.copy);
    act(() => action?.onSelect());
    expect(stored(tab.id).tree).toEqual({ mode: "copy", treeId: null });
    expect(result.current?.notice).toBeNull();
  });

  it("counts the tree's unapplied files with Apply and Diff, and applies with a toast", async () => {
    const tree = chatTree({ conversationKey: "builtin:c1" });
    const files = [
      { path: "main.tex", status: "modified", added: 3, removed: 1 },
      { path: "refs.bib", status: "added", added: 10, removed: null },
    ];
    useChatTreesStore.setState({ trees: { [PROJECT]: [tree] } });
    const tab = useAgentTabs.getState().openTab(PROJECT, {
      conversation: { kind: "builtin", chatId: "c1" },
      tree: { mode: "worktree", treeId: tree.id },
    });
    call.mockImplementation(async (command: string) => {
      if (command === "chat_tree_changes") return { files };
      if (command === "chat_tree_apply") return { applied: ["main.tex", "refs.bib"], conflicts: [], commit: null, projectState: null };
      throw new Error(command);
    });
    useFilesStore.setState({ prepareExternalMutation: async () => 1 });
    const { result } = work(tab.id);
    await vi.waitFor(() => expect(result.current?.notice).not.toBeNull());
    expect(result.current?.notice).toMatchObject({ title: "2 files changed in this worktree", stat: { added: 13, removed: 1 } });
    expect(result.current?.notice?.actions?.map((entry) => entry.label)).toEqual([text.apply, text.diff]);

    act(() => result.current?.notice?.actions?.[1].onSelect());
    expect(stored(tab.id).view).toBe("diff");

    await act(async () => result.current?.notice?.actions?.[0].onSelect());
    await vi.waitFor(() => expect(calls.toastSuccess).toHaveBeenCalledWith("Applied 2 files to the project."));
  });

  it("asks for the changes once per tree and again when a run ends, not on every render", async () => {
    const tree = chatTree({ conversationKey: "builtin:c1" });
    useChatTreesStore.setState({ trees: { [PROJECT]: [tree] } });
    const tab = useAgentTabs.getState().openTab(PROJECT, {
      conversation: { kind: "builtin", chatId: "c1" },
      tree: { mode: "worktree", treeId: tree.id },
    });
    call.mockResolvedValue({ files: [] });
    const { rerender } = work(tab.id);
    rerender();
    rerender();
    await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(useChatTreesStore.getState().changes[tree.id]).toBeDefined());
    act(() => useAgentTabStatus.getState().report(tab.id, { running: true }));
    expect(call).toHaveBeenCalledTimes(1);
    act(() => useAgentTabStatus.getState().report(tab.id, { running: false }));
    await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(2));
  });
});
