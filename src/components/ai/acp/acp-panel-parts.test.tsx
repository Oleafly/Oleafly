import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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
  acpCatalog: vi.fn(), acpSessions: vi.fn(), acpSnapshot: vi.fn(), acpEvents: vi.fn(), acpStart: vi.fn(),
  acpDisconnect: vi.fn(), acpCancel: vi.fn(), acpCancelStart: vi.fn(), acpSessionDelete: vi.fn(), acpSetConfigOption: vi.fn(),
  onAcpEvent: vi.fn(), onAcpResync: vi.fn(),
  onAcpSession: vi.fn(async () => () => {}), onAcpBufferRequest: vi.fn(async () => () => {}),
}));
vi.mock("@/lib/tauri", async (original) => ({
  ...await original<typeof import("@/lib/tauri")>(),
  gitIsInitialized: vi.fn(async () => false),
}));
vi.mock("@/lib/skills", async (original) => ({
  ...await original<typeof import("@/lib/skills")>(),
  useSkills: () => ({
    data: [{
      id: "fixture-skill", name: "Fixture skill", description: "A skill the fixture offers.", instructions: "",
      dir: "/skills/fixture-skill", files: [], allowedTools: [], tier: "native", phase: "research", tools: [],
      source: "bundled", updateAvailable: false, projectEnabled: false, enabled: true, removable: false,
      validation: { status: "valid" },
    }],
    isPending: false,
    isFetching: false,
  }),
}));
vi.mock("@/components/ai/model-picker/configured-groups", () => ({
  useConfiguredBuiltInGroups: () => [{ id: "openai", name: "OpenAI", models: [{ id: "gpt-sol", name: "GPT Sol" }] }],
}));
vi.mock("@/components/usage/UsageReport", () => ({ UsageReportDialog: () => null }));
vi.mock("@/components/ai/ChatMinimap", () => ({
  ChatMinimap: ({ messages }: { messages: { role: string }[] }) => (
    <div data-testid="chat-minimap" data-prompts={messages.filter((message) => message.role === "user").length} />
  ),
}));
import { createRef, type ReactNode } from "react";
import type { ChatComposerHandle } from "@/components/ai/composer/ChatComposer";
import { preloadComposerParts } from "@/components/ai/composer/composer-lazy";
import type { AssistantLayoutParts, AssistantScopeLayout } from "@/components/ai/assistant-scope";
import { assistantPanelLayout } from "@/components/ai/AssistantPanel";
import {
  acpCancelStart, acpCatalog, acpDisconnect, acpEvents, acpSessionDelete, acpSessions, acpSetConfigOption, acpSnapshot, acpStart,
  onAcpEvent, onAcpResync,
  type AcpEvent, type AcpSession, type AcpSnapshot,
} from "@/lib/acp";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { MODE_CHOICE, useAcpAgentMemory } from "@/store/acp-agent-memory";
import { acpComposerId, useAcpSessionsStore } from "@/store/acp-sessions";
import { useAgentHandoffStore } from "@/store/agent-handoff";
import { useAssistantRuntimeStore } from "@/store/assistant-runtime";
import { useChatsStore } from "@/store/chats";
import { builtinComposerId, useComposerDrafts } from "@/store/composer-drafts";
import { useFilesStore } from "@/store/files";
import { useShortcutStore } from "@/store/shortcuts";
import { agent, claudeOptions, deferred, event, pickInModelPicker, session } from "./tests/ui-fixtures";
import { AcpWorkspaceAssistant } from "./AcpWorkspaceAssistant";

let snapshot: AcpSnapshot | null;
let history: AcpEvent[];
let parts: AssistantLayoutParts | null;

const probe: AssistantScopeLayout = {
  render: (next) => {
    parts = next;
    return assistantPanelLayout(enAi.acp.assistantAriaLabel).render(next);
  },
};

const noteProbe: AssistantScopeLayout = {
  render: (next) => {
    parts = next;
    return (
      <div>
        {next.status}
        {next.composer}
        {next.dialogs}
      </div>
    );
  },
};

function render(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderWithoutProviders(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function panel(extra: Partial<Parameters<typeof AcpWorkspaceAssistant>[0]> = {}) {
  return render(<AcpWorkspaceAssistant projectId="paper" layout={probe} {...extra} />);
}

function shown(): AssistantLayoutParts {
  if (!parts) throw new Error("The panel has not rendered its parts.");
  return parts;
}

function canStartChat(): boolean {
  return shown().header.actions.some((action) => action.id === "new-conversation" && !action.disabled);
}

function typeMessage(input: HTMLElement, value: string) {
  fireEvent.focusIn(input);
  fireEvent.change(input, { target: { value } });
  fireEvent.keyUp(input, { key: "a" });
}

function opened(value: AcpSession, extra: Partial<AcpSnapshot> = {}) {
  snapshot = { session: value, permissions: [], ...extra };
}

beforeAll(() => preloadComposerParts());

beforeEach(() => {
  vi.resetAllMocks();
  parts = null;
  opened(session());
  history = [];
  useAcpSessionsStore.setState({
    catalog: [], sessions: {}, events: {}, permissions: {}, elicitations: {}, activeByProject: { paper: "saved" },
    composers: {}, queues: {}, sending: {}, errors: {}, sessionErrors: {}, starting: {}, warm: {},
  });
  useAcpAgentMemory.setState({ controls: {}, chosen: {} });
  useComposerDrafts.setState({ drafts: {} });
  useFilesStore.setState({ projectId: "paper", projectName: "Thesis" });
  useChatsStore.setState({ projectId: null, chats: [], activeId: null });
  useAssistantRuntimeStore.setState({ runtime: "acp", runtimeByScope: {} });
  vi.mocked(acpCatalog).mockResolvedValue([agent()]);
  vi.mocked(acpSessions).mockImplementation(async () => (snapshot ? [snapshot.session] : []));
  vi.mocked(acpSnapshot).mockImplementation(async () => {
    if (!snapshot) throw new Error("Conversation missing");
    return snapshot;
  });
  vi.mocked(acpEvents).mockImplementation(async () => ({ events: history, hasMore: false }));
  vi.mocked(onAcpEvent).mockResolvedValue(() => {});
  vi.mocked(onAcpResync).mockResolvedValue(() => {});
  vi.mocked(acpDisconnect).mockResolvedValue();
  vi.mocked(acpSessionDelete).mockResolvedValue({ agentDeleted: false, agentError: null });
});
afterEach(async () => {
  vi.useRealTimers();
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 0));
});
afterAll(restore);

describe("the CLI panel's parts", () => {
  it("gives the new-thread lead and shelf, the project and an empty timeline when no conversation exists", async () => {
    snapshot = null;
    useAcpSessionsStore.setState({ activeByProject: {} });
    const ui = panel();
    await waitFor(() => expect(canStartChat()).toBe(true));

    expect(shown()).toMatchObject({
      runtime: "acp",
      hasMessages: false,
      working: false,
      phase: "idle",
      label: enAi.acp.assistantAriaLabel,
      setup: null,
      chatCount: 0,
      banners: [],
      notices: [],
      status: null,
      scrollToEnd: null,
      header: { testId: "acp-assistant-header", title: null, menu: [] },
    });
    for (const key of ["homeLead", "home", "timeline", "queue", "overlays", "composer", "dialogs"] as const) {
      expect(shown()[key], key).toBeTruthy();
    }
    await waitFor(() => expect(ui.getByTestId("assistant-home").querySelector(".lucide-bot")).not.toBeNull());
    expect(ui.getByTestId("assistant-home")).toHaveTextContent("What would you like to do today?");
    expect(ui.getByTestId("assistant-home-shelf")).toBeInTheDocument();
    expect(ui.getByTestId("ai-composer-input")).toHaveAttribute("placeholder", enAi.composer.placeholderNewThread);
  });

  it("shows the starting row as the lead while a conversation starts", async () => {
    snapshot = null;
    useAcpSessionsStore.setState({ activeByProject: {} });
    const started = deferred<AcpSnapshot>();
    vi.mocked(acpStart).mockReturnValue(started.promise);
    const ui = panel();
    await waitFor(() => expect(canStartChat()).toBe(true));
    act(() => shown().newChat());

    await waitFor(() => expect(shown().phase).toBe("starting"));
    expect(ui.getByTestId("acp-connecting")).toHaveTextContent("Starting Research CLI");
    await act(async () => started.resolve({ session: session(), permissions: [] }));
    await waitFor(() => expect(shown().phase).toBe("idle"));
  });

  it("creates the tab's own tree before a conversation starts and starts the agent inside it", async () => {
    snapshot = null;
    useAcpSessionsStore.setState({ activeByProject: {} });
    vi.mocked(acpStart).mockResolvedValue({ session: session(), permissions: [] });
    const prepare = vi.fn(async () => "paper~0123456789ab");
    const notice = { id: "chat-tree", group: "environment", tone: "neutral", title: "Creating", busy: true } as const;
    const hold = () => () => {};
    const ui = panel({
      work: { projectId: null, prepare, hold, menu: { mode: "worktree", git: true, onChange: vi.fn() }, notice },
    });
    await waitFor(() => expect(canStartChat()).toBe(true));
    expect(shown().notices).toContainEqual(notice);
    expect(ui.getByTestId("composer-strip-workspace")).toHaveTextContent(enAi.composer.workspace.worktree);

    act(() => shown().newChat());

    await waitFor(() => expect(acpStart).toHaveBeenCalledWith("paper~0123456789ab", expect.any(String)));
    expect(prepare).toHaveBeenCalledWith(null, true);
  });

  it("starts no agent when the tab's tree could not be created", async () => {
    snapshot = null;
    useAcpSessionsStore.setState({ activeByProject: {} });
    const prepare = vi.fn(async () => null);
    const release = vi.fn();
    panel({ work: { projectId: null, prepare, hold: () => release, notice: null } });
    await waitFor(() => expect(canStartChat()).toBe(true));

    await act(async () => shown().newChat());

    await waitFor(() => expect(prepare).toHaveBeenCalled());
    expect(acpStart).not.toHaveBeenCalled();
    await waitFor(() => expect(release).toHaveBeenCalledOnce());
  });

  it.each([
    ["starts", (started: ReturnType<typeof deferred<AcpSnapshot>>) => started.resolve({ session: session(), permissions: [] })],
    ["fails to start", (started: ReturnType<typeof deferred<AcpSnapshot>>) => started.reject(new Error("No agent."))],
  ])("holds the tab from the first message until the agent %s", async (_how, settle) => {
    snapshot = null;
    useAcpSessionsStore.setState({ activeByProject: {} });
    const started = deferred<AcpSnapshot>();
    vi.mocked(acpStart).mockReturnValue(started.promise);
    const release = vi.fn();
    const hold = vi.fn(() => release);
    const ui = panel({ work: { projectId: null, prepare: async () => "paper~0123456789ab", hold, notice: null } });
    await waitFor(() => expect(canStartChat()).toBe(true));

    typeMessage(ui.getByTestId("ai-composer-input"), "Rewrite the abstract");
    fireEvent.keyDown(ui.getByTestId("ai-composer-input"), { key: "Enter" });
    await waitFor(() => expect(acpStart).toHaveBeenCalled());
    expect(hold).toHaveBeenCalledOnce();
    expect(release).not.toHaveBeenCalled();

    await act(async () => settle(started));
    await waitFor(() => expect(release).toHaveBeenCalledOnce());
  });

  it("names a ready conversation in the header, offers its menu and the default placeholder once it has messages", async () => {
    history = [event(1, "user_message", { text: "Check the proofs" }), event(2, "turn_complete", { stopReason: "end_turn" })];
    opened(session("saved", { lastSequence: 2 }));
    const ui = panel();
    await waitFor(() => expect(shown().hasMessages).toBe(true));

    expect(shown().header?.title).toBe("Conversation saved");
    expect(shown().header?.menu.map((item) => item.id)).toEqual(["fork", "export", "delete"]);
    expect(shown().header?.onRename).toBeTypeOf("function");
    expect(shown().chatCount).toBe(1);
    expect(ui.getByTestId("ai-composer-input")).toHaveAttribute("placeholder", enAi.composer.placeholderDefault);
  });

  it("reports a running and a stopping turn, and offers Disconnect when a stop hangs", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    history = [event(1, "user_message", { text: "Rebuild" })];
    opened(session("saved", { status: "running", lastSequence: 1 }));
    const ui = panel();
    await waitFor(() => expect(shown().phase).toBe("working"));
    expect(shown().working).toBe(true);

    act(() => useAcpSessionsStore.getState().setSnapshot({ session: session("saved", { status: "cancelling", lastSequence: 2 }), permissions: [] }));
    await waitFor(() => expect(shown().phase).toBe("stopping"));
    expect(await ui.findByRole("button", { name: enAi.composer.stopping })).toBeDisabled();
    expect(shown().status).toBeNull();

    act(() => vi.advanceTimersByTime(10_000));
    const line = await ui.findByTestId("acp-stop-stuck");
    expect(line).toHaveTextContent("Research CLI hasn't stopped yet");
    fireEvent.click(within(line).getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(acpDisconnect).toHaveBeenCalledExactlyOnceWith("paper", "saved"));
  });

  it("explains a locked access chip only while a turn runs", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const hover = async (ui: ReturnType<typeof panel>) => {
      fireEvent.mouseEnter(ui.getByTestId("acp-mode-picker").parentElement as HTMLElement);
      act(() => vi.advanceTimersByTime(400));
      return ui.findByRole("tooltip");
    };
    snapshot = null;
    useAcpSessionsStore.setState({ activeByProject: {} });
    const unknown = panel();
    await waitFor(() => expect(canStartChat()).toBe(true));
    expect(unknown.queryByTestId("acp-mode-picker")).toBeNull();
    unknown.unmount();

    const modes = { models: [], modelId: null, modelConfigId: null, options: claudeOptions().filter((option) => option.category === "mode") };
    useAcpAgentMemory.setState({ controls: { fixture: modes } });
    const idle = panel();
    await waitFor(() => expect(canStartChat()).toBe(true));
    expect(idle.getByTestId("acp-mode-picker")).not.toHaveAttribute("aria-disabled");
    expect(idle.getByTestId("acp-mode-picker")).toHaveAccessibleName("Approval mode. Default");
    expect(await hover(idle)).not.toHaveTextContent(enAi.composer.lockedWhileRunning);
    idle.unmount();

    history = [event(1, "user_message", { text: "Rebuild" })];
    opened(session("saved", { status: "running", lastSequence: 1, controls: modes }));
    useAcpSessionsStore.setState({ activeByProject: { paper: "saved" }, sessions: {} });
    const running = panel();
    await waitFor(() => expect(shown().phase).toBe("working"));
    expect(await hover(running)).toHaveTextContent(enAi.composer.lockedWhileRunning);
  });

  it("changes a ready conversation's effort and approval mode, and shows a change the agent refused", async () => {
    const controls = { models: [], modelId: null, modelConfigId: null, options: claudeOptions() };
    opened(session("saved", { controls }));
    const high = controls.options.map((option) => (
      option.id === "effort" && option.kind.type === "select" ? { ...option, kind: { ...option.kind, currentValue: "high" } } : option
    ));
    vi.mocked(acpSetConfigOption).mockResolvedValueOnce({ session: session("saved", { controls: { ...controls, options: high } }), permissions: [] });
    const ui = panel();
    fireEvent.pointerDown(await ui.findByTestId("acp-effort-picker"), { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.click(await ui.findByRole("radio", { name: "High" }));
    await waitFor(() => expect(acpSetConfigOption).toHaveBeenCalledExactlyOnceWith("paper", "saved", "effort", "high"));
    await waitFor(() => expect(useAcpSessionsStore.getState().sessions.saved?.controls.options).toEqual(high));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(ui.queryByRole("radio", { name: "High" })).toBeNull());

    vi.mocked(acpSetConfigOption).mockRejectedValueOnce(new Error("Plan mode is not available here."));
    fireEvent.pointerDown(ui.getByTestId("acp-mode-picker"), { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.click(await ui.findByRole("menuitemradio", { name: /^Plan/ }));
    await waitFor(() => expect(useAcpSessionsStore.getState().errors.paper).toBe("Plan mode is not available here."));
    expect(acpSetConfigOption).toHaveBeenLastCalledWith("paper", "saved", "mode", "plan");
    expect(ui.getByTestId("acp-mode-picker")).not.toHaveAttribute("aria-disabled");

    vi.mocked(acpSetConfigOption).mockResolvedValueOnce({ session: session("saved", { controls }), permissions: [] });
    fireEvent.pointerDown(ui.getByTestId("acp-effort-picker"), { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.click(await ui.findByRole("switch", { name: "Fast" }));
    await waitFor(() => expect(acpSetConfigOption).toHaveBeenLastCalledWith("paper", "saved", "fast", { type: "boolean", value: true }));
  });

  it("keeps the effort and mode picked before the agent's session exists, for that agent", async () => {
    snapshot = null;
    useAcpSessionsStore.setState({ activeByProject: {} });
    useAcpAgentMemory.setState({ controls: { fixture: { models: [], modelId: null, modelConfigId: null, options: claudeOptions() } } });
    const ui = panel();
    await waitFor(() => expect(canStartChat()).toBe(true));

    fireEvent.pointerDown(ui.getByTestId("acp-effort-picker"), { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.click(await ui.findByRole("radio", { name: "High" }));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(ui.queryByRole("radio", { name: "High" })).toBeNull());
    fireEvent.pointerDown(ui.getByTestId("acp-mode-picker"), { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.click(await ui.findByRole("menuitemradio", { name: /^Plan/ }));

    await waitFor(() => expect(Object.values(useAcpAgentMemory.getState().chosen)).toEqual([
      { agentId: "fixture", values: { effort: "high", [MODE_CHOICE]: "plan" } },
    ]));
    expect(ui.getByTestId("acp-mode-picker")).toHaveAccessibleName("Approval mode. Plan");
    expect(acpSetConfigOption).not.toHaveBeenCalled();
  });

  it("starts the agent in the background for a tab and lists its models before anything is sent", async () => {
    snapshot = null;
    useAcpSessionsStore.setState({ activeByProject: {} });
    const warm = session("warm", { controls: { modelId: "first", modelConfigId: null, models: [{ modelId: "first", name: "First model" }, { modelId: "chosen", name: "Chosen model" }] } });
    vi.mocked(acpStart).mockResolvedValue({ session: warm, permissions: [] });
    const ui = panel({ warm: true });

    await waitFor(() => expect(acpStart).toHaveBeenCalledExactlyOnceWith("paper", "fixture"));
    await waitFor(() => expect(ui.getByTestId("assistant-model-picker")).toHaveTextContent("First model"));
    expect(useAcpSessionsStore.getState().warm).toEqual({ warm: "paper" });
    expect(useAcpAgentMemory.getState().controls.fixture?.models).toHaveLength(2);
    expect(ui.getByTestId("ai-composer-input")).not.toBeDisabled();

    ui.unmount();
    expect(useAcpSessionsStore.getState().activeByProject.paper).toBeNull();
    await waitFor(() => expect(acpSessionDelete).toHaveBeenCalledExactlyOnceWith("paper", "warm", false));
  });

  it("puts sign-in in the attention notices and a failure in the banners and the status line", async () => {
    opened(session("saved", { status: "auth_required", authMethods: [{ id: "login", name: "Sign in", description: null }] }));
    const signIn = panel();
    await waitFor(() => expect(shown().notices?.map((item) => item.id)).toEqual(["sign-in"]));
    expect(shown().notices?.[0]).toMatchObject({ group: "attention", tone: "warning" });
    signIn.unmount();

    opened(session("saved", { status: "failed", error: "The agent crashed." }));
    useAcpSessionsStore.setState({ sessions: {} });
    panel();
    await waitFor(() => expect(shown().banners?.map((item) => item.id)).toEqual(["session"]));
    expect(shown().status).not.toBeNull();
  });

  it("offers no conversation menu or reconnect for a delegated conversation", async () => {
    opened(session("saved", { status: "failed", parentSessionId: "chat-1" }));
    const ui = panel();
    await waitFor(() => expect(shown().status).not.toBeNull());
    expect(shown().header?.menu).toEqual([]);
    expect(shown().header).not.toHaveProperty("onRename");
    expect(ui.getByTestId("acp-no-resume")).toHaveTextContent(enAi.acp.delegatedConversation);
  });

  it("draws the minimap once the conversation has two prompts", async () => {
    history = [event(1, "user_message", { text: "First" }), event(2, "turn_complete", { stopReason: "end_turn" })];
    opened(session("saved", { lastSequence: 2 }));
    const one = panel();
    await waitFor(() => expect(shown().hasMessages).toBe(true));
    await act(async () => {});
    expect(one.queryByTestId("chat-minimap")).toBeNull();
    one.unmount();

    history = [...history, event(3, "user_message", { text: "Second", turnId: "turn-2" }), event(4, "turn_complete", { stopReason: "end_turn" })];
    history[2] = { ...history[2], turnId: "turn-2" };
    history[3] = { ...history[3], turnId: "turn-2" };
    opened(session("saved", { lastSequence: 4 }));
    useAcpSessionsStore.setState({ sessions: {}, events: {} });
    const two = panel();
    expect(await two.findByTestId("chat-minimap")).toHaveAttribute("data-prompts", "2");
  });

  it("offers the agent's skills in the skill menu", async () => {
    const ui = panel();
    const composer = await ui.findByTestId("ai-composer-input");
    await waitFor(() => expect(shown().hasMessages).toBe(false));
    typeMessage(composer, "$fix");
    expect(await ui.findByRole("option", { name: /Fixture skill/ })).toBeInTheDocument();
  });

  it("shows the starting row with its Cancel in a note, where no lead is drawn", async () => {
    snapshot = null;
    useAcpSessionsStore.setState({ activeByProject: {} });
    const started = deferred<AcpSnapshot>();
    vi.mocked(acpStart).mockReturnValue(started.promise);
    vi.mocked(acpCancelStart).mockResolvedValue(true);
    const ui = render(<AcpWorkspaceAssistant projectId="paper" slot="paper#note-n1" variant="note" layout={noteProbe} />);
    await waitFor(() => expect(canStartChat()).toBe(true));
    act(() => shown().newChat());

    const starting = await ui.findByTestId("acp-starting");
    expect(within(starting).getByRole("status")).toHaveTextContent("Starting Research CLI");
    fireEvent.click(within(starting).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(acpCancelStart).toHaveBeenCalledExactlyOnceWith("paper", "paper#note-n1"));
    await act(async () => started.resolve({ session: session(), permissions: [] }));
    await waitFor(() => expect(ui.queryByTestId("acp-starting")).toBeNull());
  });

  it("names the agent for hosts, puts no strip under a note's box and hands hosts the composer", async () => {
    const handle = createRef<ChatComposerHandle>();
    const ui = render(
      <AcpWorkspaceAssistant projectId="paper" slot="paper#note-n1" variant="note" layout={noteProbe} composerHandle={handle} />,
    );
    await waitFor(() => expect(shown().agentLabel).toBe("Research CLI"));
    expect(shown().agentLogo).toBeTruthy();
    expect(ui.queryByTestId("composer-strip")).toBeNull();
    await waitFor(() => expect(handle.current?.shellElement()).toBe(ui.container.querySelector("[data-composer-shell]")));
  });

  it("opens the model picker from the prompt with its key once one is set", async () => {
    const ui = panel();
    const input = await ui.findByTestId("ai-composer-input");
    act(() => useShortcutStore.getState().setBinding("assistantModelPicker", { key: "m", ctrl: true, shift: true }));
    try {
      fireEvent.keyDown(input, { key: "M", ctrlKey: true, shiftKey: true });
      await waitFor(() => expect(ui.getByTestId("assistant-model-picker")).toHaveAttribute("aria-expanded", "true"));
    } finally {
      act(() => useShortcutStore.getState().resetBinding("assistantModelPicker"));
    }
  });

  it("uses a note's placeholders and leaves the project quick starts out", async () => {
    snapshot = null;
    useAcpSessionsStore.setState({ activeByProject: {} });
    const ui = panel({ slot: "paper#note-n1", variant: "note", noteOverrides: { placeholders: { start: "Ask about this note" } } });
    await waitFor(() => expect(ui.getByTestId("ai-composer-input")).toHaveAttribute("placeholder", "Ask about this note"));
    expect(ui.queryByTestId("acp-quick-start")).toBeNull();
  });
});

describe("switching runtimes from the CLI panel's picker", () => {
  it("carries a tab's draft to the Oleafly chat the tab switches to", { timeout: 20_000 }, async () => {
    snapshot = null;
    useAcpSessionsStore.setState({ activeByProject: {} });
    const draft = builtinComposerId("paper", "tab-t1");
    const ui = panel({ slot: "paper#tab-t1", runtimeScope: "workspace:t1", builtInComposerId: draft });
    await waitFor(() => expect(useAcpSessionsStore.getState().composers["paper#tab-t1"]?.agentId).toBe("fixture"));
    typeMessage(ui.getByTestId("ai-composer-input"), "Check the proofs");

    await pickInModelPicker("ai-provider-openai", "ai-model-option-openai-gpt-sol", "ai-model-legacy-openai");

    expect(useAssistantRuntimeStore.getState().runtime).toBe("built-in");
    expect(useComposerDrafts.getState().drafts[draft]?.text).toBe("Check the proofs");
    expect(useComposerDrafts.getState().drafts[builtinComposerId("paper")]).toBeUndefined();
  });

  it("takes a waiting hand-off only once its host says it is the target", { timeout: 20_000 }, async () => {
    snapshot = null;
    useAcpSessionsStore.setState({ activeByProject: {} });
    useAgentHandoffStore.setState({
      pendingPrompt: "Explain the error",
      autoSend: false,
      pendingImages: [],
      pendingContext: [],
      pendingChatId: null,
      target: "acp",
      tab: { id: "t1", projectId: "paper" },
    });
    const ui = panel({ slot: "paper#tab-t1" });
    await waitFor(() => expect(useAcpSessionsStore.getState().composers["paper#tab-t1"]?.agentId).toBe("fixture"));
    expect(useAgentHandoffStore.getState().pendingPrompt).toBe("Explain the error");

    ui.unmount();
    panel({ slot: "paper#tab-t1", acceptsHandoff: true });

    await waitFor(() => expect(useAgentHandoffStore.getState().pendingPrompt).toBeNull());
    expect(useComposerDrafts.getState().drafts[acpComposerId("paper#tab-t1", "fixture")]?.text).toBe("Explain the error");
  });

  it("switches only the note's scope to Oleafly's assistant and carries the draft, even with no usable agent", { timeout: 20_000 }, async () => {
    const save = vi.fn();
    vi.mocked(acpCatalog).mockResolvedValue([agent("broken", { installed: false, canInstall: false, executable: null })]);
    snapshot = null;
    useAcpSessionsStore.setState({ activeByProject: {} });
    const ui = panel({
      slot: "paper#note-n1",
      variant: "note",
      runtimeScope: "note:n1",
      builtInModelMemory: { read: () => null, save },
      builtInComposerId: "note-n1:builtin",
    });
    await waitFor(() => expect(useAcpSessionsStore.getState().composers["paper#note-n1"]?.agentId).toBe("broken"));
    typeMessage(ui.getByTestId("ai-composer-input"), "Summarise the note");
    await pickInModelPicker("ai-provider-openai", "ai-model-option-openai-gpt-sol", "ai-model-legacy-openai");

    expect(useAssistantRuntimeStore.getState().runtimeByScope["note:n1"]).toBe("built-in");
    expect(useAssistantRuntimeStore.getState().runtime).toBe("acp");
    expect(save).toHaveBeenCalledWith({ providerId: "openai", modelId: "gpt-sol" });
    expect(useComposerDrafts.getState().drafts["note-n1:builtin"]?.text).toBe("Summarise the note");
  });

  it("keeps a CLI agent picked for a note inside that note's scope", { timeout: 20_000 }, async () => {
    const other = agent("other", { definition: { ...agent().definition, id: "other", name: "Other CLI" } });
    vi.mocked(acpCatalog).mockResolvedValue([agent(), other]);
    useAssistantRuntimeStore.setState({ runtime: "built-in", runtimeByScope: {} });
    snapshot = null;
    useAcpSessionsStore.setState({ activeByProject: {} });
    const ui = panel({ slot: "paper#note-n1", variant: "note", runtimeScope: "note:n1" });
    await waitFor(() => expect(useAcpSessionsStore.getState().composers["paper#note-n1"]?.agentId).toBe("fixture"));
    typeMessage(ui.getByTestId("ai-composer-input"), "Carry me");

    await pickInModelPicker("agent-other", "ai-model-option-acp:other-default");

    expect(useAcpSessionsStore.getState().composers["paper#note-n1"]?.agentId).toBe("other");
    expect(useAssistantRuntimeStore.getState().runtimeByScope["note:n1"]).toBe("acp");
    expect(useAssistantRuntimeStore.getState().runtime).toBe("built-in");
    expect(useComposerDrafts.getState().drafts[acpComposerId("paper#note-n1", "other")]?.text).toBe("Carry me");
  });
});

describe("the CLI panel's source", () => {
  it("adds no focus rings, outlines or pixel text sizes", () => {
    const folder = dirname(fileURLToPath(import.meta.url));
    const sources = readdirSync(folder).filter((name) => /\.tsx?$/u.test(name) && !/\.test\.tsx?$/u.test(name));
    expect(sources.length).toBeGreaterThan(20);
    for (const name of sources) {
      const text = readFileSync(join(folder, name), "utf8");
      expect(text, name).not.toMatch(/(?:^|[\s"'`:])(?:focus-visible:|focus:)?(?:ring|outline)-[\w[]/u);
      expect(text, name).not.toMatch(/text-\[\d+px\]/u);
    }
  });
});
