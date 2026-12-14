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
  acpCatalog: vi.fn(), acpSessions: vi.fn(), acpSessionPage: vi.fn(), acpSnapshot: vi.fn(), acpEvents: vi.fn(),
  acpStart: vi.fn(), acpAuthenticate: vi.fn(), acpDisconnect: vi.fn(), acpReconnect: vi.fn(),
  acpSetModel: vi.fn(), acpPrompt: vi.fn(), acpPermission: vi.fn(), acpCancel: vi.fn(), acpCancelStart: vi.fn(),
  onAcpEvent: vi.fn(), onAcpResync: vi.fn(),
  onAcpSession: vi.fn(async () => () => {}), onAcpBufferRequest: vi.fn(async () => () => {}),
}));
vi.mock("@/lib/skills", async (original) => ({
  ...await original<typeof import("@/lib/skills")>(),
  useSkills: () => ({
    data: [
      {
        id: "fixture-skill",
        name: "Fixture skill",
        description: "A skill the fixture offers.",
        instructions: "",
        dir: "/skills/fixture-skill",
        files: [],
        allowedTools: [],
        tier: "native",
        phase: "research",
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
  acpAuthenticate, acpCancel, acpCancelStart, acpCatalog, acpDisconnect, acpEvents, acpPermission, acpPrompt,
  acpReconnect, acpSessionPage, acpSessions, acpSetModel, acpSnapshot, acpStart, onAcpEvent, onAcpResync,
  type AcpEvent, type AcpPermission, type AcpSnapshot,
} from "@/lib/acp";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { APP_ERROR_PREFIX } from "@/lib/app-error";
import { useAcpAgentMemory } from "@/store/acp-agent-memory";
import { acpComposerId, useAcpSessionsStore } from "@/store/acp-sessions";
import { useComposerDrafts } from "@/store/composer-drafts";
import { useAgentHandoffStore } from "@/store/agent-handoff";
import { useSettingsStore } from "@/store/settings";
import { SaveFlushError, useFilesStore } from "@/store/files";
import { agent, chooseHeaderAction, deferred, event, pickInModelPicker, session } from "./tests/ui-fixtures";
import { AcpWorkspaceAssistant } from "./AcpWorkspaceAssistant";
import { useFolderAccessStore } from "@/store/folder-access";

function render(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderWithoutProviders(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

let snapshots: Record<string, AcpSnapshot>;
let history: Record<string, AcpEvent[]>;
let emit: (value: AcpEvent) => void;
const stopEvents = vi.fn();
const stopResync = vi.fn();

beforeEach(() => {
  useAcpAgentMemory.setState({ controls: {}, chosen: {} });
  vi.resetAllMocks();
  snapshots = { saved: { session: session(), permissions: [] } };
  history = { saved: [] };
  emit = () => { throw new Error("The native event listener is not attached"); };
  useAcpSessionsStore.setState({ catalog: [], sessions: {}, events: {}, permissions: {}, activeByProject: { paper: "saved" }, composers: {}, errors: {}, sessionErrors: {}, starting: {}, queues: {} });
  useComposerDrafts.setState({ drafts: {} });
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
  vi.mocked(onAcpEvent).mockImplementation(async (listener) => { emit = listener; return stopEvents; });
  vi.mocked(onAcpResync).mockResolvedValue(stopResync);
  vi.mocked(acpDisconnect).mockResolvedValue();
});
afterEach(async () => {
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 0));
});
afterAll(restore);

function typeMessage(input: HTMLElement, value: string) {
  fireEvent.focusIn(input);
  fireEvent.change(input, { target: { value } });
  fireEvent.keyUp(input, { key: "a" });
}

async function publish(...events: AcpEvent[]) {
  act(() => { for (const value of events) emit(value); });
  await waitFor(() => expect(useAcpSessionsStore.getState().events[events[0].sessionId]?.at(-1)?.sequence).toBe(events.at(-1)?.sequence));
}

function permission(overrides: Partial<AcpPermission> = {}): AcpPermission {
  return { id: "request", sessionId: "saved", turnId: "turn", title: "Read the linked evidence?", toolCallId: "tool", options: [{ optionId: "allow-once", name: "Allow once", kind: "allow_once" }], expiresAt: Date.now() + 60_000, ...overrides };
}

function trigger(ui: ReturnType<typeof render>) {
  return ui.getByTestId("assistant-model-picker");
}

describe("ACP assistant acceptance", () => {
  it("says external agents need a trusted folder before the user picks one", async () => {
    useFolderAccessStore.getState().reset("paper");
    useFolderAccessStore.setState({
      loaded: true,
      trust: { trusted: false, source: null, parent: null, repository: null },
    });
    snapshots = {};
    useAcpSessionsStore.setState({ activeByProject: {} });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const notice = await ui.findByTestId("trust-required-notice");
    expect(notice).toHaveTextContent("Trust this folder to use CLI agents.");
    expect(within(notice).getByRole("button", { name: "Trust this folder" })).toBeInTheDocument();
    act(() => useFolderAccessStore.getState().reset(null));
  });

  it("reopens persisted messages, loads older activity, and retains unknown usage without inventing token totals", async () => {
    history.saved = [
      event(1, "user_message", { text: "Compare the source methods" }),
      ...Array.from({ length: 300 }, (_, index) => event(index + 2, "usage_update", { used: 900, size: 8000, inputTokens: null, outputTokens: null })),
      event(302, "agent_message_chunk", { content: { type: "text", text: "The saved methods comparison." } }),
      event(303, "turn_complete", { stopReason: "end_turn" }),
    ];
    snapshots.saved = { session: session("saved", { status: "disconnected", lastSequence: 303 }), permissions: [] };
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    expect(await ui.findByText("The saved methods comparison.", undefined, { timeout: 10_000 })).toBeInTheDocument();
    expect(acpEvents).toHaveBeenCalledWith("paper", "saved", 3);
    expect(ui.queryByText("Compare the source methods")).not.toBeInTheDocument();
    const earlier = ui.getByRole("button", { name: "Load earlier activity" });
    expect(earlier).toHaveClass("text-xs");
    fireEvent.click(earlier);
    expect(await ui.findByText("Compare the source methods", undefined, { timeout: 10_000 })).toBeInTheDocument();
    expect(acpEvents).toHaveBeenLastCalledWith("paper", "saved", 0, 3);
    expect(ui.queryByRole("button", { name: "Load earlier activity" })).not.toBeInTheDocument();
    expect(useAcpSessionsStore.getState().events.saved).toHaveLength(303);
    expect(useAcpSessionsStore.getState().events.saved[1].data).toMatchObject({ inputTokens: null, outputTokens: null });
    expect(ui.container).not.toHaveTextContent("900 tokens");
    expect(ui.container).not.toHaveTextContent("0 tokens");
    ui.unmount();
    expect(stopEvents).toHaveBeenCalledOnce();
    expect(stopResync).toHaveBeenCalledOnce();
    const reopened = render(<AcpWorkspaceAssistant projectId="paper" />);
    expect(await reopened.findByText("The saved methods comparison.", undefined, { timeout: 10_000 })).toBeInTheDocument();
    await waitFor(() => expect(onAcpEvent).toHaveBeenCalledTimes(2), { timeout: 10_000 });
    expect(reopened.getAllByText("The saved methods comparison.")).toHaveLength(1);
    expect(useAcpSessionsStore.getState().events.saved).toHaveLength(303);
    expect(acpStart).not.toHaveBeenCalled();
  }, 20_000);

  it("shows the usage ring before the paperclip once the agent has reported usage, and not before", async () => {
    history.saved = [
      event(1, "user_message", { text: "Compare the source methods" }),
      event(2, "agent_message_chunk", { content: { type: "text", text: "The saved methods comparison." } }),
      event(3, "turn_complete", { stopReason: "end_turn" }),
    ];
    snapshots.saved = { session: session("saved", { lastSequence: 3 }), permissions: [] };
    const bare = render(<AcpWorkspaceAssistant projectId="paper" />);
    expect(await bare.findByText("The saved methods comparison.")).toBeInTheDocument();
    expect(bare.queryByRole("button", { name: enAi.usage.ariaLabel })).toBeNull();
    bare.unmount();

    useAcpSessionsStore.setState({ sessions: {}, events: {} });
    snapshots.saved = {
      session: session("saved", { lastSequence: 3, usage: { contextUsed: 6000, contextSize: 8000 } }),
      permissions: [],
    };
    const reported = render(<AcpWorkspaceAssistant projectId="paper" />);
    expect(await reported.findByText("The saved methods comparison.")).toBeInTheDocument();
    const ring = await reported.findByRole("button", { name: enAi.usage.ariaLabel });
    expect(ring.querySelector('[data-testid="ai-context-ring"]')).toHaveAttribute("data-tone", "warning");
    const right = reported.getByTestId("ai-composer-controls-right");
    expect(within(right).getAllByRole("button")[0]).toBe(ring);
  });

  it("starts the chosen CLI from the header, exposes authentication errors, and reconnects only after disconnect finishes", async () => {
    useAcpSessionsStore.setState({ activeByProject: {} });
    snapshots = {};
    const required = session("new", { status: "auth_required", authMethods: [{ id: "browser-login", name: "Sign in in browser", description: null }] });
    vi.mocked(acpStart).mockRejectedValueOnce(new Error("The agent executable is missing.")).mockResolvedValueOnce({ session: required, permissions: [] });
    vi.mocked(acpAuthenticate).mockRejectedValueOnce(new Error("Complete sign-in in the CLI."));
    const disconnect = deferred<void>();
    vi.mocked(acpDisconnect).mockReturnValueOnce(disconnect.promise);
    vi.mocked(acpReconnect).mockResolvedValue({ session: session("new"), permissions: [] });
    vi.mocked(acpSetModel).mockImplementation(async (_project, id, modelId) => ({ session: { ...session(id), controls: { ...session(id).controls, modelId } }, permissions: [] }));
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(trigger(ui)).toHaveTextContent("Research CLI"));
    const start = ui.getByRole("button", { name: "New conversation" });
    await waitFor(() => expect(start).toBeEnabled());
    fireEvent.click(start);
    expect(await ui.findByTestId("acp-banner-error")).toHaveTextContent("The agent executable is missing.");
    expect(ui.getByTestId("ai-composer-input")).toHaveAttribute("placeholder", enAi.composer.placeholderNewThread);
    expect(acpPrompt).not.toHaveBeenCalled();
    fireEvent.click(ui.getByRole("button", { name: "New conversation" }));
    fireEvent.click(await ui.findByRole("button", { name: "Sign in in browser" }));
    expect(await ui.findByTestId("acp-banner-error")).toHaveTextContent("Complete sign-in in the CLI.");
    expect(acpAuthenticate).toHaveBeenCalledExactlyOnceWith("paper", "new", "browser-login");
    expect(trigger(ui)).toHaveAttribute("data-acp-status", "attention");
    fireEvent.click(ui.getByRole("button", { name: "Reconnect after sign-in" }));
    expect(acpDisconnect).toHaveBeenCalledExactlyOnceWith("paper", "new");
    expect(acpReconnect).not.toHaveBeenCalled();
    expect(ui.getByRole("button", { name: "Reconnect after sign-in" })).toBeDisabled();
    await act(async () => disconnect.resolve());
    await waitFor(() => expect(trigger(ui)).toHaveAttribute("data-acp-status", "ready"));
    expect(acpReconnect).toHaveBeenCalledExactlyOnceWith("paper", "new");
    expect(ui.queryByTestId("acp-banner-error")).not.toBeInTheDocument();
    await pickInModelPicker("agent-fixture", "acp-model-chosen");
    await waitFor(() => expect(trigger(ui)).toHaveTextContent("Chosen model"));
    expect(acpSetModel).toHaveBeenCalledExactlyOnceWith("paper", "new", "chosen");
    expect(vi.mocked(acpStart).mock.calls).toEqual([["paper", "fixture"], ["paper", "fixture"]]);
  });

  it("renders streamed reasoning and tool results in one fold, and keeps a rejected permission available for retry", async () => {
    vi.mocked(acpPrompt).mockImplementation(async (_project, _id, input) => {
      const accepted = event(1, "user_message", { text: input.text });
      history.saved = [accepted];
      snapshots.saved = { session: session("saved", { status: "running", lastSequence: 1 }), permissions: [] };
      emit(accepted);
      return snapshots.saved;
    });
    const pending = deferred<void>();
    vi.mocked(acpPermission).mockReturnValueOnce(pending.promise).mockResolvedValue();
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(acpEvents).toHaveBeenCalledWith("paper", "saved", 0));
    typeMessage(ui.getByTestId("ai-composer-input"), "Check the linked evidence");
    fireEvent.click(ui.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(ui.getByRole("button", { name: "Stop" })).toBeEnabled());
    expect(acpPrompt).toHaveBeenCalledExactlyOnceWith("paper", "saved", {
      text: "Check the linked evidence", images: [], files: [], selections: [], skillId: null,
    });
    const request = permission();
    await publish(
      event(2, "agent_thought_chunk", { content: { type: "text", text: "I will compare the sample sizes." } }),
      event(3, "tool_call", { toolCallId: "tool", title: "Read linked evidence", status: "in_progress" }),
      event(4, "permission", { ...request }),
    );
    const approval = await ui.findByRole("group", { name: enAi.approvalRow.kind.permission });
    expect(approval).toHaveTextContent("Read the linked evidence?");
    expect(ui.getByTestId("ai-composer-input")).toHaveAttribute("placeholder", enAi.composer.approvalPending);
    fireEvent.click(within(approval).getByTestId("approval-approve"));
    expect(within(approval).getByTestId("approval-approve")).toBeDisabled();
    expect(within(approval).getByRole("button", { name: enAi.approvalRow.more })).toBeDisabled();
    await act(async () => pending.reject(new Error("Permission response could not be sent.")));
    expect(within(approval).getByRole("alert")).toHaveTextContent("Permission response could not be sent.");
    fireEvent.click(within(approval).getByTestId("approval-approve"));
    await waitFor(() => expect(acpPermission).toHaveBeenCalledTimes(2));
    expect(acpPermission).toHaveBeenLastCalledWith("paper", "saved", "request", "allow-once");
    snapshots.saved = { session: session("saved", { status: "ready", lastSequence: 8 }), permissions: [] };
    await publish(
      event(5, "permission_resolved", { id: "request", optionId: "allow-once", outcome: "selected" }),
      event(6, "tool_call_update", { toolCallId: "tool", status: "completed", content: [{ type: "content", content: { type: "text", text: "Both sources used 120 participants." } }] }),
      event(7, "agent_message_chunk", { content: { type: "text", text: "The sample sizes match." } }),
      event(8, "turn_complete", { stopReason: "end_turn" }),
    );
    expect(await ui.findByText("The sample sizes match.")).toBeInTheDocument();
    expect(ui.queryByTestId("approval-strip")).not.toBeInTheDocument();
    const folds = ui.getAllByTestId("worked-steps-toggle");
    expect(folds).toHaveLength(1);
    fireEvent.click(folds[0]);
    fireEvent.click(ui.getByRole("button", { name: "Used 1 tool" }));
    const reasoning = ui.container.querySelector<HTMLElement>("[data-reasoning-block]");
    if (!reasoning) throw new Error("The reasoning row is missing.");
    fireEvent.click(within(reasoning).getByRole("button"));
    expect(await ui.findByText("I will compare the sample sizes.")).toBeInTheDocument();
    fireEvent.click(ui.getByRole("button", { name: /Read linked evidence/ }));
    expect(ui.getByText("Both sources used 120 participants.")).toBeInTheDocument();
    expect(ui.getByTestId("ai-composer-input")).toHaveValue("");
  });

  it("retries a failed stop, catches up to cancellation, and offers reconnect on the status line", async () => {
    history.saved = [event(1, "user_message", { text: "Review these results" }), event(2, "agent_message_chunk", { content: { type: "text", text: "The first result needs a larger sample." } })];
    snapshots.saved = { session: session("saved", { status: "running", lastSequence: 2 }), permissions: [] };
    vi.mocked(acpCancel).mockRejectedValueOnce(new Error("The agent could not be stopped yet.")).mockImplementationOnce(async () => {
      history.saved.push(event(3, "turn_complete", { stopReason: "cancelled" }));
      snapshots.saved = { session: session("saved", { status: "cancelled", lastSequence: 3 }), permissions: [] };
    });
    vi.mocked(acpReconnect).mockRejectedValueOnce(new Error("The executable is temporarily unavailable.")).mockResolvedValueOnce({ session: session("saved", { lastSequence: 3 }), permissions: [] });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await ui.findByText("The first result needs a larger sample.");
    expect(ui.getByTestId("ai-composer-input")).toHaveAttribute("placeholder", enAi.acp.composerPlaceholderRunning);
    fireEvent.click(ui.getByRole("button", { name: "Stop" }));
    expect(await ui.findByTestId("acp-banner-error")).toHaveTextContent("The agent could not be stopped yet.");
    fireEvent.click(await ui.findByRole("button", { name: "Stop" }));
    const reconnect = await ui.findByTestId("acp-reconnect-action");
    expect(ui.getByTestId("acp-reconnect")).toHaveTextContent("Research CLI · cancelled");
    expect(acpCancel).toHaveBeenCalledTimes(2);
    expect(acpCancel).toHaveBeenLastCalledWith("paper", "saved");
    expect(acpEvents).toHaveBeenLastCalledWith("paper", "saved", 2);
    expect(ui.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();
    expect(ui.getByText("The first result needs a larger sample.")).toBeInTheDocument();
    fireEvent.click(reconnect);
    expect(await ui.findByTestId("acp-banner-error")).toHaveTextContent("The executable is temporarily unavailable.");
    fireEvent.click(ui.getByTestId("acp-reconnect-action"));
    await waitFor(() => expect(trigger(ui)).toHaveAttribute("data-acp-status", "ready"));
    expect(acpReconnect).toHaveBeenLastCalledWith("paper", "saved");
    expect(ui.queryByTestId("acp-banner-error")).not.toBeInTheDocument();
    expect(ui.queryByTestId("acp-reconnect")).not.toBeInTheDocument();
    expect(ui.getByText("The first result needs a larger sample.")).toBeInTheDocument();
  });

  it("defaults to a ready agent, keeps the chosen agent across remounts, and offers the bridge install for the rest", async () => {
    useAcpSessionsStore.setState({ activeByProject: {} });
    snapshots = {};
    const missing = agent("claude", {
      definition: { ...agent().definition, id: "claude", name: "Claude Code", builtin: true },
      installed: false, executable: null, managed: false, canInstall: true,
      cli: { command: "claude", displayName: "Claude Code", path: "/home/researcher/.local/bin/claude", version: "2.1.258", signInCommand: "claude auth login" },
    });
    vi.mocked(acpCatalog).mockResolvedValue([missing, agent()]);
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(trigger(ui)).toHaveTextContent("Research CLI"));
    await waitFor(() => expect(ui.getByRole("button", { name: "New conversation" })).toBeEnabled());
    expect(useAcpSessionsStore.getState().composers.paper?.agentId).toBe("fixture");
    await pickInModelPicker("agent-claude", "acp-picker-install-claude");
    act(() => useAcpSessionsStore.getState().setComposer("paper", { agentId: "claude" }));
    await waitFor(() => expect(trigger(ui)).toHaveTextContent("Claude Code"));
    expect(ui.getByRole("button", { name: "New conversation" })).toBeDisabled();
    expect(await ui.findByTestId("acp-bridge-card-claude")).toHaveTextContent(
      "Claude Code 2.1.258 found at /home/researcher/.local/bin/claude",
    );
    expect(ui.container).not.toHaveTextContent("not installed");
    ui.unmount();
    const reopened = render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(trigger(reopened)).toHaveTextContent("Claude Code"));
  });

  it("starts a conversation from the new-thread state with the first message and shows the status on the picker", async () => {
    useAcpSessionsStore.setState({ activeByProject: {} });
    snapshots = {};
    vi.mocked(acpStart).mockResolvedValueOnce({ session: session("new"), permissions: [] });
    vi.mocked(acpPrompt).mockResolvedValue({ session: session("new", { status: "running", lastSequence: 1 }), permissions: [] });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    expect(await ui.findByTestId("assistant-home")).toHaveTextContent("What would you like to do today?");
    expect(ui.getByTestId("assistant-home-card-fixture-skill")).toBeInTheDocument();
    await waitFor(() => expect(ui.getAllByTestId("acp-quick-start")[0]).toHaveTextContent("Literature sweep"));
    expect(ui.queryByTestId("acp-start-conversation")).not.toBeInTheDocument();
    expect(ui.queryByTestId("agent-picker-row")).not.toBeInTheDocument();
    expect(ui.queryByTestId("acp-session-status")).not.toBeInTheDocument();
    await waitFor(() => expect(trigger(ui)).toHaveAttribute("data-acp-status", "idle"));
    expect(trigger(ui)).toHaveAttribute("data-runtime", "acp");
    const composer = ui.getByTestId("ai-composer-input");
    expect(composer).toHaveAttribute("placeholder", enAi.composer.placeholderNewThread);
    expect(composer).toHaveAccessibleName("Message Research CLI");
    typeMessage(composer, "Summarise the related work");
    fireEvent.click(ui.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(acpStart).toHaveBeenCalledExactlyOnceWith("paper", "fixture"));
    await waitFor(() => expect(acpPrompt).toHaveBeenCalledExactlyOnceWith("paper", "new", {
      text: "Summarise the related work", images: [], files: [], selections: [], skillId: null,
    }));
    expect(composer).toHaveValue("");
  });

  it("shows a new thread for another agent picked in the picker and starts it on send", async () => {
    const other = agent("other", {
      definition: { ...agent().definition, id: "other", name: "Other CLI" },
    });
    vi.mocked(acpCatalog).mockResolvedValue([agent(), other]);
    history.saved = [event(1, "user_message", { text: "Old question" }), event(2, "turn_complete", { stopReason: "end_turn" })];
    snapshots.saved = { session: session("saved", { lastSequence: 2 }), permissions: [] };
    const switched = session("switched", {
      agentId: "other",
      controls: { modelId: "codex-spark", modelConfigId: null, models: [{ modelId: "codex-spark", name: "Codex Spark" }] },
    });
    vi.mocked(acpStart).mockResolvedValue({ session: switched, permissions: [] });
    vi.mocked(acpPrompt).mockResolvedValue({ session: { ...switched, status: "running" }, permissions: [] });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    expect(await ui.findByText("Old question")).toBeInTheDocument();
    await waitFor(() => expect(trigger(ui)).toHaveAttribute("data-acp-status", "ready"));
    typeMessage(ui.getByTestId("ai-composer-input"), "Carry this over");

    await pickInModelPicker("agent-other", "ai-model-option-acp:other-default");

    await waitFor(() => expect(trigger(ui)).toHaveTextContent("Other CLI"));
    expect(ui.queryByText("Old question")).not.toBeInTheDocument();
    expect(ui.getByTestId("ai-composer-input")).toHaveValue("Carry this over");
    expect(acpDisconnect).not.toHaveBeenCalled();
    expect(acpStart).not.toHaveBeenCalled();
    fireEvent.click(ui.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(acpStart).toHaveBeenCalledExactlyOnceWith("paper", "other"));
    expect(acpDisconnect).toHaveBeenCalledExactlyOnceWith("paper", "saved");
    await waitFor(() => expect(useAcpSessionsStore.getState().activeByProject.paper).toBe("switched"));
    await waitFor(() => expect(trigger(ui)).toHaveTextContent("Codex Spark"));
    expect(acpSetModel).not.toHaveBeenCalled();
  });

  it("hides the open conversation behind an agent that is not installed yet, without starting anything", async () => {
    const missing = agent("missing", {
      definition: { ...agent().definition, id: "missing", name: "Missing CLI" },
      installed: false,
      executable: null,
    });
    vi.mocked(acpCatalog).mockResolvedValue([agent(), missing]);
    history.saved = [event(1, "user_message", { text: "Old question" })];
    snapshots.saved = { session: session("saved", { lastSequence: 1 }), permissions: [] };
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    expect(await ui.findByText("Old question")).toBeInTheDocument();

    act(() => useAcpSessionsStore.getState().setComposer("paper", { agentId: "missing" }));

    await waitFor(() => expect(trigger(ui)).toHaveTextContent("Missing CLI"));
    expect(ui.queryByText("Old question")).not.toBeInTheDocument();
    expect(await ui.findByTestId("acp-readiness-card")).toBeInTheDocument();
    expect(acpStart).not.toHaveBeenCalled();
    expect(acpDisconnect).not.toHaveBeenCalled();
    expect(useAcpSessionsStore.getState().activeByProject.paper).toBe("saved");
    expect(ui.getByRole("button", { name: "New conversation" })).toBeDisabled();
  });

  it("shows the starting row while a conversation opens from the header", async () => {
    useAcpSessionsStore.setState({ activeByProject: {} });
    snapshots = {};
    const pending = deferred<AcpSnapshot>();
    vi.mocked(acpStart).mockReturnValueOnce(pending.promise);
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(ui.getByRole("button", { name: "New conversation" })).toBeEnabled());
    expect(ui.queryByTestId("acp-connecting")).not.toBeInTheDocument();

    fireEvent.click(ui.getByRole("button", { name: "New conversation" }));

    const connecting = await ui.findByTestId("acp-connecting");
    expect(connecting).toHaveTextContent("Starting Research CLI");
    expect(connecting).toHaveAttribute("data-live-activity");
    expect(ui.queryByTestId("assistant-home")).not.toBeInTheDocument();

    await act(async () => {
      pending.resolve({ session: session("new"), permissions: [] });
    });
    await waitFor(() => expect(ui.queryByTestId("acp-connecting")).not.toBeInTheDocument());
    expect(trigger(ui)).toHaveAttribute("data-acp-status", "ready");
    expect(ui.getByTestId("assistant-home")).toHaveTextContent("What would you like to do today?");
    expect(ui.getByTestId("assistant-home")).not.toHaveTextContent("ready in this project");
  });

  it("goes back quietly when a start from the header is cancelled", async () => {
    useAcpSessionsStore.setState({ activeByProject: {} });
    snapshots = {};
    const pending = deferred<AcpSnapshot>();
    vi.mocked(acpStart).mockReturnValueOnce(pending.promise);
    vi.mocked(acpCancelStart).mockImplementation(async () => {
      pending.reject(`${APP_ERROR_PREFIX}${JSON.stringify({ code: "acp.start.cancelled", params: {}, detail: null })}`);
      return true;
    });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(ui.getByRole("button", { name: "New conversation" })).toBeEnabled());
    fireEvent.click(ui.getByRole("button", { name: "New conversation" }));

    const starting = await ui.findByTestId("acp-starting");
    fireEvent.click(within(starting).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(ui.queryByTestId("acp-starting")).not.toBeInTheDocument());
    expect(acpCancelStart).toHaveBeenCalledExactlyOnceWith("paper");
    expect(ui.queryByTestId("acp-banner-error")).toBeNull();
    expect(ui.getByTestId("assistant-home")).toBeInTheDocument();
  });

  it("saves the open file before the agent reads it, and holds the prompt when saving fails", async () => {
    const initialFiles = useFilesStore.getState();
    const prepareExternalMutation = vi.fn(async () => 1);
    useFilesStore.setState({ projectId: "paper", prepareExternalMutation });
    try {
      vi.mocked(acpPrompt).mockResolvedValue(snapshots.saved);
      const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
      await waitFor(() => expect(acpEvents).toHaveBeenCalledWith("paper", "saved", 0));
      typeMessage(ui.getByTestId("ai-composer-input"), "Fix the introduction");
      fireEvent.click(ui.getByRole("button", { name: "Send" }));
      await waitFor(() => expect(acpPrompt).toHaveBeenCalledOnce());
      expect(prepareExternalMutation).toHaveBeenCalledWith("paper");
      expect(prepareExternalMutation.mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(acpPrompt).mock.invocationCallOrder[0],
      );

      prepareExternalMutation.mockRejectedValueOnce(
        new SaveFlushError([{ path: "main.tex", reason: "disk full" }]),
      );
      typeMessage(ui.getByTestId("ai-composer-input"), "Try again");
      fireEvent.click(ui.getByRole("button", { name: "Send" }));
      await waitFor(() => expect(prepareExternalMutation).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(ui.getByRole("button", { name: "Send" })).toBeEnabled());
      expect(acpPrompt).toHaveBeenCalledOnce();
      expect(ui.getByTestId("ai-composer-input")).toHaveValue("Try again");
    } finally {
      useFilesStore.setState({
        projectId: initialFiles.projectId,
        prepareExternalMutation: initialFiles.prepareExternalMutation,
      });
    }
  });

  it("keeps the composer draft when the panel unmounts", async () => {
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(acpEvents).toHaveBeenCalledWith("paper", "saved", 0));
    typeMessage(ui.getByTestId("ai-composer-input"), "Half written question");
    expect(useComposerDrafts.getState().drafts[acpComposerId("paper", "fixture", "saved")]?.text).toBe("Half written question");
    ui.unmount();
    const reopened = render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(reopened.getByTestId("ai-composer-input")).toHaveValue("Half written question"));
  });

  it("lists saved conversations in the history dialog without delegated runs", async () => {
    snapshots = {
      saved: { session: session(), permissions: [] },
      "task-run": { session: session("task-run", { taskId: "task-9", title: "Task conversation" }), permissions: [] },
      "child-run": { session: session("child-run", { parentSessionId: "chat-1", title: "Delegated conversation" }), permissions: [] },
    };
    history["task-run"] = [];
    history["child-run"] = [];
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(acpEvents).toHaveBeenCalledWith("paper", "saved", 0));
    await waitFor(() => expect(ui.getByRole("button", { name: "Chat history" })).toBeEnabled());
    fireEvent.click(ui.getByRole("button", { name: "Chat history" }));
    const dialog = await ui.findByTestId("history-dialog");
    await waitFor(() => expect(within(dialog).getAllByTestId("history-row")).toHaveLength(1));
    expect(within(dialog).getByTestId("history-row")).toHaveTextContent("Conversation saved");
    expect(within(dialog).getByTestId("history-row")).toHaveTextContent("Research CLI");
  });

  it("opens a saved conversation from the history dialog after disconnecting the current one", async () => {
    snapshots.other = { session: session("other", { status: "disconnected", title: "Earlier review" }), permissions: [] };
    history.other = [];
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(acpEvents).toHaveBeenCalledWith("paper", "saved", 0));
    fireEvent.click(ui.getByRole("button", { name: "Chat history" }));
    const dialog = await ui.findByTestId("history-dialog");
    fireEvent.click(await within(dialog).findByRole("button", { name: "Earlier review" }));
    await waitFor(() => expect(acpDisconnect).toHaveBeenCalledExactlyOnceWith("paper", "saved"));
    await waitFor(() => expect(useAcpSessionsStore.getState().activeByProject.paper).toBe("other"));
    expect(acpEvents).toHaveBeenLastCalledWith("paper", "other", 0);
  });

  it("does not offer reconnect for a delegated child conversation", async () => {
    history.saved = [event(1, "user_message", { text: "Delegated work" })];
    snapshots.saved = { session: session("saved", { status: "failed", parentSessionId: "chat-1", lastSequence: 1 }), permissions: [] };
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    expect(await ui.findByTestId("acp-no-resume")).toHaveTextContent("This conversation belongs to a delegated agent run.");
    expect(ui.queryByTestId("acp-reconnect-action")).not.toBeInTheDocument();
  });

  it("says when a plain conversation without messages cannot be resumed", async () => {
    snapshots.saved = { session: session("saved", { status: "disconnected", capabilities: { ...session().capabilities, loadSession: false } }), permissions: [] };
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    expect(await ui.findByTestId("acp-no-resume")).toHaveTextContent(enAi.acp.noResume);
  });

  it("re-enables the composer when a stop leaves the agent connected", async () => {
    history.saved = [event(1, "user_message", { text: "Review these results" }), event(2, "agent_message_chunk", { content: { type: "text", text: "Reading." } })];
    snapshots.saved = { session: session("saved", { status: "running", lastSequence: 2 }), permissions: [] };
    vi.mocked(acpCancel).mockImplementation(async () => {
      history.saved.push(event(3, "turn_complete", { stopReason: "cancelled" }));
      snapshots.saved = { session: session("saved", { status: "ready", lastSequence: 3 }), permissions: [] };
    });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(ui.getByRole("button", { name: "Stop" })).toBeEnabled());
    fireEvent.click(ui.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(trigger(ui)).toHaveAttribute("data-acp-status", "ready"));
    expect(ui.queryByTestId("acp-reconnect")).not.toBeInTheDocument();
    expect(acpReconnect).not.toHaveBeenCalled();
  });

  it("opens agent setup in settings from the header's More menu", async () => {
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(acpEvents).toHaveBeenCalledWith("paper", "saved", 0));
    expect(ui.queryByRole("button", { name: "Configure CLI agents" })).not.toBeInTheDocument();
    await chooseHeaderAction("Agent setup");
    const settings = useSettingsStore.getState();
    expect(settings.settingsOpen).toBe(true);
    expect(settings.settingsInitialSection).toBe("ai");
    expect(settings.settingsScrollTarget).toBe("ai-agents");
    act(() => useSettingsStore.getState().setSettingsOpen(false));
  });

  it("shows a saved conversation's coded error as a sentence, and an older plain one as written", async () => {
    const coded = `${APP_ERROR_PREFIX}${JSON.stringify({
      code: "acp.session.no_reply_with_output",
      params: { output: "panic: boom" },
      detail: null,
    })}`;
    snapshots.saved = { session: session("saved", { status: "disconnected", error: coded }), permissions: [] };
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const banner = await ui.findByTestId("acp-banner-session");
    expect(banner).toHaveTextContent("The agent disconnected before replying. Last output from the agent: panic: boom");
    expect(banner).not.toHaveTextContent(APP_ERROR_PREFIX);
    cleanup();

    useAcpSessionsStore.setState({ sessions: {}, errors: {} });
    snapshots.saved = { session: session("saved", { status: "disconnected", error: "The agent disconnected." }), permissions: [] };
    const plain = render(<AcpWorkspaceAssistant projectId="paper" />);
    expect(await plain.findByTestId("acp-banner-session")).toHaveTextContent("The agent disconnected.");
  });

  it("does not offer expired approvals or reconnect a task conversation outside the task lifecycle", async () => {
    snapshots.saved = { session: session("saved", { status: "failed", taskId: "task-42" }), permissions: [permission({ expiresAt: Date.now() - 1000 })] };
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    expect(await ui.findByText("Open the research task to resume this work.")).toBeInTheDocument();
    expect(ui.queryByTestId("approval-strip")).not.toBeInTheDocument();
    expect(ui.getByTestId("ai-composer-input")).not.toHaveAttribute("placeholder", enAi.composer.approvalPending);
    expect(ui.queryByTestId("acp-reconnect-action")).not.toBeInTheDocument();
    expect(acpPermission).not.toHaveBeenCalled();
    expect(acpReconnect).not.toHaveBeenCalled();
  });

  it("offers the CLI sign-in instead of repeating an expired login", async () => {
    const detail = "Internal error: Failed to authenticate: OAuth session expired and could not be refreshed";
    vi.mocked(acpPrompt).mockImplementation(async (_project, _id, input) => {
      const accepted = event(1, "user_message", { text: input.text });
      history.saved = [
        accepted,
        event(2, "agent_message_chunk", { content: { type: "text", text: "Failed to authenticate: OAuth session expired and could not be refreshed" } }),
        event(3, "turn_complete", { stopReason: "error", error: detail }),
      ];
      snapshots.saved = { session: session("saved", { status: "auth_required", lastSequence: 3, error: detail }), permissions: [] };
      emit(accepted);
      throw new Error(detail);
    });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(acpEvents).toHaveBeenCalledWith("paper", "saved", 0));
    typeMessage(ui.getByTestId("ai-composer-input"), "Hello");
    fireEvent.click(ui.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(ui.getByText("Run research-fixture login")).toBeInTheDocument());
    expect(ui.getByRole("button", { name: "Reconnect after sign-in" })).toBeInTheDocument();
    expect(ui.queryByTestId("acp-banner-session")).not.toBeInTheDocument();
    expect(ui.queryByTestId("acp-banner-session-error")).not.toBeInTheDocument();
  });

  it("gives the message back when the turn was stopped before the prompt reached the agent", async () => {
    vi.mocked(acpPrompt).mockImplementation(async (_project, _id, input) => {
      history.saved = [
        event(1, "user_message", { text: input.text }),
        event(2, "turn_complete", { stopReason: "cancelled", promptDropped: true }),
      ];
      snapshots.saved = { session: session("saved", { status: "ready", lastSequence: 2 }), permissions: [] };
      return snapshots.saved;
    });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(acpEvents).toHaveBeenCalledWith("paper", "saved", 0));
    typeMessage(ui.getByTestId("ai-composer-input"), "Check the appendix");
    fireEvent.click(ui.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(acpPrompt).toHaveBeenCalledOnce());
    await waitFor(() => expect(ui.getByTestId("ai-composer-input")).toHaveValue("Check the appendix"));
  });
});

describe("hand-offs from elsewhere in the app", () => {
  const drafted = () => Object.values(useComposerDrafts.getState().drafts).map((draft) => draft.text);

  it("puts a hand-off for the CLI assistant in its composer", async () => {
    useAgentHandoffStore.setState({ pendingPrompt: "Fix the compile error", autoSend: false, pendingImages: [], target: "acp" });
    render(<AcpWorkspaceAssistant projectId="paper" acceptsHandoff />);
    await waitFor(() => expect(useAgentHandoffStore.getState().pendingPrompt).toBeNull());
    expect(drafted()).toContain("Fix the compile error");
    expect(acpPrompt).not.toHaveBeenCalled();
  });

  it("sends an auto-send hand-off to the ready conversation", async () => {
    vi.mocked(acpPrompt).mockResolvedValue({ session: session("saved", { status: "running" }), permissions: [] });
    useAgentHandoffStore.setState({ pendingPrompt: "Generate the table", autoSend: true, pendingImages: [], target: "acp" });
    render(<AcpWorkspaceAssistant projectId="paper" acceptsHandoff />);
    await waitFor(() => expect(acpPrompt).toHaveBeenCalled());
    expect(vi.mocked(acpPrompt).mock.calls[0][2]).toMatchObject({ text: "Generate the table" });
  });

  it("leaves a hand-off alone in a panel that is not the hand-off's tab", async () => {
    useAgentHandoffStore.setState({ pendingPrompt: "Fix the compile error", autoSend: false, pendingImages: [], target: "acp" });
    render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(useAcpSessionsStore.getState().catalog.length).toBeGreaterThan(0));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(useAgentHandoffStore.getState().pendingPrompt).toBe("Fix the compile error");
    useAgentHandoffStore.setState({ pendingPrompt: null, target: "built-in" });
  });

  it("leaves a hand-off meant for Oleafly's assistant alone", async () => {
    useAgentHandoffStore.setState({ pendingPrompt: "Draw a figure", autoSend: false, pendingImages: [], target: "built-in" });
    render(<AcpWorkspaceAssistant projectId="paper" acceptsHandoff />);
    await waitFor(() => expect(useAcpSessionsStore.getState().catalog.length).toBeGreaterThan(0));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(useAgentHandoffStore.getState().pendingPrompt).toBe("Draw a figure");
    useAgentHandoffStore.setState({ pendingPrompt: null, target: "built-in" });
  });
});
