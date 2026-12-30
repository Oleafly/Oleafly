import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render as renderWithoutProviders, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const { restore } = await vi.hoisted(async () => {
  vi.resetModules();
  const { initTestI18n, installUiDom } = await import("./tests/ui-fixtures");
  await initTestI18n();
  return installUiDom();
});
const skillState = vi.hoisted(() => ({ data: [] as unknown[] }));
const intake = vi.hoisted(() => ({ intakeFiles: vi.fn() }));
vi.mock("@/lib/acp", async (original) => ({
  ...await original<typeof import("@/lib/acp")>(),
  acpCatalog: vi.fn(), acpSessions: vi.fn(), acpSnapshot: vi.fn(), acpEvents: vi.fn(),
  acpStart: vi.fn(), acpAuthenticate: vi.fn(), acpDisconnect: vi.fn(), acpReconnect: vi.fn(),
  acpSetModel: vi.fn(), acpPrompt: vi.fn(), acpPermission: vi.fn(), acpCancel: vi.fn(),
  acpSignInCommand: vi.fn(), acpElicitationRespond: vi.fn(), acpCancelStart: vi.fn(),
  onAcpEvent: vi.fn(), onAcpResync: vi.fn(),
  onAcpSession: vi.fn(async () => () => {}), onAcpBufferRequest: vi.fn(async () => () => {}),
}));
vi.mock("@/lib/attachments-intake", () => ({ intakeFiles: intake.intakeFiles }));
vi.mock("@/lib/tauri", async (original) => ({
  ...await original<typeof import("@/lib/tauri")>(),
  gitIsInitialized: vi.fn(),
}));
vi.mock("@/lib/external-file-changes", async (original) => ({
  ...await original<typeof import("@/lib/external-file-changes")>(),
  flushOpenFilesToDisk: vi.fn(),
}));
vi.mock("@/components/layout/CleanLibraryDialog", () => ({
  CleanLibraryDialog: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="clean-library-dialog">
      <button type="button" onClick={onClose}>{"Close cleanup"}</button>
    </div>
  ),
}));
vi.mock("@/lib/skills", async (original) => ({
  ...await original<typeof import("@/lib/skills")>(),
  useSkills: () => ({ data: skillState.data, isPending: false, isFetching: false }),
}));
vi.mock("@/components/usage/UsageReport", () => ({
  UsageReportDialog: ({ trigger }: { trigger: ReactNode }) => trigger,
}));
import type { ReactNode } from "react";
import {
  acpCancelStart, acpCatalog, acpDisconnect, acpEvents, acpPermission, acpPrompt, acpReconnect, acpSessions, acpSignInCommand, acpSnapshot, acpStart,
  onAcpEvent, onAcpResync, type AcpEvent, type AcpPromptInput, type AcpSnapshot,
} from "@/lib/acp";
import type { DraftAttachment } from "@/components/ai/composer/types";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { APP_ERROR_PREFIX } from "@/lib/app-error";
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import enWorkspace from "@/i18n/locales/en/workspace.json" with { type: "json" };
import { flushOpenFilesToDisk } from "@/lib/external-file-changes";
import { gitIsInitialized } from "@/lib/tauri";
import { useAcpAgentMemory } from "@/store/acp-agent-memory";
import { acpComposerId, useAcpSessionsStore } from "@/store/acp-sessions";
import { registerComposerContextKind } from "@/lib/composer-context";
import { useAgentHandoffStore } from "@/store/agent-handoff";
import { useComposerDrafts } from "@/store/composer-drafts";
import { toast } from "@/lib/toast";
import { useSettingsStore } from "@/store/settings";
import { useTerminalsStore, type TerminalTab } from "@/store/terminals";
import { agent, deferred, event, session } from "./tests/ui-fixtures";
import { AcpWorkspaceAssistant } from "./AcpWorkspaceAssistant";

function render(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderWithoutProviders(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function skill(overrides: Record<string, unknown> = {}) {
  return {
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
    ...overrides,
  };
}

const imageSession = () => session("saved", { capabilities: { ...session().capabilities, image: true } });

let snapshots: Record<string, AcpSnapshot>;
let history: Record<string, AcpEvent[]>;

beforeAll(async () => {
  await import("@/lib/terminal-launch");
});

beforeEach(() => {
  useAcpAgentMemory.setState({ controls: {}, chosen: {} });
  vi.resetAllMocks();
  skillState.data = [];
  snapshots = { saved: { session: session(), permissions: [] } };
  history = { saved: [] };
  useAcpSessionsStore.setState({ catalog: [], sessions: {}, events: {}, permissions: {}, activeByProject: { paper: "saved" }, composers: {}, queues: {}, errors: {}, starting: {} });
  useSettingsStore.setState({ settingsOpen: false, settingsInitialSection: "general", settingsScrollTarget: null, terminalOpen: false });
  useTerminalsStore.setState({ projectId: null, tabs: [], activeId: null, counters: {} });
  useComposerDrafts.setState({ drafts: {} });
  vi.mocked(acpCatalog).mockResolvedValue([agent()]);
  vi.mocked(acpSessions).mockImplementation(async () => Object.values(snapshots).map((value) => value.session));
  vi.mocked(acpSnapshot).mockImplementation(async (_project, id) => {
    if (!snapshots[id]) throw new Error("Conversation missing");
    return snapshots[id];
  });
  vi.mocked(acpEvents).mockImplementation(async (_project, id, after = 0, limit = 300) => {
    const remaining = (history[id] ?? []).filter((value) => value.sequence > after);
    return { events: remaining.slice(0, limit), hasMore: remaining.length > limit };
  });
  vi.mocked(onAcpEvent).mockResolvedValue(() => {});
  vi.mocked(onAcpResync).mockResolvedValue(() => {});
  vi.mocked(acpDisconnect).mockResolvedValue();
  vi.mocked(gitIsInitialized).mockResolvedValue(false);
  vi.mocked(flushOpenFilesToDisk).mockResolvedValue();
});
afterEach(async () => {
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 0));
});
afterAll(restore);

async function readyComposer(ui: ReturnType<typeof render>) {
  const composer = ui.getByTestId("ai-composer-input");
  await waitFor(() => expect(composer).toBeEnabled());
  return composer as HTMLTextAreaElement;
}

function typeMessage(input: HTMLElement, value: string) {
  fireEvent.focusIn(input);
  fireEvent.change(input, { target: { value } });
  fireEvent.keyUp(input, { key: "a" });
}

const composerId = acpComposerId("paper", "fixture", "saved");

function input(text: string, overrides: Partial<AcpPromptInput> = {}): AcpPromptInput {
  return { text, images: [], files: [], selections: [], skillId: null, ...overrides };
}

function stored(name: string, kind: DraftAttachment["kind"], sha256: string): DraftAttachment {
  const mime = kind === "image" ? "image/png" : kind === "pdf" ? "application/pdf" : "text/plain";
  return { id: name, name, mime, size: 1024, status: "ready", kind, scope: "paper", sha256 };
}

function fileInput(ui: ReturnType<typeof render>) {
  const found = ui.container.querySelector<HTMLInputElement>('[data-testid="ai-composer-file-input"]');
  if (!found) throw new Error("The file picker is missing.");
  return found;
}

describe("ACP composer attachments", () => {
  it("hands picked files to the attachment intake, with images only for agents that read them", async () => {
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await readyComposer(ui);
    expect(ui.getByRole("button", { name: enAi.acp.attachFile })).toBeEnabled();
    const file = new window.File(["%PDF"], "paper.pdf", { type: "application/pdf" });
    fireEvent.change(fileInput(ui), { target: { files: [file] } });
    await waitFor(() => expect(intake.intakeFiles).toHaveBeenCalledOnce());
    expect(intake.intakeFiles.mock.calls[0][1]).toEqual({ composerId, scope: "paper", kinds: ["pdf", "text"] });
    cleanup();

    snapshots.saved = { session: imageSession(), permissions: [] };
    const withImages = render(<AcpWorkspaceAssistant projectId="paper" />);
    await readyComposer(withImages);
    fireEvent.change(fileInput(withImages), { target: { files: [file] } });
    await waitFor(() => expect(intake.intakeFiles).toHaveBeenCalledTimes(2));
    expect(intake.intakeFiles.mock.calls[1][1]).toEqual({ composerId, scope: "paper", kinds: ["image", "pdf", "text"] });
  });

  it("sends stored files with the message and clears them, and lets the user remove one", async () => {
    vi.mocked(acpPrompt).mockResolvedValue({ session: { ...session(), lastSequence: 1 }, permissions: [] });
    useComposerDrafts.getState().setAttachments(composerId, [stored("paper.pdf", "pdf", "ab12"), stored("notes.txt", "text", "cd34")]);
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);
    fireEvent.click(await ui.findByRole("button", { name: "Remove notes.txt" }));
    expect(ui.queryByRole("button", { name: "Remove notes.txt" })).toBeNull();
    typeMessage(composer, "Summarise the PDF");
    fireEvent.keyDown(composer, { key: "Enter" });
    await waitFor(() => expect(acpPrompt).toHaveBeenCalledExactlyOnceWith("paper", "saved", input("Summarise the PDF", {
      files: [{ kind: "stored", sha256: "ab12", name: "paper.pdf", mime: "application/pdf" }],
    })));
    await waitFor(() => expect(ui.queryByRole("button", { name: "Remove paper.pdf" })).toBeNull());
  });

  it("refuses images the agent cannot read and keeps them in the composer", async () => {
    useComposerDrafts.getState().setAttachments(composerId, [stored("figure.png", "image", "ef56")]);
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);
    typeMessage(composer, "What does the figure show?");
    fireEvent.keyDown(composer, { key: "Enter" });
    expect(await ui.findByRole("alert")).toHaveTextContent(enAi.acp.composer.imagesUnsupported);
    expect(acpPrompt).not.toHaveBeenCalled();
    expect(await ui.findByRole("button", { name: "Remove figure.png" })).toBeInTheDocument();
    expect(composer).toHaveValue("What does the figure show?");
  });
});

describe("ACP composer sending", () => {
  it("refuses a message larger than the agent accepts", async () => {
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);

    typeMessage(composer, "a".repeat(256 * 1024 + 1));
    fireEvent.click(ui.getByRole("button", { name: enAi.composer.send }));

    expect(await ui.findByRole("alert")).toHaveTextContent(enAi.acp.messageTooLarge);
    expect(acpPrompt).not.toHaveBeenCalled();
  });

  it("sends on Enter, and leaves Shift+Enter, IME composition and blank drafts alone", async () => {
    vi.mocked(acpPrompt).mockResolvedValue({ session: { ...session(), lastSequence: 1 }, permissions: [] });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);

    typeMessage(composer, "   ");
    fireEvent.keyDown(composer, { key: "Enter" });
    typeMessage(composer, "Summarise the notes");
    fireEvent.keyDown(composer, { key: "Enter", shiftKey: true });
    fireEvent.keyDown(composer, { key: "Enter", isComposing: true });
    fireEvent.keyDown(composer, { key: "a" });
    expect(acpPrompt).not.toHaveBeenCalled();

    fireEvent.keyDown(composer, { key: "Enter" });

    await waitFor(() => expect(acpPrompt).toHaveBeenCalledExactlyOnceWith("paper", "saved", input("Summarise the notes")));
    await waitFor(() => expect(composer).toHaveValue(""));
  });

  it("queues a second message while the first is still on its way, then sends it after the turn", async () => {
    let emit: (value: AcpEvent) => void = () => {};
    vi.mocked(onAcpEvent).mockImplementation(async (listener) => { emit = listener; return () => {}; });
    const saving = deferred<void>();
    vi.mocked(flushOpenFilesToDisk).mockReturnValueOnce(saving.promise);
    vi.mocked(acpPrompt).mockResolvedValue({ session: session("saved", { status: "running", lastSequence: 1 }), permissions: [] });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);

    typeMessage(composer, "First question");
    fireEvent.keyDown(composer, { key: "Enter" });
    await waitFor(() => expect(composer).toHaveAttribute("placeholder", enAi.acp.composerPlaceholderRunning));
    typeMessage(composer, "Second question");
    fireEvent.keyDown(composer, { key: "Enter" });

    expect(await ui.findByTestId("acp-queued")).toHaveTextContent("Second question");
    expect(composer).toHaveValue("");
    expect(acpPrompt).not.toHaveBeenCalled();
    await act(async () => saving.resolve());
    await waitFor(() => expect(acpPrompt).toHaveBeenCalledExactlyOnceWith("paper", "saved", input("First question")));

    snapshots.saved = { session: session("saved", { status: "ready", lastSequence: 2 }), permissions: [] };
    act(() => emit(event(2, "turn_complete", { stopReason: "end_turn" })));
    await waitFor(() => expect(acpPrompt).toHaveBeenCalledTimes(2));
    expect(acpPrompt).toHaveBeenLastCalledWith("paper", "saved", input("Second question"));
    await waitFor(() => expect(ui.queryByTestId("acp-queued")).toBeNull());
  });

  it("shows the rejection and keeps the draft when the prompt never reached the agent", async () => {
    vi.mocked(acpPrompt).mockRejectedValue(new Error("The agent refused the prompt."));
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);

    typeMessage(composer, "Check the bibliography");
    fireEvent.click(ui.getByRole("button", { name: enAi.composer.send }));

    expect(await ui.findByRole("alert")).toHaveTextContent("The agent refused the prompt.");
    expect(composer).toHaveValue("Check the bibliography");
    expect(acpSnapshot).toHaveBeenCalledWith("paper", "saved");
  });

  it("clears the draft when the failed prompt still reached the agent", async () => {
    vi.mocked(acpPrompt).mockImplementation(async () => {
      history.saved = [event(1, "user_message", { text: "Check the bibliography" })];
      throw new Error("The connection dropped.");
    });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);

    typeMessage(composer, "Check the bibliography");
    fireEvent.click(ui.getByRole("button", { name: enAi.composer.send }));

    expect(await ui.findByRole("alert")).toHaveTextContent("The connection dropped.");
    expect(composer).toHaveValue("");
  });

  it("asks for sign-in instead of an error when the prompt failed on an expired login", async () => {
    vi.mocked(acpPrompt).mockImplementation(async () => {
      snapshots.saved = { session: session("saved", { status: "auth_required" }), permissions: [] };
      throw new Error("Authentication required.");
    });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);

    typeMessage(composer, "Check the bibliography");
    fireEvent.click(ui.getByRole("button", { name: enAi.composer.send }));

    expect(await ui.findByText("Run research-fixture login")).toBeInTheDocument();
    expect(ui.queryByTestId("acp-banner-session-error")).toBeNull();
    expect(ui.queryByTestId("acp-banner-error")).toBeNull();
  });

  it("reports a save failure that is not about the open files and holds the prompt", async () => {
    vi.mocked(flushOpenFilesToDisk).mockRejectedValue(new Error("The disk is full."));
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);

    typeMessage(composer, "Draft the abstract");
    fireEvent.click(ui.getByRole("button", { name: enAi.composer.send }));

    expect(await ui.findByRole("alert")).toHaveTextContent("The disk is full.");
    expect(acpPrompt).not.toHaveBeenCalled();
    expect(composer).toHaveValue("Draft the abstract");
  });

  it("shows a permission failure from the agent", async () => {
    snapshots.saved = {
      session: session("saved", { status: "running" }),
      permissions: [{ id: "request", sessionId: "saved", turnId: "turn", title: "Read notes?", toolCallId: "tool", options: [{ optionId: "allow-once", name: "Allow once", kind: "allow_once" }], expiresAt: Date.now() + 60_000 }],
    };
    vi.mocked(acpPermission).mockRejectedValue(new Error("The request expired."));
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);

    fireEvent.click(await ui.findByTestId("approval-approve"));

    expect(await ui.findByRole("alert")).toHaveTextContent("The request expired.");
    expect(ui.getByTestId("approval-strip")).toContainElement(ui.getByRole("alert"));
    expect(acpPermission).toHaveBeenCalledWith("paper", "saved", "request", "allow-once");
  });
});

describe("ACP assistant lifecycle", () => {
  it("shows a catalog failure", async () => {
    vi.mocked(acpCatalog).mockRejectedValue(new Error("The agent catalog is unavailable."));
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);

    expect(await ui.findByRole("alert")).toHaveTextContent("The agent catalog is unavailable.");
  });

  it("stops listening when the panel closes before the listeners attach", async () => {
    const attached = deferred<() => void>();
    const stop = vi.fn();
    vi.mocked(onAcpEvent).mockReturnValue(attached.promise);
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    ui.unmount();

    await act(async () => attached.resolve(stop));

    await waitFor(() => expect(stop).toHaveBeenCalledOnce());
    expect(acpSessions).not.toHaveBeenCalled();
  });

  it("refreshes the catalog when agents change elsewhere", async () => {
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await readyComposer(ui);
    vi.mocked(acpCatalog).mockResolvedValue([agent("fixture", { definition: { ...agent().definition, name: "Renamed CLI" } })]);

    act(() => { window.dispatchEvent(new window.Event("oleafly:acp-catalog-changed")); });

    expect(await ui.findByText("Renamed CLI · ready")).toBeInTheDocument();
  });

  it("keeps the picked agent and gives its first message back when it fails to start", async () => {
    const second = agent("second", { definition: { ...agent().definition, id: "second", name: "Second CLI" } });
    vi.mocked(acpCatalog).mockResolvedValue([agent(), second]);
    vi.mocked(acpStart).mockRejectedValue(new Error("Second CLI crashed on start."));
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await readyComposer(ui);
    await waitFor(() => expect(useAcpSessionsStore.getState().catalog).toHaveLength(2));

    act(() => useAcpSessionsStore.getState().setComposer("paper", { agentId: "second" }));
    typeMessage(ui.getByTestId("ai-composer-input"), "Start with this");
    fireEvent.keyDown(ui.getByTestId("ai-composer-input"), { key: "Enter" });

    expect(await ui.findByTestId("acp-banner-error")).toHaveTextContent("Second CLI crashed on start.");
    expect(acpStart).toHaveBeenCalledWith("paper", "second");
    expect(useAcpSessionsStore.getState().composers.paper?.agentId).toBe("second");
    await waitFor(() => expect(ui.getByTestId("ai-composer-input")).toHaveValue("Start with this"));
  });

  it("lists only the agents in the catalog in the picker's rail", async () => {
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await readyComposer(ui);

    fireEvent.click(ui.getByTestId("assistant-model-picker"));
    const popup = await ui.findByTestId("assistant-model-popup", {}, { timeout: 10_000 });
    expect(within(popup).getByTestId("agent-fixture")).toBeInTheDocument();
    expect(within(popup).queryByTestId("agent-claude")).toBeNull();
  }, 20_000);

  it("opens the skills settings from a skill that is switched off", async () => {
    skillState.data = [skill({ enabled: false })];
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await readyComposer(ui);

    fireEvent.click(await ui.findByTestId("assistant-home-card-fixture-skill"));

    expect(useSettingsStore.getState()).toMatchObject({
      settingsOpen: true,
      settingsInitialSection: "ai",
      settingsScrollTarget: "ai-skills",
    });
    expect(ui.getByTestId("ai-composer-input")).toHaveValue("");
  });

  it("fills a preset without a skill and closes the library cleanup", async () => {
    vi.mocked(gitIsInitialized).mockResolvedValue(true);
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);

    const figure = await waitFor(() => {
      const found = ui.getAllByTestId("acp-quick-start").find((node) => node.textContent === enAi.presets.figureAudit);
      if (!found) throw new Error("The figure audit preset is missing.");
      return found;
    });
    fireEvent.click(figure);
    expect(composer.value).toMatch(/^Check every figure and table/u);

    fireEvent.click(ui.getAllByTestId("acp-quick-start").find((node) => node.textContent === enAi.presets.referenceCleanup) as HTMLElement);
    fireEvent.click(await ui.findByRole("button", { name: "Close cleanup" }));
    expect(ui.queryByTestId("clean-library-dialog")).toBeNull();
  });
});

describe("ACP assistant session states", () => {
  it("explains that a plain conversation cannot be resumed", async () => {
    snapshots.saved = {
      session: session("saved", { status: "disconnected", capabilities: { ...session().capabilities, loadSession: false, resume: false } }),
      permissions: [],
    };
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);

    expect(await ui.findByTestId("acp-no-resume")).toHaveTextContent(enAi.acp.noResume);
    expect(ui.queryByRole("button", { name: enAi.acp.reconnect })).toBeNull();
  });

  it.each(["disconnected", "failed"] as const)("reconnects a %s conversation when the user sends, then sends the message", async (status) => {
    snapshots.saved = { session: session("saved", { status }), permissions: [] };
    vi.mocked(acpReconnect).mockResolvedValue({ session: session("saved", { status: "ready" }), permissions: [] });
    vi.mocked(acpPrompt).mockResolvedValue({ session: { ...session(), lastSequence: 1 }, permissions: [] });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);
    expect(composer.placeholder).toBe(enAi.composer.placeholderNewThread);

    typeMessage(composer, "Carry on with section 3");
    fireEvent.keyDown(composer, { key: "Enter" });

    await waitFor(() => expect(acpPrompt).toHaveBeenCalledExactlyOnceWith("paper", "saved", input("Carry on with section 3")));
    expect(acpReconnect).toHaveBeenCalledExactlyOnceWith("paper", "saved");
    expect(composer.value).toBe("");
    expect(useAcpSessionsStore.getState().queues.saved ?? []).toEqual([]);
  });

  it("keeps the message queued when the reconnect fails", async () => {
    snapshots.saved = { session: session("saved", { status: "disconnected" }), permissions: [] };
    vi.mocked(acpReconnect).mockRejectedValue(new Error("The agent exited."));
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);

    typeMessage(composer, "Carry on with section 3");
    fireEvent.keyDown(composer, { key: "Enter" });

    await waitFor(() => expect(acpReconnect).toHaveBeenCalledOnce());
    expect(acpPrompt).not.toHaveBeenCalled();
    await waitFor(() => expect(useAcpSessionsStore.getState().queues.saved).toHaveLength(1));
  });

  it("shows the agent's own error for a failed conversation", async () => {
    snapshots.saved = { session: session("saved", { status: "failed", error: "The agent exited with code 1." }), permissions: [] };
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);

    expect(await ui.findByTestId("acp-banner-session")).toHaveTextContent("The agent exited with code 1.");
    expect(ui.getByTestId("acp-reconnect")).toHaveTextContent("Research CLI · failed");
    expect(ui.getByTestId("assistant-model-picker")).toHaveAttribute("data-acp-status", "error");
  });

  it.each([
    [null, "Research CLI"],
    ["house-model", "house-model"],
  ])("names the model as %s on the picker when the agent offers no model list", async (modelId, label) => {
    snapshots.saved = { session: session("saved", { controls: { modelId, modelConfigId: null, models: [] } }), permissions: [] };
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await readyComposer(ui);

    await waitFor(() => expect(ui.getByTestId("assistant-model-picker")).toHaveTextContent(label));
  });

  it.each([
    ["connecting", "connecting", "busy"],
    ["cancelling", "cancelling", "busy"],
    ["cancelled", "cancelled", "idle"],
  ] as const)("describes a %s conversation on the picker's status dot", async (status, label, tone) => {
    snapshots.saved = { session: session("saved", { status }), permissions: [] };
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);

    await waitFor(() => expect(ui.getByTestId("assistant-model-picker")).toHaveAttribute("data-acp-status", tone));
    expect(ui.getByTestId("assistant-model-picker")).toHaveAccessibleDescription(`Research CLI · ${label}`);
  });

  it("disables stop while the agent is already cancelling", async () => {
    snapshots.saved = { session: session("saved", { status: "cancelling" }), permissions: [] };
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);

    expect(await ui.findByRole("button", { name: enAi.composer.stopping })).toBeDisabled();
  });

  it("names the conversation's agent when it is missing from the catalog", async () => {
    vi.mocked(acpCatalog).mockResolvedValue([]);
    snapshots.saved = {
      session: session("saved", { agentId: "retired", status: "auth_required" }),
      permissions: [{ id: "request", sessionId: "saved", turnId: "turn", title: "Read notes?", toolCallId: "tool", options: [{ optionId: "allow-once", name: "Allow once", kind: "allow_once" }], expiresAt: Date.now() + 60_000 }],
    };
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);

    expect(await ui.findByText(enAi.acp.signInFallback)).toBeInTheDocument();
    expect(ui.getByTestId("assistant-model-picker")).toHaveAccessibleDescription("retired · auth required");
    expect(ui.queryByTestId("approval-strip")).not.toBeInTheDocument();
  });

  it("shows a generic starting state before any agent is known", async () => {
    vi.mocked(acpCatalog).mockResolvedValue([]);
    snapshots = {};
    useAcpSessionsStore.setState({ activeByProject: {}, starting: { paper: true } });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);

    expect(await ui.findByTestId("acp-connecting")).toHaveTextContent(
      enAi.acp.starting.replace("{{agent}}", enAi.acp.startingFallback),
    );
  });

  it("says the terminal is full when a terminal sign-in cannot open a tab", async () => {
    vi.mocked(acpCatalog).mockResolvedValue([
      agent("fixture", { cli: { command: "research-fixture", displayName: "Research CLI", path: "/tools/research-fixture", version: null, signInCommand: "research-fixture" } }),
    ]);
    snapshots.saved = {
      session: session("saved", { status: "auth_required", authMethods: [{ id: "terminal", name: "Sign in from the terminal", description: null, kind: "terminal" }] }),
      permissions: [],
    };
    const tabs: TerminalTab[] = Array.from({ length: 10 }, (_, index) => ({
      id: `tab-${index}`, index, title: `Terminal ${index}`, color: null, autoStart: false, bell: false, oscTitle: null,
    }));
    useTerminalsStore.setState({ projectId: "paper", tabs, activeId: "tab-0", counters: { paper: 10 } });
    vi.mocked(acpSignInCommand).mockResolvedValue({ title: "Sign in", program: "/tools/research-fixture", args: ["login"], env: {} });
    const infoUnique = vi.spyOn(toast, "infoUnique").mockImplementation(() => 0);
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);

    fireEvent.click(await ui.findByRole("button", { name: "Sign in from the terminal in the terminal" }));

    await waitFor(() => expect(infoUnique).toHaveBeenCalledWith("terminal-limit", enWorkspace.terminal.limitReached));
    expect(acpSignInCommand).toHaveBeenCalledWith("paper", "fixture", "saved", "terminal");
    expect(useTerminalsStore.getState().tabs).toHaveLength(10);
    expect(useSettingsStore.getState().terminalOpen).toBe(false);
    expect(ui.queryByText(enAi.acp.signIn.afterTerminal)).toBeNull();
    infoUnique.mockRestore();
  });

  it("keeps the reader's place when they scroll up while new activity arrives", async () => {
    let emit: (value: AcpEvent) => void = () => {};
    vi.mocked(onAcpEvent).mockImplementation(async (listener) => { emit = listener; return () => {}; });
    history.saved = [event(1, "agent_message_chunk", { content: { type: "text", text: "First answer." } })];
    snapshots.saved = { session: session("saved", { lastSequence: 1 }), permissions: [] };
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await ui.findByText("First answer.");
    const scroller = scrolledUp(ui);

    act(() => emit(event(2, "agent_message_chunk", { content: { type: "text", text: " More detail." } })));
    await ui.findByText(/More detail/u);

    expect(scroller.scrollTop).toBe(100);
  });

  it("takes a reader who scrolled up to the message they send", async () => {
    let emit: (value: AcpEvent) => void = () => {};
    vi.mocked(onAcpEvent).mockImplementation(async (listener) => { emit = listener; return () => {}; });
    history.saved = [event(1, "agent_message_chunk", { content: { type: "text", text: "First answer." } })];
    snapshots.saved = { session: session("saved", { lastSequence: 1 }), permissions: [] };
    vi.mocked(acpPrompt).mockImplementation(async () => {
      emit(event(2, "user_message", { text: "A follow-up" }));
      return { session: session("saved", { status: "running", lastSequence: 2 }), permissions: [] };
    });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await ui.findByText("First answer.");
    const scroller = scrolledUp(ui);

    typeMessage(ui.getByTestId("ai-composer-input"), "A follow-up");
    fireEvent.keyDown(ui.getByTestId("ai-composer-input"), { key: "Enter" });
    await ui.findByText("A follow-up");

    await waitFor(() => expect(scroller.scrollTop).not.toBe(100));
  });
});

function scrolledUp(ui: ReturnType<typeof render>): HTMLElement {
  const scroller = ui.container.querySelector<HTMLElement>("[data-keep-scroll]");
  if (!scroller) throw new Error("The conversation scroller is missing.");
  Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 2000 });
  Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 400 });
  scroller.scrollTop = 100;
  fireEvent.scroll(scroller);
  return scroller;
}

describe("ACP composer on the shared composer (0.4.8)", () => {
  it("lets the user type while the agent connects and sends when it is ready", async () => {
    let emit: (value: AcpEvent) => void = () => {};
    vi.mocked(onAcpEvent).mockImplementation(async (listener) => { emit = listener; return () => {}; });
    snapshots.saved = { session: session("saved", { status: "connecting" }), permissions: [] };
    vi.mocked(acpPrompt).mockResolvedValue({ session: session("saved", { status: "running", lastSequence: 2 }), permissions: [] });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);
    await waitFor(() => expect(composer).toHaveAttribute("placeholder", enAi.acp.composerPlaceholderConnecting));

    typeMessage(composer, "Outline the paper");
    fireEvent.keyDown(composer, { key: "Enter" });
    expect(await ui.findByTestId("acp-queued")).toHaveTextContent(enAi.acp.queue.queuedConnecting);
    expect(composer).toHaveValue("");
    expect(acpPrompt).not.toHaveBeenCalled();

    snapshots.saved = { session: session("saved", { status: "ready", lastSequence: 1 }), permissions: [] };
    act(() => emit(event(1, "status", { status: "ready" })));
    await waitFor(() => expect(acpPrompt).toHaveBeenCalledExactlyOnceWith("paper", "saved", input("Outline the paper")));
    await waitFor(() => expect(ui.queryByTestId("acp-queued")).toBeNull());
  });

  it("queues a message during a turn and shows it as queued", async () => {
    snapshots.saved = { session: session("saved", { status: "running" }), permissions: [] };
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);

    typeMessage(composer, "Also check the figures");
    fireEvent.keyDown(composer, { key: "Enter" });

    const queued = await ui.findByTestId("acp-queued");
    expect(queued).toHaveTextContent("Also check the figures");
    expect(queued).toHaveTextContent("Queued: sends when the agent finishes");
    expect(useAcpSessionsStore.getState().queues.saved?.map((item) => item.text)).toEqual(["Also check the figures"]);
    expect(acpPrompt).not.toHaveBeenCalled();
    fireEvent.click(ui.getByRole("button", { name: enAi.acp.queue.remove }));
    await waitFor(() => expect(ui.queryByTestId("acp-queued")).toBeNull());
  });

  it("starts a conversation when Enter is pressed without one", async () => {
    snapshots = {};
    useAcpSessionsStore.setState({ activeByProject: {} });
    vi.mocked(acpStart).mockImplementation(async () => {
      snapshots.fresh = { session: session("fresh", { status: "ready" }), permissions: [] };
      return snapshots.fresh;
    });
    vi.mocked(acpPrompt).mockResolvedValue({ session: session("fresh", { status: "running", lastSequence: 1 }), permissions: [] });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);
    await waitFor(() => expect(composer).toHaveAttribute("placeholder", enAi.composer.placeholderNewThread));

    typeMessage(composer, "Hello");
    fireEvent.keyDown(composer, { key: "Enter" });

    await waitFor(() => expect(acpStart).toHaveBeenCalledWith("paper", "fixture"));
    await waitFor(() => expect(acpPrompt).toHaveBeenCalledExactlyOnceWith("paper", "fresh", input("Hello")));
  });

  it("gives the first message back when the conversation cannot start", async () => {
    snapshots = {};
    useAcpSessionsStore.setState({ activeByProject: {} });
    vi.mocked(acpStart).mockRejectedValue(new Error("The agent could not start."));
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);

    typeMessage(composer, "Hello");
    fireEvent.keyDown(composer, { key: "Enter" });

    expect(await ui.findByTestId("acp-banner-error")).toHaveTextContent("The agent could not start.");
    await waitFor(() => expect(composer).toHaveValue("Hello"));
    expect(acpPrompt).not.toHaveBeenCalled();
  });

  it("cancels a start that hangs and gives the first message back without an error", async () => {
    snapshots = {};
    useAcpSessionsStore.setState({ activeByProject: {} });
    const started = deferred<AcpSnapshot>();
    vi.mocked(acpStart).mockReturnValue(started.promise);
    vi.mocked(acpCancelStart).mockImplementation(async () => {
      started.reject(`${APP_ERROR_PREFIX}${JSON.stringify({ code: "acp.start.cancelled", params: {}, detail: null })}`);
      return true;
    });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);

    typeMessage(composer, "Hello");
    fireEvent.keyDown(composer, { key: "Enter" });
    const starting = await ui.findByTestId("acp-starting");
    expect(ui.getByText("Hello")).toBeInTheDocument();
    fireEvent.click(within(starting).getByRole("button", { name: enCommon.actions.cancel }));

    await waitFor(() => expect(ui.queryByTestId("acp-starting")).toBeNull());
    expect(acpCancelStart).toHaveBeenCalledExactlyOnceWith("paper");
    await waitFor(() => expect(composer).toHaveValue("Hello"));
    expect(ui.getAllByText("Hello").filter((shown) => shown !== composer && !shown.dataset.token)).toEqual([]);
    expect(ui.queryByRole("alert")).toBeNull();
    expect(acpPrompt).not.toHaveBeenCalled();
  });

  it("offers no cancel while nothing is starting", async () => {
    snapshots = {};
    useAcpSessionsStore.setState({ activeByProject: {} });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await readyComposer(ui);
    expect(ui.queryByRole("button", { name: enCommon.actions.cancel })).toBeNull();
  });

  it("keeps typing possible while sign-in is needed but does not send", async () => {
    snapshots.saved = { session: session("saved", { status: "auth_required" }), permissions: [] };
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);

    typeMessage(composer, "Draft the abstract");
    fireEvent.keyDown(composer, { key: "Enter" });

    expect(composer).toHaveValue("Draft the abstract");
    expect(ui.getByRole("button", { name: enAi.composer.send })).toBeDisabled();
    expect(acpPrompt).not.toHaveBeenCalled();
  });

  it("sends a skill picked in the skill token form and clears it", async () => {
    skillState.data = [skill({ id: "oleafly-literature-sweep", name: "Literature sweep" })];
    vi.mocked(acpPrompt).mockResolvedValue({ session: { ...session(), lastSequence: 1 }, permissions: [] });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);

    fireEvent.click(await ui.findByTestId("assistant-home-card-oleafly-literature-sweep"));
    expect(composer).toHaveValue("/oleafly-literature-sweep ");
    typeMessage(composer, "/oleafly-literature-sweep Find related work on solvers");
    fireEvent.keyDown(composer, { key: "Enter" });

    await waitFor(() => expect(acpPrompt).toHaveBeenCalledExactlyOnceWith(
      "paper", "saved", input("Find related work on solvers", { skillId: "oleafly-literature-sweep" }),
    ));
    expect(composer).toHaveValue("");
  });

  it("puts the skill token back with the text when the prompt never reached the agent", async () => {
    skillState.data = [skill({ id: "oleafly-literature-sweep", name: "Literature sweep" })];
    vi.mocked(acpPrompt).mockRejectedValue(new Error("The agent refused the prompt."));
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);
    typeMessage(composer, "/oleafly-literature-sweep Survey the field");
    fireEvent.keyDown(composer, { key: "Enter" });

    await waitFor(() => expect(composer).toHaveValue("/oleafly-literature-sweep Survey the field"));
  });

  it("keeps the draft of each agent separate", async () => {
    snapshots = {};
    useAcpSessionsStore.setState({ activeByProject: {} });
    const second = agent("second", { definition: { ...agent().definition, id: "second", name: "Second CLI" } });
    vi.mocked(acpCatalog).mockResolvedValue([agent(), second]);
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);
    await waitFor(() => expect(useAcpSessionsStore.getState().catalog).toHaveLength(2));

    typeMessage(composer, "Draft for the fixture agent");
    act(() => useAcpSessionsStore.getState().setComposer("paper", { agentId: "second" }));
    await waitFor(() => expect(ui.getByTestId("ai-composer-input")).toHaveValue(""));
    typeMessage(ui.getByTestId("ai-composer-input"), "Draft for the second agent");
    act(() => useAcpSessionsStore.getState().setComposer("paper", { agentId: "fixture" }));

    await waitFor(() => expect(ui.getByTestId("ai-composer-input")).toHaveValue("Draft for the fixture agent"));
    expect(useComposerDrafts.getState().drafts[acpComposerId("paper", "second")]?.text).toBe("Draft for the second agent");
    expect(acpStart).not.toHaveBeenCalled();
  });

  it("leaves the remote sentence of a Hermes session over SSH to the title's tooltip, not a banner", async () => {
    snapshots.saved = { session: session("saved", { remote: { host: "lab.example.org", folder: "/srv/paper" } }), permissions: [] };
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);

    await waitFor(() => expect(useAcpSessionsStore.getState().sessions.saved?.remote?.host).toBe("lab.example.org"));
    expect(ui.queryByTestId("acp-remote-banner")).toBeNull();
    expect(ui.container).not.toHaveTextContent(enAi.acp.remote.banner.replace("{{host}}", "lab.example.org"));
  });

  it("keeps an agent's question in the panel while its approval docks on the composer", async () => {
    snapshots.saved = {
      session: session("saved", { status: "running" }),
      permissions: [{ id: "request", sessionId: "saved", turnId: "turn", title: "Read notes?", toolCallId: "tool", options: [{ optionId: "allow-once", name: "Allow once", kind: "allow_once" }], expiresAt: Date.now() + 60_000 }],
      elicitations: [{ id: "ask", mode: "form", message: "Which venue?", url: null, fields: [], sessionId: "saved", toolCallId: null, expiresAt: Date.now() + 60_000 }],
    };
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);

    expect(await ui.findByTestId("acp-elicitation")).toHaveTextContent("Which venue?");
    expect(await ui.findByTestId("approval-approve")).toBeInTheDocument();
    expect(ui.getByTestId("acp-elicitation").contains(ui.getByTestId("approval-strip"))).toBe(false);
  });
});

describe("ACP drafts, failed sends and queued messages", () => {
  const queuedDraft = { attachments: [], mentions: [], selections: [], skill: null };

  it("sends only the files that are ready and drops the chip of one that could not be prepared", async () => {
    vi.mocked(acpPrompt).mockResolvedValue({ session: { ...session(), lastSequence: 1 }, permissions: [] });
    useComposerDrafts.getState().setAttachments(composerId, [
      stored("paper.pdf", "pdf", "ab12"),
      { ...stored("photo.heic", "image", ""), status: "error", error: "Cannot read it.", sha256: undefined },
    ]);
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);
    typeMessage(composer, "Summarise the PDF");
    fireEvent.click(ui.getByRole("button", { name: enAi.composer.send }));

    await waitFor(() => expect(acpPrompt).toHaveBeenCalledExactlyOnceWith("paper", "saved", input("Summarise the PDF", {
      files: [{ kind: "stored", sha256: "ab12", name: "paper.pdf", mime: "application/pdf" }],
    })));
    await waitFor(() => expect(ui.queryByRole("button", { name: "Remove photo.heic" })).toBeNull());
    expect(ui.queryByRole("alert")).toBeNull();
  });

  it("puts a message that failed to send before what was typed since", async () => {
    const failing = deferred<AcpSnapshot>();
    vi.mocked(acpPrompt).mockReturnValue(failing.promise);
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);
    typeMessage(composer, "The first message");
    fireEvent.click(ui.getByRole("button", { name: enAi.composer.send }));
    await waitFor(() => expect(composer).toHaveValue(""));
    typeMessage(composer, "Already typing the next one");

    await act(async () => {
      failing.reject(new Error("The connection dropped."));
    });

    await waitFor(() => expect(composer).toHaveValue("The first message\n\nAlready typing the next one"));
  });

  it("lets a failed queued message be edited, with its text back in the box", async () => {
    useAcpSessionsStore.setState({
      queues: { saved: [{ ...queuedDraft, id: "q1", text: "Check the figures", failed: true }] },
    });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);
    expect(await ui.findByTestId("acp-queued")).toHaveTextContent(enAi.acp.queue.sendFailed);

    fireEvent.click(ui.getByRole("button", { name: enAi.acp.queue.edit }));

    expect(ui.queryByTestId("acp-queued")).toBeNull();
    expect(composer).toHaveValue("Check the figures");
    expect(useAcpSessionsStore.getState().queues.saved).toEqual([]);
  });

  it("sends a failed queued message again", async () => {
    vi.mocked(acpPrompt).mockResolvedValue({ session: { ...session(), status: "running", lastSequence: 1 }, permissions: [] });
    useAcpSessionsStore.setState({
      queues: { saved: [{ ...queuedDraft, id: "q1", text: "Check the figures", failed: true }, { ...queuedDraft, id: "q2", text: "Then the tables" }] },
    });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await readyComposer(ui);

    fireEvent.click(await ui.findByRole("button", { name: enAi.acp.queue.retry }));

    await waitFor(() => expect(acpPrompt).toHaveBeenCalledWith("paper", "saved", input("Check the figures")));
    await waitFor(() => expect(useAcpSessionsStore.getState().queues.saved?.map((item) => item.id)).not.toContain("q1"));
  });

  it("keeps a separate draft for each conversation", async () => {
    snapshots.second = { session: session("second", { title: "Second conversation" }), permissions: [] };
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);
    typeMessage(composer, "For the first conversation");

    await act(async () => {
      await useAcpSessionsStore.getState().open("paper", "second");
    });
    await waitFor(() => expect(ui.getByTestId("ai-composer-input")).toHaveValue(""));
    typeMessage(ui.getByTestId("ai-composer-input"), "For the second one");

    await act(async () => {
      await useAcpSessionsStore.getState().open("paper", "saved");
    });
    await waitFor(() => expect(ui.getByTestId("ai-composer-input")).toHaveValue("For the first conversation"));
    expect(useComposerDrafts.getState().drafts[acpComposerId("paper", "fixture", "second")]?.text).toBe("For the second one");
  });

  it("keeps what was typed before an agent was chosen", async () => {
    snapshots = {};
    useAcpSessionsStore.setState({ activeByProject: {} });
    useComposerDrafts.getState().setText(acpComposerId("paper", null), "Typed while the agents loaded");
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);

    await waitFor(() => expect(ui.getByTestId("ai-composer-input")).toHaveValue("Typed while the agents loaded"));
    expect(useComposerDrafts.getState().drafts[acpComposerId("paper", null)]).toBeUndefined();
    expect(useComposerDrafts.getState().drafts[acpComposerId("paper", "fixture")]?.text).toBe("Typed while the agents loaded");
  });

  it("carries the draft into the conversation it starts", async () => {
    snapshots = {};
    useAcpSessionsStore.setState({ activeByProject: {} });
    vi.mocked(acpStart).mockResolvedValue({ session: session("fresh"), permissions: [] });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);
    typeMessage(composer, "Plan the experiments");
    await waitFor(() => expect(ui.getByRole("button", { name: "New conversation" })).toBeEnabled());

    fireEvent.click(ui.getByRole("button", { name: "New conversation" }));

    await waitFor(() => expect(acpStart).toHaveBeenCalledExactlyOnceWith("paper", "fixture"));
    await waitFor(() => expect(ui.getByTestId("ai-composer-input")).toHaveValue("Plan the experiments"));
    expect(useComposerDrafts.getState().drafts[acpComposerId("paper", "fixture", "fresh")]?.text).toBe("Plan the experiments");
  });

  it("does not switch back to the conversation that was active before the panel finished loading", async () => {
    snapshots.second = { session: session("second", { title: "Second conversation" }), permissions: [] };
    const loading = deferred<AcpSnapshot["session"][]>();
    const { acpSessions: sessionsMock } = await import("@/lib/acp");
    vi.mocked(sessionsMock).mockReturnValue(loading.promise);
    render(<AcpWorkspaceAssistant projectId="paper" />);
    await waitFor(() => expect(sessionsMock).toHaveBeenCalled());

    act(() => useAcpSessionsStore.getState().setActive("paper", "second"));
    await act(async () => {
      loading.resolve([session("saved"), session("second", { title: "Second conversation" })]);
    });

    await waitFor(() => expect(acpSnapshot).toHaveBeenCalledWith("paper", "second"));
    expect(acpSnapshot).not.toHaveBeenCalledWith("paper", "saved");
    expect(useAcpSessionsStore.getState().activeByProject.paper).toBe("second");
  });

  it("shows the session status as a dot on the picker that stops pulsing when motion is reduced", async () => {
    snapshots.saved = { session: session("saved", { status: "running" }), permissions: [] };
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);

    const dot = await ui.findByTestId("assistant-model-status");
    await waitFor(() => expect(dot).toHaveAttribute("data-tone", "busy"));
    expect(dot.className).toContain("motion-safe:animate-pulse");
    expect(dot.className).not.toMatch(/(^|\s)animate-pulse/);
  });
});

describe("ACP composer context chips", () => {
  const note = { id: "note:n1", kind: "test-note", refId: "n1", label: "Note on page 2" };
  const expand = vi.fn();
  const sent = vi.fn();
  let unregister: () => void = () => {};
  const selection = { path: "main.tex", text: "Note on page 2 (main.tex):\n```\nFix the sign in n1\n```" };

  beforeEach(() => {
    expand.mockImplementation(async (_projectId: string, refIds: readonly string[]) =>
      refIds.map((refId) => ({ refId, path: "main.tex", text: `Fix the sign in ${refId}` })),
    );
    unregister = registerComposerContextKind("test-note", { expand, sent });
    useAgentHandoffStore.setState({ pendingPrompt: null, autoSend: false, pendingImages: [], pendingContext: [], target: "built-in" });
  });
  afterEach(() => unregister());

  it("sends many chips as one selection, so they don't count against the attachment limit", async () => {
    vi.mocked(acpPrompt).mockResolvedValue({ session: { ...session(), lastSequence: 1 }, permissions: [] });
    const notes = Array.from({ length: 11 }, (_, index) => ({
      id: `note:n${index}`,
      kind: "test-note",
      refId: `n${index}`,
      label: `Note ${index}`,
    }));
    useComposerDrafts.getState().addContext(composerId, notes);
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await readyComposer(ui);
    fireEvent.click(ui.getByRole("button", { name: enAi.composer.send }));
    await waitFor(() => expect(acpPrompt).toHaveBeenCalledTimes(1));
    const sentInput = vi.mocked(acpPrompt).mock.calls[0]?.[2] as { selections: { path: string | null; text: string }[] };
    expect(sentInput.selections).toHaveLength(1);
    expect(sentInput.selections[0]?.path).toBeNull();
    expect(sentInput.selections[0]?.text).toContain("Fix the sign in n10");
  });

  it("sends a chip-only draft as a real selection and marks it sent", async () => {
    vi.mocked(acpPrompt).mockResolvedValue({ session: { ...session(), lastSequence: 1 }, permissions: [] });
    useComposerDrafts.getState().addContext(composerId, [note]);
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    await readyComposer(ui);
    expect(await ui.findByTestId("composer-context-chip")).toHaveTextContent("Note on page 2");

    fireEvent.click(ui.getByRole("button", { name: enAi.composer.send }));

    await waitFor(() => expect(acpPrompt).toHaveBeenCalledExactlyOnceWith("paper", "saved", input("", { selections: [selection] })));
    expect(expand).toHaveBeenCalledExactlyOnceWith("paper", ["n1"]);
    await waitFor(() => expect(sent).toHaveBeenCalledExactlyOnceWith("paper", ["n1"]));
    expect(ui.queryByTestId("composer-context-chip")).toBeNull();
    expect(useComposerDrafts.getState().drafts[composerId]).toBeUndefined();
  });

  it("restores the chip and does not mark it sent when the prompt never reached the agent", async () => {
    vi.mocked(acpPrompt).mockRejectedValue(new Error("The agent refused the prompt."));
    useComposerDrafts.getState().addContext(composerId, [note]);
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);
    typeMessage(composer, "Please fix");
    fireEvent.keyDown(composer, { key: "Enter" });

    expect(await ui.findByRole("alert")).toHaveTextContent("The agent refused the prompt.");
    expect(acpPrompt).toHaveBeenCalledWith("paper", "saved", input("Please fix", { selections: [selection] }));
    expect(composer).toHaveValue("Please fix");
    expect(await ui.findByTestId("composer-context-chip")).toHaveTextContent("Note on page 2");
    expect(sent).not.toHaveBeenCalled();
  });

  it("keeps the chip and says so when its context cannot be read", async () => {
    expand.mockRejectedValue(new Error("source missing"));
    useComposerDrafts.getState().addContext(composerId, [note]);
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);
    typeMessage(composer, "Please fix");
    fireEvent.keyDown(composer, { key: "Enter" });

    expect(await ui.findByRole("alert")).toHaveTextContent(enAi.composer.contextFailed);
    expect(acpPrompt).not.toHaveBeenCalled();
    expect(composer).toHaveValue("Please fix");
    expect(await ui.findByTestId("composer-context-chip")).toBeInTheDocument();
    expect(sent).not.toHaveBeenCalled();
  });

  it("marks a queued message's context sent once it goes out after the turn", async () => {
    let emit: (value: AcpEvent) => void = () => {};
    vi.mocked(onAcpEvent).mockImplementation(async (listener) => { emit = listener; return () => {}; });
    vi.mocked(acpPrompt).mockResolvedValue({ session: session("saved", { status: "running", lastSequence: 1 }), permissions: [] });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" />);
    const composer = await readyComposer(ui);

    typeMessage(composer, "First question");
    fireEvent.keyDown(composer, { key: "Enter" });
    await waitFor(() => expect(composer).toHaveAttribute("placeholder", enAi.acp.composerPlaceholderRunning));
    act(() => useComposerDrafts.getState().addContext(composerId, [note]));
    typeMessage(composer, "Then this");
    fireEvent.keyDown(composer, { key: "Enter" });

    const queued = await ui.findByTestId("acp-queued");
    expect(queued).toHaveTextContent("Then this");
    expect(within(queued).queryByRole("button", { name: enAi.chat.queue.sendNow })).toBeNull();
    expect(ui.queryByTestId("composer-context-chip")).toBeNull();
    expect(sent).not.toHaveBeenCalled();

    snapshots.saved = { session: session("saved", { status: "ready", lastSequence: 2 }), permissions: [] };
    act(() => emit(event(2, "turn_complete", { stopReason: "end_turn" })));
    await waitFor(() => expect(acpPrompt).toHaveBeenCalledTimes(2));
    expect(acpPrompt).toHaveBeenLastCalledWith("paper", "saved", input("Then this", { selections: [selection] }));
    await waitFor(() => expect(sent).toHaveBeenCalledExactlyOnceWith("paper", ["n1"]));
  });

  it("puts handed-off context in the composer with an empty box", async () => {
    useAgentHandoffStore.setState({ pendingPrompt: "", autoSend: false, pendingImages: [], pendingContext: [note], target: "acp" });
    const ui = render(<AcpWorkspaceAssistant projectId="paper" acceptsHandoff />);
    const composer = await readyComposer(ui);

    expect(await ui.findByTestId("composer-context-chip")).toHaveTextContent("Note on page 2");
    expect(useAgentHandoffStore.getState().pendingPrompt).toBeNull();
    expect(composer).toHaveValue("");
    expect(acpPrompt).not.toHaveBeenCalled();
  });
});
