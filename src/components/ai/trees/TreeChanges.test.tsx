// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ toastSuccess: vi.fn(), toastError: vi.fn(), stopAgentTab: vi.fn() }));

vi.mock("@/components/editor/cm/languages", () => ({ languageForPath: () => null }));
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  invoke: vi.fn(),
}));
vi.mock("@/lib/toast", () => ({ toast: { success: calls.toastSuccess, error: calls.toastError } }));
vi.mock("../tabs/agent-tab-frame", async (original) => ({
  ...(await original<typeof import("../tabs/agent-tab-frame")>()),
  stopAgentTab: calls.stopAgentTab,
}));

import { invoke } from "@tauri-apps/api/core";
import { initTestI18n } from "@/components/ai/acp/tests/ui-fixtures";
import { installIntersectionObserverStub, type IntersectionObserverStub } from "@/components/ui/test-intersection-observer";
import { loadNamespace } from "@/i18n";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import type { ChatTreeApplyResult, ChatTreeFileChange } from "@/lib/chat-trees";
import { useChatTreesStore } from "@/store/chat-trees";
import { useFilesStore } from "@/store/files";
import { type AgentTab, holdAgentTab, useAgentTabs, useAgentTabStatus } from "../tabs/agent-tabs";
import { chatTree } from "./tests/fixtures";
import { TreeChanges } from "./TreeChanges";

const call = vi.mocked(invoke);
const PROJECT = "paper";
const text = enAi.trees;
const tree = chatTree({ conversationKey: "builtin:c1" });
let observer: IntersectionObserverStub | null = null;
let tab: AgentTab;

const FILES: ChatTreeFileChange[] = [
  { path: "main.tex", status: "modified", added: 1, removed: 1 },
  { path: "refs.bib", status: "modified", added: 2, removed: 0 },
];

function backend(apply: ChatTreeApplyResult) {
  call.mockImplementation(async (command: string, args?: unknown) => {
    const path = (args as { path?: string } | undefined)?.path;
    switch (command) {
      case "chat_tree_changes":
        return { files: FILES };
      case "chat_tree_file":
        return {
          path,
          status: "modified",
          base: "base line\n",
          tree: "chat line\n",
          project: "project line\n",
          binary: false,
          tooLarge: false,
        };
      case "chat_tree_apply":
        return apply;
      case "term_list":
        return [];
      case "chat_tree_discard":
      case "chat_tree_resolve":
        return undefined;
      default:
        throw new Error(`unexpected ${command}`);
    }
  });
}

function commands(name: string) {
  return call.mock.calls.filter(([command]) => command === name).map(([, args]) => args);
}

function show() {
  return render(<TreeChanges tab={tab} tree={tree} tabKey="changes:chat:c1" />);
}

beforeAll(async () => {
  await initTestI18n();
  await loadNamespace("annotations");
});

beforeEach(() => {
  localStorage.clear();
  call.mockReset();
  calls.toastSuccess.mockReset();
  calls.toastError.mockReset();
  calls.stopAgentTab.mockReset();
  useAgentTabs.setState({ layouts: {} });
  useAgentTabStatus.setState({ byTab: {} });
  tab = useAgentTabs.getState().openTab(PROJECT, {
    conversation: { kind: "builtin", chatId: "c1" },
    tree: { mode: "worktree", treeId: tree.id },
  });
  useChatTreesStore.setState({ trees: { [PROJECT]: [tree] }, worktrees: {}, changes: {}, applied: {}, busy: {}, creating: {}, failures: {} });
  useFilesStore.setState({ projectId: PROJECT, prepareExternalMutation: async () => 1 });
});

afterEach(() => {
  cleanup();
  observer?.restore();
  observer = null;
});

describe("TreeChanges", () => {
  it("offers no Discard while an agent starts in the tree, and offers it again once it runs", async () => {
    observer = installIntersectionObserverStub(() => false);
    backend({ applied: [], conflicts: [], commit: null, projectState: null });
    show();
    const discard = await screen.findByTestId("chat-tree-discard");
    expect(discard).toBeEnabled();
    act(() => void holdAgentTab(tab.id));
    expect(discard).toBeDisabled();
    act(() => useAgentTabStatus.getState().report(tab.id, { running: true }));
    expect(discard).toBeEnabled();
  });

  it("lists the tree's changed files under the worktree heading with Apply to project and Discard", async () => {
    observer = installIntersectionObserverStub(() => false);
    backend({ applied: [], conflicts: [], commit: null, projectState: null });
    show();
    expect(await screen.findByRole("region", { name: "main.tex" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "refs.bib" })).toBeInTheDocument();
    expect(screen.getByTestId("diff-toolbar")).toHaveTextContent(text.heading.worktree);
    expect(screen.getByTestId("chat-tree-bar")).toHaveTextContent(tree.branch ?? "");
    expect(screen.getByRole("button", { name: text.applyToProject })).toBeEnabled();
    expect(screen.getByRole("button", { name: text.discard })).toBeEnabled();
  });

  it("shows the base against the chat's version, in the diff look of turn changes", async () => {
    observer = installIntersectionObserverStub(() => true);
    backend({ applied: [], conflicts: [], commit: null, projectState: null });
    show();
    await waitFor(() => expect(document.querySelectorAll(".cm-editor").length).toBeGreaterThan(0));
    expect(commands("chat_tree_file")).toContainEqual({ treeId: tree.id, path: "main.tex" });
    const body = document.querySelector('[data-diff-body="main.tex"]');
    expect(body?.textContent).toContain("chat line");
    expect(body?.textContent).toContain("base line");
  });

  it("applies cleanly and says how many files reached the project", async () => {
    observer = installIntersectionObserverStub(() => false);
    backend({ applied: ["main.tex", "refs.bib"], conflicts: [], commit: "abc", projectState: null });
    show();
    fireEvent.click(await screen.findByRole("button", { name: text.applyToProject }));
    await waitFor(() => expect(screen.getByTestId("chat-tree-outcome")).toHaveTextContent("Applied 2 files to the project."));
    expect(commands("chat_tree_apply")).toEqual([{ treeId: tree.id, paths: null }]);
    expect(calls.toastSuccess).toHaveBeenCalledWith("Applied 2 files to the project.");
  });

  it("marks each conflict with its reason, compares the project's version with the chat's and opens the project file", async () => {
    observer = installIntersectionObserverStub(() => true);
    const openFile = vi.fn(async () => {});
    useFilesStore.setState({ openFile });
    backend({
      applied: ["main.tex"],
      conflicts: [{ path: "refs.bib", reason: "both_changed", detail: null }],
      commit: null,
      projectState: null,
    });
    show();
    fireEvent.click(await screen.findByRole("button", { name: text.applyToProject }));
    await waitFor(() => expect(screen.getByTestId("chat-tree-outcome")).toHaveTextContent("1 file couldn't be applied."));
    expect(useAgentTabs.getState().tabs(PROJECT).find((entry) => entry.id === tab.id)?.view).toBe("diff");
    const refs = within(screen.getByRole("region", { name: "refs.bib" }));
    expect(refs.getByText(text.conflict.tag)).toBeInTheDocument();
    expect(refs.getByText(text.conflict.bothChanged)).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector('[data-diff-body="refs.bib"]')?.textContent).toContain("project line"));
    fireEvent.click(refs.getByRole("button", { name: text.openProjectFile }));
    expect(openFile).toHaveBeenCalledWith("refs.bib");
    expect(within(screen.getByRole("region", { name: "main.tex" })).queryByText(text.conflict.tag)).toBeNull();
  });

  it("resolves a conflict by hand or with the chat's version, and drops its mark", async () => {
    observer = installIntersectionObserverStub(() => false);
    const writeProjectFile = vi.fn(async () => {});
    useFilesStore.setState({ writeProjectFile });
    useChatTreesStore.setState({
      applied: {
        [tree.id]: {
          applied: [],
          conflicts: [
            { path: "main.tex", reason: "both_changed", detail: null },
            { path: "refs.bib", reason: "binary", detail: null },
          ],
          commit: null,
          projectState: null,
        },
      },
    });
    backend({ applied: [], conflicts: [], commit: null, projectState: null });
    show();

    const refs = within(await screen.findByRole("region", { name: "refs.bib" }));
    expect(refs.queryByRole("button", { name: text.conflict.useChat })).toBeNull();
    fireEvent.click(refs.getByRole("button", { name: text.conflict.markResolved }));
    await waitFor(() => expect(commands("chat_tree_resolve")).toEqual([{ treeId: tree.id, path: "refs.bib" }]));
    await waitFor(() => expect(refs.queryByText(text.conflict.tag)).toBeNull());
    expect(writeProjectFile).not.toHaveBeenCalled();

    const main = within(screen.getByRole("region", { name: "main.tex" }));
    fireEvent.click(main.getByRole("button", { name: text.conflict.useChat }));
    await waitFor(() => expect(writeProjectFile).toHaveBeenCalledWith(PROJECT, "main.tex", "chat line\n"));
    await waitFor(() => expect(commands("chat_tree_resolve")).toContainEqual({ treeId: tree.id, path: "main.tex" }));
    await waitFor(() => expect(main.queryByText(text.conflict.tag)).toBeNull());
    expect(calls.toastError).not.toHaveBeenCalled();
  });

  it("says why when a conflict cannot be resolved", async () => {
    observer = installIntersectionObserverStub(() => false);
    useFilesStore.setState({ writeProjectFile: vi.fn(async () => Promise.reject(new Error("The folder is read-only."))) });
    useChatTreesStore.setState({
      applied: {
        [tree.id]: {
          applied: [],
          conflicts: [{ path: "main.tex", reason: "both_changed", detail: null }],
          commit: null,
          projectState: null,
        },
      },
    });
    backend({ applied: [], conflicts: [], commit: null, projectState: null });
    show();

    const main = within(await screen.findByRole("region", { name: "main.tex" }));
    fireEvent.click(main.getByRole("button", { name: text.conflict.useChat }));

    await waitFor(() => expect(calls.toastError).toHaveBeenCalledWith(expect.stringContaining("The folder is read-only.")));
    expect(commands("chat_tree_resolve")).toEqual([]);
    expect(main.getByText(text.conflict.tag)).toBeInTheDocument();
  });

  it("discards only after the confirm, and says what goes", async () => {
    observer = installIntersectionObserverStub(() => false);
    backend({ applied: [], conflicts: [], commit: null, projectState: null });
    show();
    fireEvent.click(await screen.findByRole("button", { name: text.discard }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent(tree.branch ?? "");
    expect(commands("chat_tree_discard")).toEqual([]);
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: text.discard }));
    });
    await waitFor(() => expect(commands("chat_tree_discard")).toEqual([{ treeId: tree.id }]));
    expect(calls.stopAgentTab).toHaveBeenCalledWith(tab.id);
    expect(useAgentTabs.getState().tabs(PROJECT).find((entry) => entry.id === tab.id)?.tree).toEqual({ mode: "worktree", treeId: null });
  });
});
