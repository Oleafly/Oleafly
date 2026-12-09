import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const { restore } = await vi.hoisted(async () => {
  vi.resetModules();
  const { initTestI18n, installUiDom } = await import("./tests/ui-fixtures");
  await initTestI18n();
  return installUiDom();
});
vi.mock("@/lib/acp", async (original) => ({
  ...await original<typeof import("@/lib/acp")>(),
  acpCatalog: vi.fn(), acpSessions: vi.fn(), acpSnapshot: vi.fn(), acpEvents: vi.fn(), acpStart: vi.fn(),
  acpDisconnect: vi.fn(), acpCancelStart: vi.fn(),
  onAcpEvent: vi.fn(), onAcpResync: vi.fn(),
  onAcpSession: vi.fn(async () => () => {}), onAcpBufferRequest: vi.fn(async () => () => {}),
}));
vi.mock("@/lib/tauri", async (original) => ({
  ...await original<typeof import("@/lib/tauri")>(),
  gitIsInitialized: vi.fn(),
}));
vi.mock("@/lib/skills", async (original) => ({
  ...await original<typeof import("@/lib/skills")>(),
  useSkills: () => ({ data: [], isPending: false, isFetching: false }),
}));
vi.mock("@/components/usage/UsageReport", () => ({
  UsageReportDialog: () => null,
}));
import {
  acpCatalog, acpEvents, acpSessions, acpSnapshot, acpStart, onAcpEvent, onAcpResync,
  type AcpElicitation, type AcpEvent, type AcpSession, type AcpSnapshot,
} from "@/lib/acp";
import { gitIsInitialized } from "@/lib/tauri";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { preloadComposerParts } from "@/components/ai/composer/composer-lazy";
import { preloadConversation } from "@/components/ai/conversation-lazy";
import { acpComposerId, useAcpSessionsStore, type AcpQueuedPrompt } from "@/store/acp-sessions";
import { useComposerDrafts } from "@/store/composer-drafts";
import { useFilesStore } from "@/store/files";
import { AcpWorkspaceAssistant } from "./AcpWorkspaceAssistant";
import { markupInventory } from "./tests/markup-inventory";
import { agent, deferred, event, session } from "./tests/ui-fixtures";

let snapshot: AcpSnapshot | null;
let history: AcpEvent[];

const QUICK_STARTS = [
  'button "Literature sweep"',
  'button "Related work"',
  'button "Citation audit"',
  'button "Manuscript review"',
  'button "Reproducibility audit"',
  'button "Figure audit"',
  'button "Compilation repair"',
  'button "Submission prep"',
  'button "Reviewer response"',
  'button "Reference cleanup"',
];

function snapshotOf(value: AcpSession, extra: Partial<AcpSnapshot> = {}): AcpSnapshot {
  return { session: value, permissions: [], ...extra };
}

const QUEUED: AcpQueuedPrompt = {
  id: "queued-1", text: "Then check the appendix", attachments: [], mentions: [], selections: [], skill: null,
};

const QUESTION: AcpElicitation = {
  id: "question", mode: "form", message: "Which section should I review first?", url: null,
  fields: [{ name: "section", title: "Section", description: null, kind: { type: "string", minLength: null, maxLength: null, format: null }, required: true, default: null, secret: false }],
  sessionId: "saved", toolCallId: null, expiresAt: Date.now() + 60_000,
};

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AcpWorkspaceAssistant projectId="paper" />
    </QueryClientProvider>,
  );
}

async function settled(ui: ReturnType<typeof renderPanel>, ready: () => void) {
  await waitFor(ready);
  await act(async () => {});
  return markupInventory(ui.container);
}

function status(ui: ReturnType<typeof renderPanel>, tone: string) {
  expect(ui.getByTestId("assistant-model-picker")).toHaveAttribute("data-acp-status", tone);
}

beforeAll(() => Promise.all([preloadConversation(), preloadComposerParts()]), 60_000);

beforeEach(() => {
  vi.resetAllMocks();
  snapshot = snapshotOf(session());
  history = [];
  useAcpSessionsStore.setState({
    catalog: [], sessions: {}, events: {}, permissions: {}, elicitations: {}, activeByProject: { paper: "saved" },
    composers: {}, queues: {}, sending: {}, errors: {}, sessionErrors: {}, starting: {},
  });
  useComposerDrafts.setState({ drafts: {} });
  useFilesStore.setState({ projectId: "paper", projectName: "Thesis" });
  vi.mocked(acpCatalog).mockResolvedValue([agent()]);
  vi.mocked(acpSessions).mockImplementation(async () => (snapshot ? [snapshot.session] : []));
  vi.mocked(acpSnapshot).mockImplementation(async () => {
    if (!snapshot) throw new Error("Conversation missing");
    return snapshot;
  });
  vi.mocked(acpEvents).mockImplementation(async () => ({ events: history, hasMore: false }));
  vi.mocked(onAcpEvent).mockResolvedValue(() => {});
  vi.mocked(onAcpResync).mockResolvedValue(() => {});
  vi.mocked(gitIsInitialized).mockResolvedValue(false);
});
afterEach(async () => {
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 0));
});
afterAll(restore);

describe("CLI panel markup inventory", () => {
  it("pins the panel with no conversation", async () => {
    snapshot = null;
    useAcpSessionsStore.setState({ activeByProject: {} });
    const ui = renderPanel();

    expect(await settled(ui, () => {
      expect(ui.getByRole("button", { name: enAi.acp.newConversation })).toBeEnabled();
      expect(ui.getAllByTestId("acp-quick-start")).toHaveLength(10);
    })).toEqual({
      testIds: [
        "acp-agent-setup",
        "acp-assistant-header",
        "acp-composer-controls",
        "acp-history-picker",
        "acp-mcp-servers",
        "acp-mode-picker",
        "acp-new-conversation",
        "acp-quick-start",
        "acp-usage-report",
        "ai-chat-float",
        "ai-composer-controls-left",
        "ai-composer-controls-right",
        "ai-composer-file-input",
        "ai-composer-highlight",
        "ai-composer-input",
        "ai-composer-resize",
        "assistant-header-actions",
        "assistant-home",
        "assistant-home-chips",
        "assistant-home-shelf",
        "assistant-model-picker",
        "assistant-model-status",
        "composer-attach",
        "composer-strip",
        "composer-strip-folder",
      ],
      tours: ["ai-assistant"],
      roles: [
        'button "New conversation"',
        'button "Chat history"',
        'button "Float the assistant"',
        'button "Usage report"',
        'button "Assistant MCP settings"',
        'button "Agent setup"',
        ...QUICK_STARTS,
        'button "Approval mode. Agent default"',
        'button "Attach files"',
        'button "Send"',
        'combobox "Message Research CLI"',
        'combobox "AI model"',
        'group "Project folder and branch"',
        'heading "What would you like to do today?"',
        'region "CLI agent assistant"',
        'slider "Resize the message box"',
      ],
    });
  });

  it("pins the panel while a conversation starts", async () => {
    snapshot = null;
    useAcpSessionsStore.setState({ activeByProject: {} });
    const started = deferred<AcpSnapshot>();
    vi.mocked(acpStart).mockReturnValue(started.promise);
    const ui = renderPanel();
    await waitFor(() => expect(ui.getByRole("button", { name: enAi.acp.newConversation })).toBeEnabled());
    fireEvent.click(ui.getByRole("button", { name: enAi.acp.newConversation }));

    expect(await settled(ui, () => expect(ui.getByTestId("acp-connecting")).toBeInTheDocument())).toEqual({
      testIds: [
        "acp-agent-setup",
        "acp-assistant-header",
        "acp-composer-controls",
        "acp-connecting",
        "acp-history-picker",
        "acp-mcp-servers",
        "acp-mode-picker",
        "acp-new-conversation",
        "acp-quick-start",
        "acp-starting",
        "acp-usage-report",
        "ai-chat-float",
        "ai-composer-controls-left",
        "ai-composer-controls-right",
        "ai-composer-file-input",
        "ai-composer-highlight",
        "ai-composer-input",
        "ai-composer-resize",
        "assistant-header-actions",
        "assistant-home-chips",
        "assistant-home-shelf",
        "assistant-model-picker",
        "assistant-model-status",
        "composer-attach",
        "composer-strip",
        "composer-strip-folder",
      ],
      tours: ["ai-assistant"],
      roles: [
        'button "New conversation"',
        'button "Chat history"',
        'button "Float the assistant"',
        'button "Usage report"',
        'button "Assistant MCP settings"',
        'button "Agent setup"',
        'button "Cancel"',
        ...QUICK_STARTS,
        'button "Approval mode. Agent default"',
        'button "Attach files"',
        'button "Send"',
        'combobox "Message Research CLI"',
        'combobox "AI model"',
        'group "Project folder and branch"',
        'region "CLI agent assistant"',
        'slider "Resize the message box"',
        "status",
      ],
    });
    await act(async () => started.resolve(snapshotOf(session())));
  });

  it("pins the panel with a ready conversation", async () => {
    const ui = renderPanel();

    expect(await settled(ui, () => status(ui, "ready"))).toEqual({
      testIds: [
        "acp-agent-setup",
        "acp-assistant-header",
        "acp-composer-controls",
        "acp-history-picker",
        "acp-mcp-servers",
        "acp-mode-picker",
        "acp-new-conversation",
        "acp-quick-start",
        "acp-usage-report",
        "ai-chat-float",
        "ai-composer-controls-left",
        "ai-composer-controls-right",
        "ai-composer-file-input",
        "ai-composer-highlight",
        "ai-composer-input",
        "ai-composer-resize",
        "assistant-header-actions",
        "assistant-home",
        "assistant-home-chips",
        "assistant-home-shelf",
        "assistant-model-picker",
        "assistant-model-status",
        "composer-attach",
        "composer-strip",
        "composer-strip-folder",
      ],
      tours: ["ai-assistant"],
      roles: [
        'button "New conversation"',
        'button "Chat history"',
        'button "Float the assistant"',
        'button "Usage report"',
        'button "Assistant MCP settings"',
        'button "Agent setup"',
        ...QUICK_STARTS,
        'button "Approval mode. Agent default"',
        'button "Attach files"',
        'button "Send"',
        'combobox "Message Research CLI"',
        'combobox "AI model"',
        'group "Project folder and branch"',
        'heading "What would you like to do today?"',
        'region "CLI agent assistant"',
        'slider "Resize the message box"',
      ],
    });
  });

  it("pins the panel while a turn runs with a queued prompt", async () => {
    snapshot = snapshotOf(session("saved", { status: "running", lastSequence: 4 }));
    history = [
      event(1, "user_message", { text: "Compare the two methods" }),
      event(2, "tool_call", { toolCallId: "read", title: "Read sections/methods.tex", kind: "read", status: "in_progress" }),
      event(3, "tool_call_update", { toolCallId: "read", status: "completed" }),
      event(4, "agent_message_chunk", { content: { type: "text", text: "Both methods use the same sample." } }),
    ];
    useAcpSessionsStore.setState({ queues: { saved: [QUEUED] } });
    const ui = renderPanel();

    expect(await settled(ui, () => {
      expect(ui.getByTestId("acp-queued")).toBeInTheDocument();
      expect(ui.getByTestId("research-tool-card")).toBeInTheDocument();
    })).toEqual({
      testIds: [
        "acp-agent-setup",
        "acp-assistant-header",
        "acp-composer-controls",
        "acp-history-picker",
        "acp-mcp-servers",
        "acp-mode-picker",
        "acp-new-conversation",
        "acp-queued",
        "acp-queued-remove",
        "acp-usage-report",
        "ai-chat-float",
        "ai-composer-controls-left",
        "ai-composer-controls-right",
        "ai-composer-file-input",
        "ai-composer-highlight",
        "ai-composer-input",
        "ai-composer-resize",
        "assistant-header-actions",
        "assistant-model-picker",
        "assistant-model-status",
        "composer-attach",
        "composer-strip",
        "composer-strip-folder",
        "message-window",
        "queued-prompts",
        "research-tool-card",
        "working-header",
      ],
      tours: ["ai-assistant"],
      roles: [
        'button "New conversation"',
        'button "Chat history"',
        'button "Float the assistant"',
        'button "Usage report"',
        'button "Assistant MCP settings"',
        'button "Agent setup"',
        'button "Copy message"',
        'button "Read sections/methods.tex"',
        'button "Remove queued message"',
        'button "Approval mode. Agent default"',
        'button "Attach files"',
        'button "Stop"',
        'combobox "Message Research CLI"',
        'combobox "AI model"',
        'group "Project folder and branch"',
        'heading "You"',
        'heading "Research CLI"',
        'list "1 queued message"',
        'listitem "Queued message 1 of 1, not sent"',
        'region "CLI agent assistant"',
        'slider "Resize the message box"',
        "time",
      ],
    });
  });

  it("pins the panel after a turn with file reads, an edit and a steer, with a chip and a file in the composer", async () => {
    snapshot = snapshotOf(session("saved", { lastSequence: 8 }));
    history = [
      event(1, "user_message", { text: "Tighten the methods" }),
      event(2, "tool_call", { toolCallId: "read-methods", title: "Read sections/methods.tex", kind: "read", status: "completed" }),
      event(3, "tool_call", { toolCallId: "read-results", title: "Read sections/results.tex", kind: "read", status: "completed" }),
      event(4, "tool_call", {
        toolCallId: "edit", title: "Edit sections/methods.tex", kind: "edit", status: "completed",
        content: [{ type: "diff", path: "sections/methods.tex", oldText: "Old opening.", newText: "New opening." }],
      }),
      event(5, "agent_message_chunk", { content: { type: "text", text: "I tightened the methods." } }),
      event(6, "user_message", { text: "Keep the citations", steered: true }),
      event(7, "agent_message_chunk", { content: { type: "text", text: "The citations stay." } }),
      event(8, "turn_complete", { stopReason: "end_turn" }),
    ];
    const composerId = acpComposerId("paper", "fixture", "saved");
    useComposerDrafts.getState().addContext(composerId, [{ id: "note:n1", kind: "note", refId: "n1", label: "Note on page 2" }]);
    useComposerDrafts.getState().setAttachments(composerId, [{
      id: "paper.pdf", name: "paper.pdf", mime: "application/pdf", size: 1024, status: "ready", kind: "pdf", scope: "paper", sha256: "ab12",
    }]);
    const ui = renderPanel();
    await waitFor(() => expect(ui.getByTestId("steered-message-label")).toBeInTheDocument());
    for (const fold of ui.getAllByTestId("worked-steps-toggle")) fireEvent.click(fold);
    for (const group of ui.getAllByTestId("exploration-group")) fireEvent.click(within(group).getAllByRole("button")[0]);
    fireEvent.click(await ui.findByRole("button", { name: "Changed sections/methods.tex" }));

    expect(await settled(ui, () => expect(ui.getByTestId("tool-diffs")).toBeInTheDocument())).toEqual({
      testIds: [
        "acp-agent-setup",
        "acp-assistant-header",
        "acp-composer-controls",
        "acp-history-picker",
        "acp-mcp-servers",
        "acp-mode-picker",
        "acp-new-conversation",
        "acp-usage-report",
        "ai-chat-float",
        "ai-composer-controls-left",
        "ai-composer-controls-right",
        "ai-composer-file-input",
        "ai-composer-highlight",
        "ai-composer-input",
        "ai-composer-resize",
        "assistant-header-actions",
        "assistant-model-picker",
        "assistant-model-status",
        "composer-attach",
        "composer-attachment",
        "composer-context-chip",
        "composer-strip",
        "composer-strip-folder",
        "exploration-group",
        "message-window",
        "research-tool-card",
        "steered-message-label",
        "tool-diffs",
        "worked-steps-toggle",
      ],
      tours: ["ai-assistant"],
      roles: [
        'button "New conversation"',
        'button "Chat history"',
        'button "Float the assistant"',
        'button "Usage report"',
        'button "Assistant MCP settings"',
        'button "Agent setup"',
        'button "Copy message"',
        'button "Worked for 0.1s"',
        'button "Read 2 files and changed 1 file"',
        'button "Read sections/methods.tex"',
        'button "Read sections/results.tex"',
        'button "Changed sections/methods.tex"',
        'button "Copy message"',
        'button "Copy message"',
        'button "Copy message"',
        'button "Remove Note on page 2"',
        'button "Remove paper.pdf"',
        'button "Approval mode. Agent default"',
        'button "Attach files"',
        'button "Send"',
        'combobox "Message Research CLI"',
        'combobox "AI model"',
        'group "Project folder and branch"',
        'heading "You"',
        'heading "Research CLI"',
        'heading "You"',
        'heading "Research CLI"',
        'region "CLI agent assistant"',
        'slider "Resize the message box"',
        "time",
        "time",
        "time",
        "time",
      ],
    });
  });

  it("pins the panel while a permission waits for an answer", async () => {
    snapshot = snapshotOf(session("saved", { status: "running" }), {
      permissions: [{
        id: "request", sessionId: "saved", turnId: "turn", title: "Edit the introduction?", toolCallId: "tool",
        options: [{ optionId: "allow-once", name: "Allow once", kind: "allow_once" }], expiresAt: Date.now() + 60_000,
        kind: "edit", locations: ["sections/methods.tex"],
        diffs: [{ path: "sections/intro.tex", oldText: "Old opening.", newText: "New opening.", truncated: false }],
      }],
    });
    const ui = renderPanel();

    expect(
      await settled(ui, () => expect(ui.getByRole("group", { name: enAi.approvalRow.kind.edit })).toBeInTheDocument()),
    ).toEqual({
      testIds: [
        "acp-agent-setup",
        "acp-assistant-header",
        "acp-composer-controls",
        "acp-history-picker",
        "acp-mcp-servers",
        "acp-mode-picker",
        "acp-new-conversation",
        "acp-quick-start",
        "acp-usage-report",
        "ai-chat-float",
        "ai-composer-controls-left",
        "ai-composer-controls-right",
        "ai-composer-file-input",
        "ai-composer-highlight",
        "ai-composer-input",
        "ai-composer-resize",
        "approval-approve",
        "approval-detail",
        "approval-details",
        "approval-more",
        "approval-strip",
        "assistant-header-actions",
        "assistant-home",
        "assistant-home-chips",
        "assistant-home-shelf",
        "assistant-model-picker",
        "assistant-model-status",
        "composer-attach",
        "composer-strip",
        "composer-strip-folder",
      ],
      tours: ["ai-assistant"],
      roles: [
        'button "New conversation"',
        'button "Chat history"',
        'button "Float the assistant"',
        'button "Usage report"',
        'button "Assistant MCP settings"',
        'button "Agent setup"',
        ...QUICK_STARTS,
        'button "Hide details"',
        'button "Approve"',
        'button "More approval options"',
        'button "Copy"',
        'button "sections/intro.tex"',
        'button "Approval mode. Agent default"',
        'button "Attach files"',
        'button "Stop"',
        'combobox "Message Research CLI"',
        'combobox "AI model"',
        "deletion",
        'group "File change approval"',
        'group "Project folder and branch"',
        'heading "What would you like to do today?"',
        "insertion",
        "list",
        "listitem",
        "listitem",
        'region "CLI agent assistant"',
        'slider "Resize the message box"',
        "textbox",
      ],
    });
  });

  it("pins the panel while the agent asks a question", async () => {
    snapshot = snapshotOf(session("saved", { status: "running" }), { elicitations: [QUESTION] });
    const ui = renderPanel();

    expect(await settled(ui, () => expect(ui.getByTestId("acp-elicitation")).toBeInTheDocument())).toEqual({
      testIds: [
        "acp-agent-setup",
        "acp-assistant-header",
        "acp-composer-controls",
        "acp-elicitation",
        "acp-elicitation-notice",
        "acp-history-picker",
        "acp-mcp-servers",
        "acp-mode-picker",
        "acp-new-conversation",
        "acp-quick-start",
        "acp-usage-report",
        "ai-chat-float",
        "ai-composer-controls-left",
        "ai-composer-controls-right",
        "ai-composer-file-input",
        "ai-composer-highlight",
        "ai-composer-input",
        "ai-composer-resize",
        "assistant-header-actions",
        "assistant-home",
        "assistant-home-chips",
        "assistant-home-shelf",
        "assistant-model-picker",
        "assistant-model-status",
        "composer-attach",
        "composer-strip",
        "composer-strip-folder",
      ],
      tours: ["ai-assistant"],
      roles: [
        'button "New conversation"',
        'button "Chat history"',
        'button "Float the assistant"',
        'button "Usage report"',
        'button "Assistant MCP settings"',
        'button "Agent setup"',
        ...QUICK_STARTS,
        'button "Send"',
        'button "Decline"',
        'button "Cancel"',
        'button "Approval mode. Agent default"',
        'button "Attach files"',
        'button "Stop"',
        'combobox "Message Research CLI"',
        'combobox "AI model"',
        'group "Agent request"',
        'group "Project folder and branch"',
        'heading "What would you like to do today?"',
        'region "CLI agent assistant"',
        'slider "Resize the message box"',
        "status",
        'textbox "Section(Required)"',
      ],
    });
  });

  it("pins the panel while the agent needs a sign-in", async () => {
    snapshot = snapshotOf(session("saved", {
      status: "auth_required",
      authMethods: [{ id: "browser-login", name: "Sign in in browser", description: null }],
    }));
    const ui = renderPanel();

    expect(await settled(ui, () => expect(ui.getByTestId("acp-sign-in")).toBeInTheDocument())).toEqual({
      testIds: [
        "acp-agent-setup",
        "acp-assistant-header",
        "acp-composer-controls",
        "acp-history-picker",
        "acp-mcp-servers",
        "acp-mode-picker",
        "acp-new-conversation",
        "acp-quick-start",
        "acp-sign-in",
        "acp-sign-in-notice",
        "acp-usage-report",
        "ai-chat-float",
        "ai-composer-controls-left",
        "ai-composer-controls-right",
        "ai-composer-file-input",
        "ai-composer-highlight",
        "ai-composer-input",
        "ai-composer-resize",
        "assistant-header-actions",
        "assistant-home",
        "assistant-home-chips",
        "assistant-home-shelf",
        "assistant-model-picker",
        "assistant-model-status",
        "composer-attach",
        "composer-strip",
        "composer-strip-folder",
      ],
      tours: ["ai-assistant"],
      roles: [
        "alert",
        'button "New conversation"',
        'button "Chat history"',
        'button "Float the assistant"',
        'button "Usage report"',
        'button "Assistant MCP settings"',
        'button "Agent setup"',
        ...QUICK_STARTS,
        'button "Sign in in browser"',
        'button "Reconnect after sign-in"',
        'button "Approval mode. Agent default"',
        'button "Attach files"',
        'button "Send"',
        'combobox "Message Research CLI"',
        'combobox "AI model"',
        'group "Project folder and branch"',
        'heading "What would you like to do today?"',
        'region "CLI agent assistant"',
        'slider "Resize the message box"',
      ],
    });
  });

  it("pins the panel after the conversation failed", async () => {
    snapshot = snapshotOf(session("saved", { status: "failed", error: "The agent stopped unexpectedly." }));
    const ui = renderPanel();

    expect(
      await settled(ui, () => {
        expect(ui.getByRole("button", { name: "Reconnect to conversation" })).toBeInTheDocument();
        expect(ui.getByTestId("acp-banner-session")).toBeInTheDocument();
      }),
    ).toEqual({
      testIds: [
        "acp-agent-setup",
        "acp-assistant-header",
        "acp-banner-session",
        "acp-composer-controls",
        "acp-history-picker",
        "acp-mcp-servers",
        "acp-mode-picker",
        "acp-new-conversation",
        "acp-quick-start",
        "acp-reconnect",
        "acp-reconnect-action",
        "acp-usage-report",
        "ai-chat-float",
        "ai-composer-controls-left",
        "ai-composer-controls-right",
        "ai-composer-file-input",
        "ai-composer-highlight",
        "ai-composer-input",
        "ai-composer-resize",
        "assistant-header-actions",
        "assistant-home",
        "assistant-home-chips",
        "assistant-home-shelf",
        "assistant-model-picker",
        "assistant-model-status",
        "composer-attach",
        "composer-strip",
        "composer-strip-folder",
      ],
      tours: ["ai-assistant"],
      roles: [
        "alert",
        'button "New conversation"',
        'button "Chat history"',
        'button "Float the assistant"',
        'button "Usage report"',
        'button "Assistant MCP settings"',
        'button "Agent setup"',
        'button "Reconnect to conversation"',
        ...QUICK_STARTS,
        'button "Approval mode. Agent default"',
        'button "Attach files"',
        'button "Send"',
        'combobox "Message Research CLI"',
        'combobox "AI model"',
        'group "Project folder and branch"',
        'heading "What would you like to do today?"',
        'region "CLI agent assistant"',
        'slider "Resize the message box"',
        "status",
      ],
    });
  });
});
