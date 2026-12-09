// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/acp", async (original) => ({
  ...(await original<typeof import("@/lib/acp")>()),
  onAcpEvent: vi.fn(async () => () => {}),
  onAcpResync: vi.fn(async () => () => {}),
  onAcpSession: vi.fn(async () => () => {}),
  onAcpBufferRequest: vi.fn(async () => () => {}),
}));

import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { onAcpEvent, type AcpPermission } from "@/lib/acp";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import { useAssistantRuntimeStore } from "@/store/assistant-runtime";
import { type ChatMessage, useChatsStore } from "@/store/chats";
import { useHomeViewStore } from "@/store/home-view";
import { useSettingsStore } from "@/store/settings";
import { useZenStore } from "@/store/zen";
import { beginChatRun, endChatRun, tabAssistantScope, updateChatRun } from "@/components/ai/chat-run-registry";
import { useAgentTabs } from "@/components/ai/tabs/agent-tabs";
import { useFilesStore } from "@/store/files";
import { RunStatusLine, SubagentApprovalNotice } from "./agent-status";

const PILL_TODOS = [
  { id: "compile", content: "Compile the document", status: "completed" as const },
  { id: "verify", content: "Verify the PDF", status: "in_progress" as const },
  { id: "publish", content: "Publish the result", status: "pending" as const },
  { id: "discard", content: "Discard old draft", status: "cancelled" as const },
];

const PILL_TURN = {
  chatId: "chat-1",
  turnId: "turn-1",
  headOid: "abcdef123456",
  changedFiles: {
    "src/current.ts": {
      path: "src/current.ts",
      additions: 2,
      deletions: 1,
      beforeContent: "old",
      afterContent: "new",
    },
  },
  committedFiles: [
    {
      path: "src/committed.ts",
      additions: 5,
      deletions: 2,
      beforeContent: "before",
      afterContent: "after",
      commitId: "abcdef123456",
    },
  ],
  commits: [{ id: "abcdef123456", files: ["src/committed.ts"] }],
};

function fileRow(scope: HTMLElement, state: "changed" | "committed") {
  const row = scope.querySelector<HTMLElement>(`[data-file-change-state="${state}"]`);
  if (!row) throw new Error(`no ${state} file row`);
  return {
    path: row.dataset.fileChange,
    added: row.querySelector('[data-diff-stat="added"]')?.textContent,
    removed: row.querySelector('[data-diff-stat="removed"]')?.textContent,
  };
}

describe("RunStatusLine", () => {
  it("renders nothing without a plan, steps, or file changes", () => {
    const { container } = render(<RunStatusLine todos={[]} turn={null} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("keeps the step progress and the file summary on one compact line", () => {
    render(<RunStatusLine todos={PILL_TODOS} turn={PILL_TURN} />);
    const line = screen.getByTestId("agent-status-pill");

    expect(line).toHaveAttribute("data-plan-status", "none");
    expect(line.querySelector('[data-pill-segment="steps"]')).toHaveTextContent(
      enAi.chat.runSummary.stepsDone.replace("{{done}}", "1").replace("{{total}}", "3"),
    );
    const review = line.querySelector('[data-pill-segment="review"]');
    expect(review).toHaveTextContent(enAi.chat.runSummary.filesChanged_other.replace("{{count}}", "2"));
    expect(review?.querySelector('[data-diff-stat="added"]')).toHaveTextContent("+7");
    expect(review?.querySelector('[data-diff-stat="removed"]')).toHaveTextContent("-3");
  });

  it("keeps the plan approval buttons on the line and never floats over the rows", () => {
    const onApprove = vi.fn();
    const onRevise = vi.fn();
    render(<RunStatusLine todos={PILL_TODOS} turn={null} approval={{ status: "awaiting", onApprove, onRevise }} />);
    const line = screen.getByTestId("agent-status-pill");

    expect(line).toHaveAttribute("data-plan-status", "awaiting");
    expect(screen.getByTestId("agent-plan-status")).toHaveTextContent(enAi.chat.plan.statusAwaiting);
    fireEvent.click(within(line).getByRole("button", { name: enAi.chat.plan.approve }));
    fireEvent.click(within(line).getByRole("button", { name: enAi.chat.plan.revise }));
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onRevise).toHaveBeenCalledTimes(1);
    expect(line.className).not.toMatch(/(?:^|\s)(?:absolute|fixed)(?:\s|$)/u);
    expect(line.parentElement?.className ?? "").not.toMatch(/(?:^|\s)(?:absolute|fixed)(?:\s|$)/u);
  });

  it("disables the approval buttons while a turn is busy and drops them once approved", () => {
    const { rerender } = render(
      <RunStatusLine
        todos={PILL_TODOS}
        turn={null}
        approval={{ status: "awaiting", busy: true, onApprove: () => {}, onRevise: () => {} }}
      />,
    );
    expect(screen.getByRole("button", { name: enAi.chat.plan.approve })).toBeDisabled();
    expect(screen.getByRole("button", { name: enAi.chat.plan.revise })).toBeDisabled();

    rerender(
      <RunStatusLine
        todos={PILL_TODOS}
        turn={null}
        approval={{ status: "approved", onApprove: () => {}, onRevise: () => {} }}
      />,
    );
    expect(screen.getByTestId("agent-plan-status")).toHaveTextContent(enAi.chat.plan.statusApproved);
    expect(screen.queryByRole("button", { name: enAi.chat.plan.approve })).toBeNull();
  });

  it("lists the changed files as card rows from the summary", async () => {
    render(<RunStatusLine todos={[]} turn={PILL_TURN} panelMaxHeight={160} />);

    fireEvent.click(screen.getByRole("button", { name: /changed/u }));

    const files = await screen.findByTestId("agent-file-changes");
    expect(files.style.maxHeight).toBe("160px");
    expect(fileRow(files, "changed")).toEqual({ path: "src/current.ts", added: "+2", removed: "-1" });
    expect(fileRow(files, "committed")).toEqual({ path: "src/committed.ts", added: "+5", removed: "-2" });
  });

  it("groups committed files without a commit id together", async () => {
    render(
      <RunStatusLine
        todos={[]}
        turn={{
          chatId: "chat-1",
          turnId: "turn-1",
          headOid: null,
          changedFiles: {},
          committedFiles: [
            { path: "a.tex", additions: 1, deletions: 0, beforeContent: "", afterContent: "x" },
            { path: "b.tex", additions: 2, deletions: 1, beforeContent: "y", afterContent: "z" },
          ],
          commits: [],
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /changed/u }));

    const files = await screen.findByTestId("agent-file-changes");
    const group = files.querySelector('[data-commit-id="committed"]');
    expect(group).toHaveTextContent(enAi.chat.fileChanges.committed.replace("{{commit}}", "committ"));
    expect(group?.querySelectorAll('[data-file-change-state="committed"]')).toHaveLength(2);
    expect(files.querySelector('[data-file-change-state="changed"]')).toBeNull();
  });
});

describe("SubagentApprovalNotice", () => {
  const CHILD = "acp-child-1";
  const request: AcpPermission = {
    id: "request-1",
    sessionId: CHILD,
    turnId: "turn-1",
    title: "Read the linked evidence?",
    toolCallId: "tool-1",
    kind: "read",
    options: [{ optionId: "allow-once", name: "Allow once", kind: "allow_once" }],
    expiresAt: Date.now() + 60_000,
  };
  const delegating: ChatMessage[] = [
    {
      role: "assistant",
      content: "",
      subagents: [
        { id: "agent-1", label: "Evidence", state: "tool", runtime: "built-in" },
        { id: "agent-2", label: "Sources", state: "permission", runtime: "acp", sessionId: CHILD, agentId: "claude" },
      ],
    },
  ];
  let end = () => {};

  function runChat(chatId: string, messages: ChatMessage[]) {
    const run = beginChatRun(new AbortController(), "paper");
    updateChatRun(run, { chatId });
    end = () => endChatRun(run);
    act(() => useChatsStore.setState({ live: { [chatId]: messages } }));
  }

  const notice = () => screen.queryByTestId("subagent-approval");

  beforeEach(() => {
    vi.mocked(onAcpEvent).mockClear();
    useChatsStore.setState({ projectId: "paper", chats: [], activeId: "chat-1", live: {} });
    useAcpSessionsStore.setState({ permissions: {} });
    useAssistantRuntimeStore.setState({ runtime: "built-in" });
    useSettingsStore.setState({ assistantOpen: false, chatFloating: false });
    useHomeViewStore.setState({ page: "library" });
    useZenStore.getState().end();
  });

  afterEach(() => {
    act(() => end());
    end = () => {};
  });

  it("asks for the user while the waiting chat is closed, and Show opens it", async () => {
    runChat("chat-1", delegating);
    render(<SubagentApprovalNotice />);
    await waitFor(() => expect(onAcpEvent).toHaveBeenCalled());
    expect(notice()).toBeNull();

    act(() => useAcpSessionsStore.setState({ permissions: { [CHILD]: [request] } }));
    expect(notice()).toHaveTextContent(enAi.approvalRow.subagentWaiting);

    fireEvent.click(screen.getByRole("button", { name: enAi.approvalRow.show }));
    expect(useSettingsStore.getState().assistantOpen).toBe(true);
    expect(notice()).toBeNull();
  });

  it("stays away while the strip shows the request, and comes back when the chat is hidden", () => {
    useSettingsStore.setState({ assistantOpen: true });
    useAcpSessionsStore.setState({ permissions: { [CHILD]: [request] } });
    runChat("chat-1", delegating);
    render(<SubagentApprovalNotice />);
    expect(notice()).toBeNull();

    act(() => useAssistantRuntimeStore.setState({ runtime: "acp" }));
    expect(notice()).not.toBeNull();
    fireEvent.click(screen.getByTestId("subagent-approval-show"));
    expect(useAssistantRuntimeStore.getState().runtime).toBe("built-in");
    expect(notice()).toBeNull();

    act(() => useChatsStore.setState({ activeId: "chat-2" }));
    expect(notice()).not.toBeNull();
    fireEvent.click(screen.getByTestId("subagent-approval-show"));
    expect(useChatsStore.getState().activeId).toBe("chat-1");
  });

  it("asks while the waiting chat's tab is in the background, and Show brings that tab to the front", () => {
    localStorage.clear();
    useAgentTabs.setState({ layouts: {} });
    useFilesStore.setState({ projectId: "paper" });
    useSettingsStore.setState({ assistantOpen: true });
    const tabs = useAgentTabs.getState();
    const [first] = tabs.tabs("paper");
    const runner = tabs.openTab("paper", { conversation: { kind: "builtin", chatId: "chat-1" } });
    tabs.activateTab("paper", first.id);
    const scope = tabAssistantScope(runner.id);
    useChatsStore.setState({ shownByScope: { [scope]: { projectId: "paper", chats: [], activeId: "chat-1", skippedOnLoad: 0 } } });
    useAcpSessionsStore.setState({ permissions: { [CHILD]: [request] } });
    const run = beginChatRun(new AbortController(), "paper", scope);
    updateChatRun(run, { chatId: "chat-1" });
    end = () => endChatRun(run);
    act(() => useChatsStore.setState({ live: { "chat-1": delegating } }));
    render(<SubagentApprovalNotice />);
    expect(notice()).not.toBeNull();

    fireEvent.click(screen.getByTestId("subagent-approval-show"));

    expect(useAgentTabs.getState().activeTabId("paper")).toBe(runner.id);
    expect(useAgentTabs.getState().tabs("paper")[1]).toMatchObject({ view: "chat", conversation: { chatId: "chat-1" } });
    expect(notice()).toBeNull();
  });

  it("asks while a page covers the open panel, and Show goes back to the project", () => {
    useSettingsStore.setState({ assistantOpen: true });
    useAcpSessionsStore.setState({ permissions: { [CHILD]: [request] } });
    runChat("chat-1", delegating);
    render(<SubagentApprovalNotice />);
    expect(notice()).toBeNull();

    act(() => useHomeViewStore.getState().goTo("notes"));
    expect(notice()).not.toBeNull();
    fireEvent.click(screen.getByTestId("subagent-approval-show"));
    expect(useHomeViewStore.getState().page).toBe("library");
    expect(useSettingsStore.getState().assistantOpen).toBe(true);
    expect(notice()).toBeNull();
  });

  it("counts a floating chat as shown over other pages, but not in zen, which Show leaves", () => {
    useSettingsStore.setState({ chatFloating: true });
    useHomeViewStore.setState({ page: "notes" });
    useAcpSessionsStore.setState({ permissions: { [CHILD]: [request] } });
    runChat("chat-1", delegating);
    render(<SubagentApprovalNotice />);
    expect(notice()).toBeNull();

    act(() => useZenStore.setState({ active: true, projectId: "paper" }));
    expect(notice()).not.toBeNull();
    fireEvent.click(screen.getByTestId("subagent-approval-show"));
    expect(useZenStore.getState().active).toBe(false);
    expect(useHomeViewStore.getState().page).toBe("notes");
    expect(useSettingsStore.getState().assistantOpen).toBe(false);
    expect(notice()).toBeNull();
  });

  it("says nothing and does not listen for agents when no delegated agent runs", () => {
    useAcpSessionsStore.setState({ permissions: { [CHILD]: [request] } });
    runChat("chat-1", [
      { role: "assistant", content: "", subagents: [{ id: "agent-1", label: "Evidence", state: "tool", runtime: "built-in" }] },
    ]);
    render(<SubagentApprovalNotice />);
    expect(notice()).toBeNull();
    expect(onAcpEvent).not.toHaveBeenCalled();
  });
});
