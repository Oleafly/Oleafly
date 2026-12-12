import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render as renderWithoutProviders, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const { restore } = await vi.hoisted(async () => {
  vi.resetModules();
  const { initTestI18n, installUiDom } = await import("./tests/ui-fixtures");
  await initTestI18n();
  return installUiDom();
});
vi.mock("@/lib/acp", async (original) => ({
  ...await original<typeof import("@/lib/acp")>(),
  acpCatalog: vi.fn(), acpSessions: vi.fn(), acpSnapshot: vi.fn(), acpEvents: vi.fn(),
  acpStart: vi.fn(), acpAuthenticate: vi.fn(), acpDisconnect: vi.fn(), acpReconnect: vi.fn(),
  acpSetModel: vi.fn(), acpPrompt: vi.fn(), acpPermission: vi.fn(), acpCancel: vi.fn(),
  acpSessionRename: vi.fn(), acpSessionPage: vi.fn(),
  onAcpEvent: vi.fn(), onAcpResync: vi.fn(),
  onAcpSession: vi.fn(async () => () => {}), onAcpBufferRequest: vi.fn(async () => () => {}),
}));
vi.mock("@/lib/agent-turns", async (original) => ({
  ...await original<typeof import("@/lib/agent-turns")>(),
  agentTurnStatus: vi.fn(), agentTurnPreview: vi.fn(), agentTurnRevert: vi.fn(), agentTurnRedo: vi.fn(),
}));
vi.mock("@/lib/tauri", async (original) => ({
  ...await original<typeof import("@/lib/tauri")>(),
  gitIsInitialized: vi.fn(),
}));
vi.mock("./export-conversation", () => ({ exportConversation: vi.fn() }));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn(), errorUnique: vi.fn(), successUnique: vi.fn() } }));
vi.mock("@/components/layout/CleanLibraryDialog", () => ({
  CleanLibraryDialog: ({ open }: { open: boolean }) => (open ? <div data-testid="clean-library-dialog" /> : null),
}));
vi.mock("@/lib/skills", async (original) => ({
  ...await original<typeof import("@/lib/skills")>(),
  useSkills: () => ({
    data: [
      {
        id: "oleafly-verify-claims",
        name: "Verify claims",
        description: "Check claims against sources.",
        instructions: "",
        dir: "/skills/oleafly-verify-claims",
        files: [],
        allowedTools: [],
        tier: "native",
        phase: "review",
        tools: [],
        source: "bundled",
        updateAvailable: false,
        projectEnabled: false,
        enabled: true,
        removable: false,
        validation: { status: "valid" },
      },
    ],
    isPending: false,
    isFetching: false,
  }),
}));
vi.mock("@/components/usage/UsageReport", () => ({
  UsageReportDialog: () => null,
}));
import type { ReactNode } from "react";
import {
  acpCatalog, acpEvents, acpPrompt, acpSessionPage, acpSessionRename, acpSessions, acpSnapshot, acpStart, onAcpEvent,
  onAcpResync, acpDisconnect, type AcpEvent, type AcpPermission, type AcpSnapshot,
} from "@/lib/acp";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { agentTurnStatus } from "@/lib/agent-turns";
import { gitIsInitialized } from "@/lib/tauri";
import { toast } from "@/lib/toast";
import { useAcpAgentMemory } from "@/store/acp-agent-memory";
import { acpComposerId, useAcpSessionsStore } from "@/store/acp-sessions";
import { useComposerDrafts } from "@/store/composer-drafts";
import { useFilesStore } from "@/store/files";
import { useTurnReviewStore } from "@/components/ai/turns/turn-review-store";
import { agent, event, session } from "./tests/ui-fixtures";
import { exportConversation } from "./export-conversation";
import { AcpWorkspaceAssistant } from "./AcpWorkspaceAssistant";
import { AgentTabFrameContext } from "@/components/ai/tabs/agent-tab-frame";
import { selectActiveAgentTabId, selectAgentTabs, useAgentTabs } from "@/components/ai/tabs/agent-tabs";
import { AgentTabsBar } from "@/components/ai/tabs/AgentTabsBar";

function render(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderWithoutProviders(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function TabBar() {
  const tabs = useAgentTabs(selectAgentTabs("paper"));
  const activeId = useAgentTabs(selectActiveAgentTabId("paper"));
  return <AgentTabsBar projectId="paper" tabs={tabs} activeId={activeId} sidebarToggle={false} />;
}

function renderInTab() {
  return render(
    <AgentTabFrameContext.Provider value={{ tabId: useAgentTabs.getState().activeTabId("paper"), shown: true }}>
      <TabBar />
      <AcpWorkspaceAssistant projectId="paper" />
    </AgentTabFrameContext.Provider>,
  );
}

let snapshots: Record<string, AcpSnapshot>;
let history: Record<string, AcpEvent[]>;
let emit: (value: AcpEvent) => void;

function turnChanges(overrides: Record<string, unknown> = {}) {
  return {
    turnId: "turn",
    snapshotId: "snap-1",
    files: [{ index: 0, path: "main.tex", change: "modified", beforeSize: 1, afterSize: 2, added: 4, removed: 1, alsoEditedHere: false, build: false }],
    moreFiles: 0,
    skipped: [],
    overlapped: false,
    unavailable: null,
    ...overrides,
  };
}

beforeEach(() => {
  useAcpAgentMemory.setState({ controls: {}, chosen: {} });
  vi.resetAllMocks();
  useTurnReviewStore.getState().reset();
  snapshots = { saved: { session: session(), permissions: [] } };
  history = { saved: [] };
  emit = () => { throw new Error("The native event listener is not attached"); };
  useAcpSessionsStore.setState({ catalog: [], sessions: {}, events: {}, permissions: {}, activeByProject: { paper: "saved" }, composers: {}, errors: {}, sessionErrors: {}, starting: {} });
  useComposerDrafts.setState({ drafts: {} });
  useFilesStore.setState({ projectName: "Thesis" });
  vi.mocked(acpCatalog).mockResolvedValue([agent()]);
  vi.mocked(acpSessions).mockImplementation(async () => Object.values(snapshots).map((value) => value.session));
  vi.mocked(acpSessionPage).mockImplementation(async () => ({ sessions: Object.values(snapshots).map((value) => value.session), hasMore: false }));
  vi.mocked(acpSnapshot).mockImplementation(async (_project, id) => {
    if (!snapshots[id]) throw new Error("Conversation missing");
    return snapshots[id];
  });
  vi.mocked(acpEvents).mockImplementation(async (_project, id, after = 0, limit = 300) => {
    const remaining = (history[id] ?? []).filter((value) => value.sequence > after);
    return { events: remaining.slice(0, limit), hasMore: remaining.length > limit };
  });
  vi.mocked(onAcpEvent).mockImplementation(async (listener) => { emit = listener; return () => {}; });
  vi.mocked(onAcpResync).mockResolvedValue(() => {});
  vi.mocked(acpDisconnect).mockResolvedValue();
  vi.mocked(gitIsInitialized).mockResolvedValue(false);
  vi.mocked(agentTurnStatus).mockResolvedValue({ expired: false, files: [] });
});
afterEach(async () => {
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 0));
});
afterAll(restore);

async function publish(...events: AcpEvent[]) {
  act(() => { for (const value of events) emit(value); });
  await waitFor(() => expect(useAcpSessionsStore.getState().events[events[0].sessionId]?.at(-1)?.sequence).toBe(events.at(-1)?.sequence));
}

function typeMessage(input: HTMLElement, value: string) {
  fireEvent.focusIn(input);
  fireEvent.change(input, { target: { value } });
  fireEvent.keyUp(input, { key: "a" });
}

function quickStartLabels(ui: ReturnType<typeof render>) {
  return ui.getAllByTestId("acp-quick-start").map((node) => node.textContent);
}

function ready(ui: ReturnType<typeof render>) {
  return waitFor(() => expect(ui.getByTestId("assistant-model-picker")).toHaveAttribute("data-acp-status", "ready"));
}

async function historyRows(ui: ReturnType<typeof render>) {
  fireEvent.click(ui.getByRole("button", { name: "Chat history" }));
  const dialog = await ui.findByTestId("history-dialog");
  await waitFor(() => expect(within(dialog).queryAllByTestId("history-row").length).toBeGreaterThan(0));
  return within(dialog).getAllByTestId("history-row");
}

async function conversationMenu(ui: ReturnType<typeof render>, item: string) {
  fireEvent.contextMenu(await ui.findByRole("tab", { name: /Conversation saved/ }));
  fireEvent.click(await ui.findByRole("menuitem", { name: item }));
}

describe("CLI home research presets", () => {
  it("shows the presets before a conversation exists and fills the composer without sending or starting", async () => {
    snapshots = {};
    useAcpSessionsStore.setState({ activeByProject: {} });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(quickStartLabels(ui)).toEqual([
      "Literature sweep", "Related work", "Citation audit", "Manuscript review",
      "Reproducibility audit", "Figure audit", "Compilation repair", "Submission prep",
      "Reviewer response", "Reference cleanup",
    ]));
    await waitFor(() => expect(ui.getByRole("button", { name: "New conversation" })).toBeEnabled());

    fireEvent.click(ui.getByRole("button", { name: "Citation audit" }));

    const draft = useComposerDrafts.getState().drafts[acpComposerId("paper", "fixture")]?.text ?? "";
    expect(draft).toMatch(/^\/oleafly-verify-claims Audit the claims in this manuscript against their cited sources\./);
    expect(draft).toMatch(/Do not change manuscript files; write findings to research\/claims\.md\.$/);
    await waitFor(() => expect(ui.getByTestId("ai-composer-input")).toHaveValue(draft));
    expect(acpStart).not.toHaveBeenCalled();
    expect(acpPrompt).not.toHaveBeenCalled();
  });

  it("adds a preset after what the user already typed", async () => {
    const draftId = acpComposerId("paper", "fixture", "saved");
    useComposerDrafts.getState().setText(draftId, "Focus on chapter 2.");
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(quickStartLabels(ui)).toContain("Citation audit"));

    fireEvent.click(ui.getByRole("button", { name: "Citation audit" }));

    const draft = useComposerDrafts.getState().drafts[draftId]?.text ?? "";
    expect(draft).toMatch(/^\/oleafly-verify-claims Focus on chapter 2\.\n\nAudit the claims in this manuscript/);
    fireEvent.click(ui.getByRole("button", { name: "Citation audit" }));
    expect(useComposerDrafts.getState().drafts[draftId]?.text).toBe(draft);
  });

  it("offers Git review only in a Git repository", async () => {
    vi.mocked(gitIsInitialized).mockResolvedValue(true);
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(quickStartLabels(ui)).toContain("Git review"));
    expect(gitIsInitialized).toHaveBeenCalledWith("paper");
  });

  it("opens the library cleanup instead of prompting for reference cleanup", async () => {
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(quickStartLabels(ui)).toContain("Reference cleanup"));
    fireEvent.click(ui.getByRole("button", { name: "Reference cleanup" }));
    expect(await ui.findByTestId("clean-library-dialog")).toBeInTheDocument();
    expect(useComposerDrafts.getState().drafts[acpComposerId("paper", "fixture", "saved")]?.text ?? "").toBe("");
  });

  it("sends the chosen skill with the message and shows it on the user row", async () => {
    vi.mocked(acpPrompt).mockImplementation(async (_project, _id, input) => {
      history.saved = [event(1, "user_message", { text: input.text, skill: { id: input.skillId, name: "Verify claims" } })];
      snapshots.saved = { session: session("saved", { status: "running", lastSequence: 1 }), permissions: [] };
      emit(history.saved[0]);
      return snapshots.saved;
    });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(acpEvents).toHaveBeenCalledWith("paper", "saved", 0));
    await waitFor(() => expect(ui.getByTestId("assistant-home-cards")).toBeInTheDocument());
    fireEvent.click(ui.getByTestId("assistant-home-card-oleafly-verify-claims"));
    const input = ui.getByTestId("ai-composer-input");
    await waitFor(() => expect(input).toHaveValue("/oleafly-verify-claims "));
    typeMessage(input, "/oleafly-verify-claims Check section 3");
    await waitFor(() => expect(ui.getByRole("button", { name: "Send" })).toBeEnabled());
    fireEvent.click(ui.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(acpPrompt).toHaveBeenCalledExactlyOnceWith("paper", "saved", {
      text: "Check section 3", images: [], files: [], selections: [], skillId: "oleafly-verify-claims",
    }));
    await waitFor(() => expect(input).toHaveValue(""));
    expect(await ui.findByTestId("user-skill-chip")).toHaveTextContent("Verify claims");
  });
});

describe("CLI turn review", () => {
  it("puts the changes card under the turn's last assistant row", async () => {
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(acpEvents).toHaveBeenCalledWith("paper", "saved", 0));
    await publish(
      event(1, "user_message", { text: "Tighten the intro" }),
      event(2, "agent_message_chunk", { content: { type: "text", text: "Tightened it." } }),
      event(3, "turn_changes", turnChanges()),
      event(4, "turn_complete", { stopReason: "end_turn" }),
    );
    const card = await ui.findByTestId("turn-changes");
    expect(card).toHaveTextContent("main.tex");
    const rows = ui.container.querySelectorAll("[data-chat-message-row]");
    expect(rows).toHaveLength(2);
    expect(rows[1]).toContainElement(card);
    await waitFor(() => expect(agentTurnStatus).toHaveBeenCalledWith("paper", "snap-1"));
  });

  it("says once per conversation that Revert is unavailable", async () => {
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(acpEvents).toHaveBeenCalledWith("paper", "saved", 0));
    const unavailable = turnChanges({ snapshotId: null, files: [], unavailable: "too_many_files" });
    await publish(
      event(1, "user_message", { text: "One" }),
      event(2, "agent_message_chunk", { content: { type: "text", text: "First." } }),
      event(3, "turn_changes", unavailable),
      event(4, "turn_complete", { stopReason: "end_turn" }),
      { ...event(5, "user_message", { text: "Two" }), turnId: "turn-2" },
      { ...event(6, "agent_message_chunk", { content: { type: "text", text: "Second." } }), turnId: "turn-2" },
      { ...event(7, "turn_changes", { ...unavailable, turnId: "turn-2" }), turnId: "turn-2" },
    );
    await waitFor(() => expect(ui.getAllByTestId("turn-changes-unavailable")).toHaveLength(1));
    expect(ui.getByTestId("turn-changes-unavailable")).toHaveTextContent(
      "Revert isn't available for this turn. The project has too many files.",
    );
  });

  it("docks a permission on the composer with its proposed change open", async () => {
    const request: AcpPermission = {
      id: "request", sessionId: "saved", turnId: "turn", title: "Edit main.tex", toolCallId: "tool", kind: "edit",
      options: [{ optionId: "allow-once", name: "Allow once", kind: "allow_once" }], expiresAt: Date.now() + 60_000,
      locations: ["main.tex"], diffs: [{ path: "main.tex", oldText: "a", newText: "b", truncated: false }],
    };
    snapshots.saved = { session: session("saved", { status: "running" }), permissions: [request] };
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const strip = await ui.findByTestId("approval-strip");
    expect(strip).toHaveAccessibleName(enAi.approvalRow.kind.edit);
    expect(strip.closest(".max-h-\\[60vh\\]")).toBeNull();
    const detail = await ui.findByTestId("approval-detail");
    await waitFor(() => expect(detail).toHaveTextContent("b"));
    expect(ui.getAllByText(/main\.tex/)).toHaveLength(1);
    fireEvent.click(ui.getByTestId("approval-details"));
    expect(ui.queryByTestId("approval-detail")).toBeNull();
  });
});

describe("CLI status and errors", () => {
  it("keeps the agent's status on the picker while the conversation is renamed", async () => {
    let renamed: (value: ReturnType<typeof session>) => void = () => {};
    vi.mocked(acpSessionRename).mockReturnValue(new Promise<ReturnType<typeof session>>((resolve) => { renamed = resolve; }));
    const ui = renderInTab();
    await ready(ui);
    await conversationMenu(ui, "Rename");
    const input = await ui.findByRole("textbox", { name: "Conversation name" });
    fireEvent.change(input, { target: { value: "Introduction" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(acpSessionRename).toHaveBeenCalledWith("paper", "saved", "Introduction"));

    expect(ui.getByTestId("assistant-model-picker")).toHaveAttribute("data-acp-status", "ready");
    await act(async () => renamed(session("saved", { title: "Introduction" })));
  });

  it("shows why a message did not go out only with its own conversation", async () => {
    useAcpSessionsStore.setState({ sessionErrors: { other: "The agent stopped answering." } });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await ready(ui);
    expect(ui.queryByTestId("acp-banner-session-error")).toBeNull();

    act(() => useAcpSessionsStore.getState().setSessionError("saved", "The agent stopped answering."));
    expect(await ui.findByTestId("acp-banner-session-error")).toHaveTextContent("The agent stopped answering.");
  });
});

describe("CLI conversation names and export", () => {
  it("names the agent in the history dialog", async () => {
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await ready(ui);
    const [row] = await historyRows(ui);
    expect(row).toHaveTextContent("Conversation saved");
    expect(row).toHaveTextContent("Research CLI · ");
  });

  it("exports the open conversation from the conversation menu", async () => {
    vi.mocked(exportConversation).mockResolvedValue(true);
    const ui = renderInTab();
    await ready(ui);
    await conversationMenu(ui, "Export conversation…");
    await waitFor(() => expect(exportConversation).toHaveBeenCalledWith({
      projectId: "paper",
      session: expect.objectContaining({ id: "saved" }),
      projectName: "Thesis",
      agentName: "Research CLI",
    }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Conversation exported"));
  });

  it("reports an export failure in the assistant", async () => {
    vi.mocked(exportConversation).mockRejectedValue(new Error("Disk is full"));
    const ui = renderInTab();
    await ready(ui);
    await conversationMenu(ui, "Export conversation…");
    expect(await ui.findByTestId("acp-banner-error")).toHaveTextContent("Disk is full");
    expect(within(ui.container).queryByText("Conversation exported")).toBeNull();
  });
});

describe("CLI history details", () => {
  it("stays quiet when the export is cancelled and leaves an unnamed project out", async () => {
    useFilesStore.setState({ projectName: "" });
    vi.mocked(exportConversation).mockResolvedValue(false);
    const ui = renderInTab();
    await ready(ui);

    await conversationMenu(ui, "Export conversation…");

    await waitFor(() => expect(exportConversation).toHaveBeenCalledWith(expect.objectContaining({ projectName: null })));
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("names an untitled conversation and an agent that left the catalog", async () => {
    snapshots.old = { session: session("old", { title: "", agentId: "retired", updatedAt: 0 }), permissions: [] };
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await ready(ui);

    const rows = await historyRows(ui);

    expect(rows.some((row) => row.textContent?.includes(enAi.history.untitled) && row.textContent.includes("retired · "))).toBe(true);
  });

  it("does nothing when the open conversation is picked again", async () => {
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await ready(ui);
    const reads = vi.mocked(acpSnapshot).mock.calls.length;

    await historyRows(ui);
    fireEvent.click(within(ui.getByTestId("history-dialog")).getByRole("button", { name: "Conversation saved" }));

    expect(vi.mocked(acpSnapshot).mock.calls).toHaveLength(reads);
    expect(acpDisconnect).not.toHaveBeenCalled();
  });

  it("opens another conversation without disconnecting one that is already offline", async () => {
    snapshots.saved = { session: session("saved", { status: "disconnected" }), permissions: [] };
    snapshots.other = { session: session("other", { title: "Second thread", updatedAt: 0 }), permissions: [] };
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(ui.getByTestId("assistant-model-picker")).toHaveAttribute("data-acp-status", "idle"));

    await historyRows(ui);
    fireEvent.click(within(ui.getByTestId("history-dialog")).getByRole("button", { name: "Second thread" }));

    await waitFor(() => expect(useAcpSessionsStore.getState().activeByProject.paper).toBe("other"));
    expect(acpDisconnect).not.toHaveBeenCalled();
  });
});
