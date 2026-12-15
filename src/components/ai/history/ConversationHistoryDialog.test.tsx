// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/tauri", async (original) => ({
  ...(await original<typeof import("@/lib/tauri")>()),
  chatsSearch: vi.fn(),
}));
vi.mock("@/lib/chat-trees", async (original) => ({
  ...(await original<typeof import("@/lib/chat-trees")>()),
  chatTreeDiscard: vi.fn(),
  chatTreeList: vi.fn(),
}));
vi.mock("@/lib/terminal-ipc", async (original) => ({
  ...(await original<typeof import("@/lib/terminal-ipc")>()),
  termList: vi.fn(),
}));
vi.mock("@/lib/acp", async (original) => ({
  ...(await original<typeof import("@/lib/acp")>()),
  acpCatalog: vi.fn(),
  acpSessionPage: vi.fn(),
  acpSessionRename: vi.fn(),
  acpSessionDelete: vi.fn(),
  acpAgentSessions: vi.fn(),
  acpSessionImport: vi.fn(),
  acpSessions: vi.fn(),
}));

import { agent, event, session } from "@/components/ai/acp/tests/ui-fixtures";
import { chatTree } from "@/components/ai/trees/tests/fixtures";
import { chatTreeDiscard, chatTreeList } from "@/lib/chat-trees";
import { termList } from "@/lib/terminal-ipc";
import { useChatTreesStore } from "@/store/chat-trees";
import { beginChatRun, endChatRun, updateChatRun } from "@/components/ai/chat-run-registry";
import { type AgentConversationRef, selectActiveAgentTab, useAgentTabs } from "@/components/ai/tabs/agent-tabs";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import {
  acpAgentSessions, acpCatalog, acpSessionDelete, acpSessionImport, acpSessionPage, acpSessionRename, acpSessions,
  type AcpSession,
} from "@/lib/acp";
import { createAppQueryClient } from "@/lib/query";
import { chatsSearch } from "@/lib/tauri";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import { type StoredChat, useChatsStore } from "@/store/chats";
import { ConversationHistoryDialog, type ConversationHistoryDialogProps } from "./ConversationHistoryDialog";

const NOW = new Date(2026, 11, 7, 15, 30);
const at = (month: number, day: number, hour = 12) => new Date(2026, month, day, hour).getTime();
const TODAY = at(11, 7, 15);
const YESTERDAY = at(11, 6, 10);
const THIS_WEEK = at(11, 3);
const LAST_MONTH = at(10, 1);
const history = enAi.history;
const codex = agent("codex", { definition: { ...agent().definition, id: "codex", name: "Codex CLI" } });
const TWO_MESSAGES: StoredChat["messages"] = [
  { role: "user", content: "Fix the bibliography" },
  { role: "assistant", content: "Done" },
];

let projects = 0;
function project(): string {
  projects += 1;
  return `thesis-${projects}`;
}

function seedChats(projectId: string, chats: readonly Partial<StoredChat>[]) {
  const stored = chats.map((chat, index) => ({
    id: `c${index}`,
    projectId,
    title: `Chat ${index}`,
    createdAt: 0,
    updatedAt: TODAY,
    messages: [],
    headOid: null,
    ...chat,
  }));
  localStorage.setItem(`oleafly.chats.${projectId}`, JSON.stringify(stored));
}

function cli(id: string, projectId: string, over: Partial<AcpSession> = {}): AcpSession {
  return session(id, { projectId, agentId: "codex", title: `Session ${id}`, updatedAt: TODAY, ...over });
}

function listSessions(sessions: readonly AcpSession[], hasMore = false) {
  vi.mocked(acpSessionPage).mockResolvedValue({ sessions: [...sessions], hasMore });
}

function Harness(props: Readonly<Partial<ConversationHistoryDialogProps> & { projectId: string | null }>) {
  const [open, setOpen] = useState(true);
  return <ConversationHistoryDialog open={open} onOpenChange={setOpen} current={null} {...props} />;
}

function show(props: Readonly<Partial<ConversationHistoryDialogProps> & { projectId: string | null }>) {
  return render(
    <QueryClientProvider client={createAppQueryClient()}>
      <Harness {...props} />
    </QueryClientProvider>,
  );
}

const rows = () => screen.queryAllByTestId("history-row");

function openName(row: HTMLElement): string {
  const id = row.querySelector("[data-history-open]")?.getAttribute("aria-labelledby");
  return (id && document.getElementById(id)?.textContent) || "";
}

const openButton = (title: string) => screen.getByRole("button", { name: title });
const search = () => screen.getByRole("searchbox", { name: history.searchLabel });
const deleteLabel = (title: string) => history.deleteAriaLabel.replace("{{title}}", title);
const settled = () => waitFor(() => expect(search()).toHaveFocus());

function rowOf(title: string): HTMLElement {
  const row = openButton(title).closest<HTMLElement>("[data-testid='history-row']");
  if (!row) throw new Error(`No row for ${title}`);
  return row;
}

function activeTab(projectId: string) {
  return selectActiveAgentTab(projectId)(useAgentTabs.getState());
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  vi.resetAllMocks();
  localStorage.clear();
  vi.mocked(acpCatalog).mockResolvedValue([codex]);
  vi.mocked(chatsSearch).mockResolvedValue([]);
  vi.mocked(acpSessions).mockResolvedValue([]);
  listSessions([]);
  useAcpSessionsStore.setState({ sessions: {}, events: {}, activeByProject: {}, catalog: [] });
  useChatTreesStore.setState({ trees: {} });
  vi.mocked(chatTreeList).mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("one list for every conversation of the project", () => {
  it("merges built-in chats and CLI sessions newest first under day groups, leaving note and delegated ones out", async () => {
    const projectId = project();
    seedChats(projectId, [
      { id: "today", title: "Bibliography fixes", updatedAt: TODAY, messages: TWO_MESSAGES },
      { id: "old", title: "Figure drawing", updatedAt: LAST_MONTH },
      { id: "noted", title: "A note's own chat", updatedAt: TODAY, scope: `${projectId}#note:n1` },
    ]);
    listSessions([
      cli("methods", projectId, { title: "Methods review", updatedAt: YESTERDAY }),
      cli("week", projectId, { title: "Results tables", updatedAt: THIS_WEEK }),
      cli("child", projectId, { title: "Delegated task", parentSessionId: "week", updatedAt: THIS_WEEK }),
    ]);
    show({ projectId });

    await waitFor(() => expect(rows()).toHaveLength(4));
    expect(rows().map(openName)).toEqual(["Bibliography fixes", "Methods review", "Results tables", "Figure drawing"]);
    expect(screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual([
      history.groups.today,
      history.groups.yesterday,
      history.groups.week,
      history.groups.older,
    ]);
    expect(acpSessionPage).toHaveBeenCalledWith(projectId, expect.objectContaining({ surface: projectId, limit: 50 }));
    expect(screen.queryByText("A note's own chat")).toBeNull();
    expect(screen.queryByText("Delegated task")).toBeNull();
    expect(rows().map((row) => row.dataset.kind)).toEqual(["builtin", "acp", "acp", "builtin"]);
  });

  it("says what is known about each conversation on its second line, with its time on the right and its agent's logo", async () => {
    const projectId = project();
    seedChats(projectId, [
      { id: "chat", title: "Bibliography fixes", updatedAt: NOW.getTime() - 5 * 60_000, messages: TWO_MESSAGES },
      {
        id: "sent",
        title: "Related work",
        updatedAt: NOW.getTime() - 6 * 60_000,
        messages: TWO_MESSAGES,
        model: { providerId: "zai", modelId: "glm-5.3", name: "GLM-5.3" },
      },
    ]);
    listSessions([
      cli("codex", projectId, {
        title: "Methods review",
        updatedAt: YESTERDAY,
        controls: { modelId: "gpt", modelConfigId: null, models: [{ modelId: "gpt", name: "GPT-5.1 Codex" }] },
      }),
    ]);
    show({ projectId });

    await waitFor(() => expect(openButton("Methods review")).toHaveAccessibleDescription(/Codex CLI · GPT-5\.1 Codex/));
    expect(openButton("Bibliography fixes")).toHaveAccessibleDescription(
      `Oleafly · 2 messages ${history.relative.minutes.replace("{{count}}", "5")}`,
    );
    expect(openButton("Related work")).toHaveAccessibleDescription(
      `Oleafly · GLM-5.3 · 2 messages ${history.relative.minutes.replace("{{count}}", "6")}`,
    );
    expect(within(rowOf("Bibliography fixes")).getByText(history.relative.minutes.replace("{{count}}", "5")).tagName).toBe("TIME");
    expect(rowOf("Methods review").querySelector("svg.lucide-message-circle-more")).toBeNull();
    await waitFor(() => expect(rowOf("Methods review").querySelector("button > span[aria-hidden] svg")).not.toBeNull());
    expect(rowOf("Related work").querySelector("svg.lucide-message-circle-more")).toBeNull();
    expect(rowOf("Related work").querySelector("button > span[aria-hidden].size-4")).not.toBeNull();
    expect(rowOf("Bibliography fixes").querySelector("svg.lucide-message-circle-more")).not.toBeNull();
  });

  it("marks the conversation open in the current tab", async () => {
    const projectId = project();
    seedChats(projectId, [{ id: "shown", title: "Shown here" }, { id: "other", title: "Other chat", updatedAt: YESTERDAY }]);
    show({ projectId, current: { kind: "builtin", chatId: "shown" } });

    await waitFor(() => expect(openButton("Shown here")).toHaveAttribute("aria-current", "true"));
    expect(openButton("Other chat")).not.toHaveAttribute("aria-current");
    expect(rowOf("Shown here")).toHaveClass("bg-accent");
  });

  it("says when the project has no conversations, and when a search finds none", async () => {
    show({ projectId: project() });
    expect(await screen.findByText(history.emptyProject)).toBeInTheDocument();

    fireEvent.change(search(), { target: { value: "nothing at all" } });
    expect(await screen.findByText(history.emptySearch)).toBeInTheDocument();
  });

  it("shows an empty list without a project", async () => {
    show({ projectId: null });
    expect(await screen.findByText(history.emptyProject)).toBeInTheDocument();
    expect(acpSessionPage).not.toHaveBeenCalled();
  });

  it("loads older CLI sessions page by page and holds back older chats until their page", async () => {
    const projectId = project();
    seedChats(projectId, [{ id: "old", title: "Figure drawing", updatedAt: LAST_MONTH }]);
    listSessions([cli("recent", projectId, { title: "Methods review", updatedAt: YESTERDAY })], true);
    show({ projectId });

    await screen.findByRole("button", { name: "Methods review" });
    expect(screen.queryByText("Figure drawing")).toBeNull();
    listSessions([cli("oldest", projectId, { title: "Outline", updatedAt: at(9, 1) })]);
    fireEvent.click(screen.getByRole("button", { name: enAi.acp.history.loadMore }));

    await waitFor(() => expect(rows().map(openName)).toEqual(["Methods review", "Figure drawing", "Outline"]));
    expect(acpSessionPage).toHaveBeenLastCalledWith(projectId, expect.objectContaining({ before: YESTERDAY, beforeId: "recent" }));
    expect(screen.queryByRole("button", { name: enAi.acp.history.loadMore })).toBeNull();
  });

  it("says how many chats could not be loaded", async () => {
    const projectId = project();
    seedChats(projectId, [{ id: "chat", title: "Bibliography fixes" }]);
    show({ projectId });
    await screen.findByRole("button", { name: "Bibliography fixes" });

    act(() => {
      useChatsStore.setState((state) => ({
        shownByScope: Object.fromEntries(
          Object.entries(state.shownByScope).map(([key, view]) => [key, key.startsWith("history:") ? { ...view, skippedOnLoad: 2 } : view]),
        ),
      }));
    });

    expect(screen.getByTestId("chat-history-skipped")).toHaveTextContent(history.skipped_other.replace("{{count}}", "2"));
  });
});

describe("search", () => {
  it("filters titles and messages across both kinds", async () => {
    const projectId = project();
    seedChats(projectId, [
      { id: "bib", title: "Bibliography fixes", updatedAt: TODAY },
      { id: "fig", title: "Figure drawing", updatedAt: YESTERDAY },
    ]);
    const stored = cli("loaded", projectId, { title: "Untouched title", updatedAt: THIS_WEEK });
    useAcpSessionsStore.setState({
      sessions: { loaded: stored },
      events: { loaded: [event(1, "agent_message_chunk", { content: { type: "text", text: "a TikZ diagram" } }, "loaded")] },
    });
    listSessions([cli("methods", projectId, { title: "Methods review", updatedAt: YESTERDAY })]);
    show({ projectId });
    await waitFor(() => expect(rows()).toHaveLength(3));

    vi.mocked(chatsSearch).mockResolvedValue([{ project_id: projectId, chat_id: "fig", title: "Figure drawing", snippet: "tikz" }]);
    vi.mocked(acpSessionPage).mockResolvedValue({ sessions: [], hasMore: false });
    fireEvent.change(search(), { target: { value: "tikz" } });

    await waitFor(() => expect(rows().map(openName)).toEqual(["Figure drawing", "Untouched title"]));
    expect(chatsSearch).toHaveBeenCalledWith("tikz");
    expect(acpSessionPage).toHaveBeenLastCalledWith(projectId, expect.objectContaining({ surface: projectId, query: "tikz" }));

    vi.mocked(chatsSearch).mockResolvedValue([]);
    vi.mocked(acpSessionPage).mockResolvedValue({ sessions: [cli("methods", projectId, { title: "Methods review" })], hasMore: false });
    fireEvent.change(search(), { target: { value: "methods" } });
    await waitFor(() => expect(rows().map(openName)).toEqual(["Methods review"]));
  });

  it("clears the search with Escape before Escape closes the dialog", async () => {
    show({ projectId: project() });
    await settled();
    fireEvent.change(search(), { target: { value: "draft" } });

    fireEvent.keyDown(search(), { key: "Escape" });
    expect(search()).toHaveValue("");
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    fireEvent.keyDown(search(), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("rename and delete", () => {
  it("renames a built-in chat in place from its Rename button and a CLI session with F2", async () => {
    const projectId = project();
    seedChats(projectId, [{ id: "bib", title: "Bibliography fixes" }]);
    listSessions([cli("methods", projectId, { title: "Methods review", updatedAt: YESTERDAY })]);
    vi.mocked(acpSessionRename).mockResolvedValue(cli("methods", projectId, { title: "Methods, second pass", updatedAt: YESTERDAY }));
    show({ projectId });
    await waitFor(() => expect(rows()).toHaveLength(2));
    await settled();

    fireEvent.click(within(rowOf("Bibliography fixes")).getByRole("button", { name: enCommon.actions.rename }));
    let field = screen.getByRole("textbox", { name: enAi.acp.history.renameLabel });
    await waitFor(() => expect(field).toHaveFocus());
    fireEvent.change(field, { target: { value: "  Reference cleanup " } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(await screen.findByRole("button", { name: "Reference cleanup" })).toBeInTheDocument();
    await waitFor(() => expect(openButton("Reference cleanup")).toHaveFocus());

    openButton("Methods review").focus();
    fireEvent.keyDown(openButton("Methods review"), { key: "F2" });
    field = screen.getByRole("textbox", { name: enAi.acp.history.renameLabel });
    fireEvent.change(field, { target: { value: "Methods, second pass" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(await screen.findByRole("button", { name: "Methods, second pass" })).toBeInTheDocument();
    expect(acpSessionRename).toHaveBeenCalledExactlyOnceWith(projectId, "methods", "Methods, second pass");
  });

  it("keeps the rename box open when the dialog's opening frame lands after the rename started", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
    try {
      const projectId = project();
      seedChats(projectId, [{ id: "bib", title: "Bibliography fixes" }]);
      show({ projectId });
      await screen.findByRole("button", { name: "Bibliography fixes" });

      fireEvent.click(within(rowOf("Bibliography fixes")).getByRole("button", { name: enCommon.actions.rename }));
      const field = screen.getByRole("textbox", { name: enAi.acp.history.renameLabel });
      await waitFor(() => expect(field).toHaveFocus());
      fireEvent.change(field, { target: { value: "Typed before the frame" } });
      act(() => {
        for (const frame of frames.splice(0)) frame(0);
      });

      expect(field).toHaveFocus();
      expect(screen.getByRole("textbox", { name: enAi.acp.history.renameLabel })).toBe(field);
      expect(search()).not.toHaveFocus();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the title when a rename is cancelled or left unchanged", async () => {
    const projectId = project();
    seedChats(projectId, [{ id: "bib", title: "Bibliography fixes" }]);
    show({ projectId });
    await screen.findByRole("button", { name: "Bibliography fixes" });
    await settled();
    const rename = vi.spyOn(useChatsStore.getState(), "renameChat");

    fireEvent.click(within(rowOf("Bibliography fixes")).getByRole("button", { name: enCommon.actions.rename }));
    const field = screen.getByRole("textbox", { name: enAi.acp.history.renameLabel });
    fireEvent.change(field, { target: { value: "Something else" } });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(openButton("Bibliography fixes")).toBeInTheDocument();

    fireEvent.click(within(rowOf("Bibliography fixes")).getByRole("button", { name: enCommon.actions.rename }));
    fireEvent.keyDown(screen.getByRole("textbox", { name: enAi.acp.history.renameLabel }), { key: "Enter" });
    expect(rename).not.toHaveBeenCalled();
  });

  it("asks before deleting a built-in chat and removes it once confirmed", async () => {
    const projectId = project();
    seedChats(projectId, [{ id: "bib", title: "Bibliography fixes" }, { id: "fig", title: "Figure drawing", updatedAt: YESTERDAY }]);
    show({ projectId });
    await waitFor(() => expect(rows()).toHaveLength(2));

    fireEvent.click(screen.getByRole("button", { name: deleteLabel("Bibliography fixes") }));
    let confirm = screen.getByRole("alertdialog", { name: enAi.acp.history.deleteTitle });
    expect(within(confirm).queryByRole("checkbox")).toBeNull();
    fireEvent.click(within(confirm).getByRole("button", { name: enCommon.actions.cancel }));
    expect(rows()).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: deleteLabel("Bibliography fixes") }));
    confirm = screen.getByRole("alertdialog");
    fireEvent.click(within(confirm).getByRole("button", { name: enAi.acp.history.delete }));

    await waitFor(() => expect(rows().map(openName)).toEqual(["Figure drawing"]));
    expect(JSON.parse(localStorage.getItem(`oleafly.chats.${projectId}`) ?? "[]").map((chat: StoredChat) => chat.id)).toEqual(["fig"]);
  });

  it("says a conversation's own workspace goes with it, and discards that tree once confirmed", async () => {
    const projectId = project();
    seedChats(projectId, [{ id: "bib", title: "Bibliography fixes" }]);
    const tree = chatTree({ projectId, conversationKey: "builtin:bib" });
    useChatTreesStore.setState({ trees: { [projectId]: [tree] } });
    vi.mocked(chatTreeDiscard).mockResolvedValue(undefined);
    vi.mocked(termList).mockResolvedValue([]);
    show({ projectId });
    await screen.findByRole("button", { name: "Bibliography fixes" });

    fireEvent.click(screen.getByRole("button", { name: deleteLabel("Bibliography fixes") }));
    const confirm = screen.getByRole("alertdialog");
    expect(confirm).toHaveTextContent(enAi.trees.deleteNote.worktree);
    fireEvent.click(within(confirm).getByRole("button", { name: enAi.acp.history.delete }));

    await waitFor(() => expect(chatTreeDiscard).toHaveBeenCalledExactlyOnceWith(tree.id));
    await waitFor(() => expect(useChatTreesStore.getState().trees[projectId]).toEqual([]));
  });

  it("hands a built-in delete to the assistant that shows it", async () => {
    const projectId = project();
    seedChats(projectId, [{ id: "bib", title: "Bibliography fixes" }]);
    const onDeleteChat = vi.fn();
    show({ projectId, onDeleteChat });
    await screen.findByRole("button", { name: "Bibliography fixes" });

    fireEvent.click(screen.getByRole("button", { name: deleteLabel("Bibliography fixes") }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: enAi.acp.history.delete }));

    expect(onDeleteChat).toHaveBeenCalledExactlyOnceWith("bib");
  });

  it("asks with the Delete key, can delete a CLI session from the agent too, and closes the tab's hold on it", async () => {
    const projectId = project();
    const shown = cli("methods", projectId, { title: "Methods review", capabilities: { ...session().capabilities, delete: true } });
    listSessions([shown, cli("tables", projectId, { title: "Results tables", updatedAt: YESTERDAY })]);
    vi.mocked(acpSessionDelete).mockResolvedValue({ agentDeleted: true, agentError: null });
    const ref: AgentConversationRef = { kind: "acp", sessionId: "methods", agentId: "codex" };
    useAgentTabs.getState().showConversation(projectId, ref);
    show({ projectId });
    await waitFor(() => expect(rows()).toHaveLength(2));
    await settled();

    openButton("Methods review").focus();
    fireEvent.keyDown(openButton("Methods review"), { key: "Delete" });
    const confirm = screen.getByRole("alertdialog");
    fireEvent.click(within(confirm).getByRole("checkbox", { name: "Also delete it from Codex CLI" }));
    fireEvent.click(within(confirm).getByRole("button", { name: enAi.acp.history.delete }));

    await waitFor(() => expect(rows().map(openName)).toEqual(["Results tables"]));
    expect(acpSessionDelete).toHaveBeenCalledExactlyOnceWith(projectId, "methods", true);
    expect(activeTab(projectId).conversation).toBeNull();
    await waitFor(() => expect(openButton("Results tables")).toHaveFocus());
  });

  it("refuses to delete a conversation while it runs, by button or by key", async () => {
    const projectId = project();
    seedChats(projectId, [{ id: "bib", title: "Bibliography fixes" }]);
    listSessions([cli("busy", projectId, { title: "Methods review", status: "running", updatedAt: YESTERDAY })]);
    const run = beginChatRun(new AbortController(), projectId, "test-scope");
    updateChatRun(run, { chatId: "bib" });
    try {
      show({ projectId });
      await waitFor(() => expect(rows()).toHaveLength(2));

      expect(screen.getByRole("button", { name: deleteLabel("Bibliography fixes") })).toBeDisabled();
      expect(screen.getByRole("button", { name: deleteLabel("Methods review") })).toBeDisabled();
      openButton("Methods review").focus();
      fireEvent.keyDown(openButton("Methods review"), { key: "Backspace" });
      expect(screen.queryByRole("alertdialog")).toBeNull();
    } finally {
      endChatRun(run);
    }
  });
});

describe("keyboard and opening", () => {
  it("moves with Up and Down from the search field and opens the focused row in the current tab with Enter", async () => {
    const user = userEvent.setup();
    const projectId = project();
    seedChats(projectId, [{ id: "bib", title: "Bibliography fixes" }, { id: "fig", title: "Figure drawing", updatedAt: LAST_MONTH }]);
    listSessions([cli("methods", projectId, { title: "Methods review", updatedAt: YESTERDAY })]);
    show({ projectId });
    await waitFor(() => expect(rows()).toHaveLength(3));
    await settled();

    await user.keyboard("{ArrowDown}");
    expect(openButton("Bibliography fixes")).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(openButton("Methods review")).toHaveFocus();
    await user.keyboard("{End}");
    expect(openButton("Figure drawing")).toHaveFocus();
    await user.keyboard("{Home}");
    expect(openButton("Bibliography fixes")).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(search()).toHaveFocus();
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(openButton("Methods review")).toHaveAttribute("tabindex", "0");
    expect(openButton("Bibliography fixes")).toHaveAttribute("tabindex", "-1");

    await user.keyboard("{Enter}");

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(activeTab(projectId).conversation).toEqual({ kind: "acp", sessionId: "methods", agentId: "codex" });
  });

  it("focuses the tab that already shows a conversation instead of opening it twice", async () => {
    const projectId = project();
    seedChats(projectId, [{ id: "bib", title: "Bibliography fixes" }]);
    const first = activeTab(projectId);
    const showing = useAgentTabs.getState().openTab(projectId, { conversation: { kind: "builtin", chatId: "bib" } });
    useAgentTabs.getState().activateTab(projectId, first.id);
    show({ projectId });

    fireEvent.click(await screen.findByRole("button", { name: "Bibliography fixes" }));

    expect(activeTab(projectId).id).toBe(showing.id);
    expect(useAgentTabs.getState().tabs(projectId).find((tab) => tab.id === first.id)?.conversation).toBeNull();
  });

  it("closes from its close button", async () => {
    show({ projectId: project() });
    fireEvent.click(screen.getByRole("button", { name: enCommon.actions.close }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("a linked note's History", () => {
  it("lists only the note's CLI sessions and opens them in the note", async () => {
    const projectId = project();
    const note = `${projectId}#note-n1`;
    seedChats(projectId, [{ id: "bib", title: "Bibliography fixes" }]);
    listSessions([cli("mine", projectId, { title: "Note session", surface: note })]);
    const onOpen = vi.fn();
    show({ projectId, filter: { acp: { surface: note } }, onOpen });

    fireEvent.click(await screen.findByRole("button", { name: "Note session" }));

    expect(acpSessionPage).toHaveBeenCalledWith(projectId, expect.objectContaining({ surface: note }));
    expect(screen.queryByText("Bibliography fixes")).toBeNull();
    expect(onOpen).toHaveBeenCalledExactlyOnceWith({ kind: "acp", sessionId: "mine", agentId: "codex" });
    expect(useAgentTabs.getState().layouts[projectId]).toBeUndefined();
  });

  it("lists only the note's own built-in chats", async () => {
    const projectId = project();
    const owner = `${projectId}#note:n1`;
    seedChats(projectId, [
      { id: "project", title: "Project chat" },
      { id: "mine", title: "Note chat", scope: owner },
    ]);
    show({ projectId, filter: { builtin: { owner } }, onOpen: vi.fn() });

    expect(await screen.findByRole("button", { name: "Note chat" })).toBeInTheDocument();
    expect(screen.queryByText("Project chat")).toBeNull();
    expect(acpSessionPage).not.toHaveBeenCalled();
  });
});

describe("importing from the agent", () => {
  it("finds and imports the agent's own conversations for the project", async () => {
    const projectId = project();
    const lister = { ...codex, runtime: { ...codex.runtime, sessionList: true } } as typeof codex;
    vi.mocked(acpAgentSessions).mockResolvedValue({
      sessions: [
        { nativeSessionId: "n1", title: "Old work", updatedAt: null, cwd: "/paper", imported: true },
        { nativeSessionId: "n2", title: "Draft notes", updatedAt: null, cwd: "/paper", imported: false },
      ],
      nextCursor: null,
    });
    vi.mocked(acpSessionImport).mockResolvedValue([cli("imported", projectId)]);
    show({ projectId, importAgent: lister });

    fireEvent.click(await screen.findByRole("button", { name: "Find Codex CLI conversations for this project" }));
    expect(await screen.findByRole("checkbox", { name: /Old work/ })).toBeDisabled();
    listSessions([cli("imported", projectId, { title: "Draft notes" })]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Draft notes" }));
    fireEvent.click(screen.getByRole("button", { name: enAi.acp.history.importSelected }));

    await waitFor(() => expect(acpSessionImport).toHaveBeenCalledExactlyOnceWith(projectId, "codex", ["n2"]));
    expect(await screen.findByRole("button", { name: "Draft notes" })).toBeInTheDocument();
    expect(acpSessions).toHaveBeenCalledWith(projectId);
  });
});
