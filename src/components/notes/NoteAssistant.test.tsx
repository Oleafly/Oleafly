// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AcpWorkspaceAssistantProps } from "@/components/ai/acp/AcpWorkspaceAssistant";
import type { AssistantLayoutParts, AssistantScopeValue } from "@/components/ai/assistant-scope";
import type { ChatComposerHandle } from "@/components/ai/composer/ChatComposer";
import { pickAgent, pickBuiltInModel } from "@/components/ai/model-picker/runtime-pick";
import { loadNamespace } from "@/i18n";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import enNotes from "@/i18n/locales/en/notes.json" with { type: "json" };
import type { AcpAgentStatus, AcpEvent, AcpSession } from "@/lib/acp";
import { useAcpAgentMemory } from "@/store/acp-agent-memory";
import { acpComposerId, useAcpSessionsStore, type AcpSelection } from "@/store/acp-sessions";
import { selectScopeRuntime, useAssistantRuntimeStore } from "@/store/assistant-runtime";
import { useChatsStore } from "@/store/chats";
import { builtinComposerId, useComposerDrafts } from "@/store/composer-drafts";
import { beginChatRun, activeChatRun, endChatRun, WORKSPACE_ASSISTANT_SCOPE } from "@/components/ai/chat-run-registry";
import { NoteAssistant, type NoteAssistantHandle, type NoteEditorBridge } from "./NoteAssistant";
import { registerNoteEditor as registerOpenEditor } from "@/lib/open-note-editors";
import { pendingBatches, registerNoteEditor, resetPendingSuggestionsForTest } from "./note-pending-suggestions";
import { NotesDataProvider, type NotesData } from "./notes-data";
import type { NoteItem } from "./types";
import { fakeNotesData } from "./tests/notes-data-fixture";
import "./tests/setup";
import { useNotesPrefsStore } from "@/store/notes-prefs";

const ui = vi.hoisted(() => ({
  scope: null as AssistantScopeValue | null,
  parts: {} as Partial<AssistantLayoutParts>,
  acpParts: {} as Partial<AssistantLayoutParts>,
  handle: {
    focus: vi.fn(),
    setCaret: vi.fn(),
    insertText: vi.fn(),
    openFilePicker: vi.fn(),
    isEmpty: vi.fn(() => true),
    shellElement: vi.fn(() => null),
  },
  acpProps: null as null | AcpWorkspaceAssistantProps,
}));

const tauri = vi.hoisted(() => ({
  listFiles: vi.fn(async () => [{ path: "assets/plot.png", is_dir: false }]),
  listNoteTags: vi.fn(async () => []),
  noteFacts: vi.fn(async () => [{ id: "note-1", noteId: "link-1" }]),
  noteSearch: vi.fn(async () => []),
}));
const acpLib = vi.hoisted(() => ({ acpCancel: vi.fn(async () => {}) }));
const listeners = vi.hoisted(() => ({ attach: vi.fn(async () => () => {}) }));

vi.mock("@/lib/tauri", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tauri")>()), ...tauri }));
vi.mock("@/lib/acp", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/acp")>()), ...acpLib }));
vi.mock("@/store/acp-sessions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/store/acp-sessions")>()),
  attachAcpListeners: listeners.attach,
}));

vi.mock("./note-selection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./note-selection")>()),
  noteClipboardText: () => "Ratio 0.75.",
}));

vi.mock("@/components/ai/ChatCore", async () => {
  const { useProvidedAssistantScope } = await import("@/components/ai/assistant-scope");
  const { createElement } = await import("react");
  const { History, Plus, Settings2, Wrench } = await import("lucide-react");
  return {
    ChatCore: () => {
      const scope = useProvidedAssistantScope();
      ui.scope = scope;
      if (scope?.composer?.handle) {
        (scope.composer.handle as { current: ChatComposerHandle | null }).current = ui.handle;
      }
      const card = createElement(
        "div",
        { "data-composer-shell": "" },
        scope?.composer?.cornerAction,
        createElement("textarea", { "aria-label": "Message OpenAI", placeholder: scope?.composer?.placeholder }),
      );
      const parts: AssistantLayoutParts = {
        working: false,
        hasMessages: false,
        scrollRef: { current: null },
        onScroll: () => {},
        composer: createElement("div", { "data-chat-composer": "" }, scope?.composer?.cardWrapper?.(card) ?? card),
        dialogs: null,
        newChat: vi.fn(),
        openHistory: vi.fn(),
        stop: vi.fn(),
        chatCount: 0,
        setup: null,
        runtime: "built-in",
        phase: "idle",
        label: "AI assistant",
        timeline: createElement("p", null, "Messages here"),
        notices: [],
        header: {
          title: null,
          untitledLabel: enAi.history.untitled,
          menu: [],
          actions: [
            { id: "new-chat", label: enAi.header.newChat, icon: Plus, onSelect: () => ui.parts.newChat?.() },
            { id: "history", label: enAi.header.chatHistory, icon: History, onSelect: () => ui.parts.openHistory?.() },
            { id: "tools", label: "Tools · 3 of 4 enabled", icon: Wrench, onSelect: () => {} },
            { id: "settings", label: enAi.header.settings, icon: Settings2, onSelect: () => {} },
          ],
        },
        ...ui.parts,
      };
      return createElement("div", { "data-testid": "chat-core" }, scope?.layout?.render(parts));
    },
  };
});

vi.mock("@/components/ai/acp/AcpWorkspaceAssistant", async () => {
  const { createElement } = await import("react");
  const { History, Plus, Settings2 } = await import("lucide-react");
  const { useAcpSessionsStore: sessions } = await import("@/store/acp-sessions");
  const { acpCancel } = await import("@/lib/acp");
  return {
    AcpWorkspaceAssistant: (props: AcpWorkspaceAssistantProps) => {
      ui.acpProps = props;
      const key = props.slot ?? props.projectId;
      const sessionId = sessions((state) => state.activeByProject[key] ?? null);
      const status = sessions((state) => (sessionId ? state.sessions[sessionId]?.status : undefined));
      const card = createElement(
        "div",
        { "data-composer-shell": "" },
        props.composerCornerAction,
        createElement("textarea", { "aria-label": "Message Claude Code", placeholder: props.noteOverrides?.placeholders?.ready }),
      );
      const parts: AssistantLayoutParts = {
        working: status === "running" || status === "cancelling",
        hasMessages: false,
        scrollRef: { current: null },
        onScroll: () => {},
        composer: createElement("div", { "data-chat-composer": "" }, props.composerCardWrapper?.(card) ?? card),
        dialogs: null,
        newChat: () => {},
        openHistory: () => {},
        stop: () => {
          if (sessionId) void acpCancel(props.projectId, sessionId);
        },
        chatCount: 0,
        setup: null,
        runtime: "acp",
        phase: "idle",
        label: "CLI agent assistant",
        timeline: createElement("p", null, "Agent messages"),
        notices: [],
        header: {
          title: null,
          untitledLabel: enAi.acp.untitledConversation,
          menu: [],
          actions: [
            { id: "new-conversation", label: enAi.acp.newConversation, icon: Plus, onSelect: () => ui.acpParts.newChat?.() },
            { id: "history", label: enAi.header.chatHistory, icon: History, onSelect: () => ui.acpParts.openHistory?.() },
            { id: "agent-setup", label: enAi.acp.agentSetup, icon: Settings2, onSelect: () => {} },
          ],
        },
        ...ui.acpParts,
      };
      return createElement("div", { "data-testid": "acp-assistant", "data-project": props.projectId, "data-slot": props.slot }, props.layout?.render(parts));
    },
  };
});

const NOTE: NoteItem = { id: "note-1", title: "Masks", project: "Encoder study", updatedAt: 1, author: "you", summary: "" };
const LINKED: NoteItem = { ...NOTE, relatedProjectId: "paper" };
const SOURCE = "---\ntitle: Masks\nid: link-1\n---\n\nRatio 0.75.";
const AGENT = {
  definition: { id: "claude", name: "Claude Code" },
  installed: true,
  executable: "/bin/claude",
} as unknown as AcpAgentStatus;

function data(extra: Partial<NotesData> = {}): NotesData {
  return fakeNotesData({
    notes: [NOTE, { ...NOTE, id: "note-2", title: "Ablations" }],
    projects: [{ id: "paper", name: "Encoder paper" }],
    loadNote: vi.fn(async (id: string) => ({ text: `# ${id}`, version: "v" })),
    ...extra,
  });
}

function bridge(): NoteEditorBridge & { propose: ReturnType<typeof vi.fn> } {
  return { readSource: () => SOURCE, pending: () => 0, propose: vi.fn(() => 1) };
}

function show(options: { note?: NoteItem; notes?: NotesData; bridge?: NoteEditorBridge; viewOnly?: boolean } = {}) {
  const ref = createRef<NoteAssistantHandle>();
  const scope = { current: document.createElement("div") };
  const editor = options.bridge ?? bridge();
  const view = render(
    <NotesDataProvider value={options.notes ?? data()}>
      <NoteAssistant
        ref={ref}
        note={options.note ?? NOTE}
        bridge={editor}
        shortcutScope={scope}
        viewOnly={options.viewOnly}
      />
    </NotesDataProvider>,
  );
  return { ...view, ref, editor };
}

function session(id: string, status: AcpSession["status"]): AcpSession {
  return { id, projectId: "paper", agentId: "claude", status, lastSequence: 0 } as AcpSession;
}

function useCli() {
  useAssistantRuntimeStore.getState().setScopeRuntime("note:note-1", "acp");
}

function conversation() {
  return screen.queryByRole("region", { name: enNotes.assistant.conversation });
}

beforeAll(async () => {
  await loadNamespace("ai");
});

const initialPrefs = useNotesPrefsStore.getState();

beforeEach(() => {
  useAcpAgentMemory.setState({ controls: {}, chosen: {} });
  useNotesPrefsStore.setState(initialPrefs, true);
  localStorage.clear();
  ui.scope = null;
  ui.parts = {};
  ui.acpParts = {};
  ui.acpProps = null;
  for (const fn of Object.values(ui.handle)) fn.mockClear();
  acpLib.acpCancel.mockClear();
  useAssistantRuntimeStore.setState({ runtime: "built-in", runtimeByScope: {} });
  useAcpSessionsStore.setState({ catalog: [], sessions: {}, activeByProject: {}, events: {}, composers: {} });
  vi.spyOn(useAcpSessionsStore.getState(), "refreshCatalog").mockResolvedValue(true);
  useChatsStore.setState({ shownByScope: {} });
  useComposerDrafts.setState({ drafts: {} });
});

afterEach(() => {
  vi.restoreAllMocks();
  resetPendingSuggestionsForTest();
});

describe("the note assistant", () => {
  it("hosts the real assistant scoped to the note", async () => {
    show();
    await waitFor(() => expect(ui.scope?.key).toBe("note:note-1"));
    const scope = ui.scope as AssistantScopeValue;
    expect(scope).toMatchObject({ kind: "note", projectId: "note-1", projectName: "Masks" });
    await waitFor(() => expect(scope.currentTree()).toEqual([{ path: "assets/plot.png", is_dir: false }]));
    expect(tauri.listFiles).toHaveBeenCalledWith("note-1");
    expect(scope.composer?.placeholder).toBe(enNotes.assistant.placeholder);
    expect(scope.composer?.acpSlot).toBe("note-1");
    expect(scope.composer).not.toHaveProperty("contextStrip");
    expect(scope.composer).not.toHaveProperty("modelGroups");
    expect(scope.composer).not.toHaveProperty("onPickModelGroup");
    expect(scope.composer).not.toHaveProperty("frame");
    expect(scope.excludedNames).toContain("research_task_create");
    expect(scope.mentions?.paths).toEqual(["note:Ablations"]);
    const context = await scope.contextBlock?.("q");
    expect(context).toContain(`Note: "Masks" (id note-1, link id link-1)`);
    expect(scope.systemPrompt?.({ tools: [], context: "", goalLine: "", custom: "" })).toContain(
      "Link to it with oleafly://note/link-1.",
    );
    expect(screen.getByRole("textbox", { name: "Message OpenAI" })).toBeInTheDocument();
    expect(screen.queryByText("Messages here")).toBeNull();
    expect(screen.queryByRole("button", { name: enAi.header.chatHistory })).toBeNull();
  });

  it("puts no strip under the box of a note linked to a project", async () => {
    show({ note: LINKED });
    await waitFor(() => expect(ui.scope).not.toBeNull());
    expect(ui.scope?.composer).not.toHaveProperty("contextStrip");
    expect(ui.scope?.composer).not.toHaveProperty("contextStripLabel");
    expect(ui.scope?.composer?.acpSlot).toBe("paper#note-note-1");
    expect(screen.queryByRole("group", { name: enAi.composer.stripLabel })).toBeNull();
  });

  it("uses the project as its folder for a note kept inside a project", async () => {
    show({
      note: { ...NOTE, id: "project-note:paper:p1", relatedProjectId: "paper", home: { projectId: "paper", path: "notes/Plan.md" } },
    });
    await waitFor(() => expect(ui.scope?.key).toBe("note:project-note:paper:p1"));
    expect(ui.scope).toMatchObject({ projectId: "paper" });
    await waitFor(() => expect(tauri.listFiles).toHaveBeenCalledWith("paper"));
    expect(ui.scope?.mainDoc()).toBe("notes/Plan.md");
  });

  it("offers the research actions as slash commands that send their task", async () => {
    const latestRun = vi.fn(() => "Best ratio 0.6");
    show({ notes: data({ latestRun }), note: LINKED });
    await waitFor(() => expect(ui.scope).not.toBeNull());
    const send = vi.fn();
    const commands = ui.scope?.composer?.slashCommands?.(send) ?? [];
    expect(commands.map((command) => command.id)).toContain("research:latestRun");
    expect(commands.map((command) => command.id)).toContain("research:claims");
    commands.find((command) => command.id === "research:latestRun")?.action();
    expect(send).toHaveBeenCalledWith(expect.stringContaining("```markdown\nBest ratio 0.6\n```"));
    expect(ui.scope?.excludedNames).not.toContain("research_task_create");
    expect(latestRun).toHaveBeenCalledWith("note-1");
  });

  it("proofreads and rewrites the selected passage, or the whole note when nothing is selected", async () => {
    show();
    await waitFor(() => expect(ui.scope).not.toBeNull());
    const command = (id: string, send = vi.fn()) => ({ send, found: ui.scope?.composer?.slashCommands?.(send).find((entry) => entry.id === id) });
    expect(command("research:proofread").found?.label).toBe(enNotes.prompt.wholeNote.proofread);
    expect(command("research:rewrite").found?.label).toBe(enNotes.prompt.wholeNote.rewrite);
    const selection = { empty: false, content: () => ({}) };
    const editor = { isDestroyed: false, state: { selection, doc: {} }, on: vi.fn(), off: vi.fn() };
    const stop = registerOpenEditor("note-1", { editor } as never);
    const { send, found } = command("research:rewrite");
    expect(found?.label).toBe(enNotes.prompt.actions.rewrite);
    found?.action();
    expect(send).toHaveBeenCalledWith(expect.stringContaining("Rewrite only the passage below"));
    expect(send).toHaveBeenCalledWith(expect.stringContaining("It starts on line 6 of the note."));
    stop();
  });

  it("hides the latest run and claims actions until they can work", async () => {
    show();
    await waitFor(() => expect(ui.scope).not.toBeNull());
    const ids = (ui.scope?.composer?.slashCommands?.(vi.fn()) ?? []).map((command) => command.id);
    expect(ids).not.toContain("research:latestRun");
    expect(ids).not.toContain("research:claims");
    expect(ids).toContain("research:proofread");
  });

  it("shows the conversation above the composer, folds it to a strip and opens it again", async () => {
    ui.parts = { hasMessages: true, chatCount: 2 };
    show();
    const region = await screen.findByRole("region", { name: enNotes.assistant.conversation });
    expect(within(region).getByText("Messages here")).toBeInTheDocument();
    const thread = region.querySelector("[data-note-thread]");
    fireEvent.click(screen.getByRole("button", { name: enNotes.assistant.foldConversation }));
    expect(conversation()).toBeNull();
    const strip = screen.getByRole("button", { name: enNotes.assistant.showConversation });
    expect(strip).toHaveAttribute("aria-expanded", "false");
    expect(strip).toHaveAttribute("aria-controls", thread?.id);
    fireEvent.click(strip);
    expect(conversation()).toBeInTheDocument();
  });

  it("starts a new chat and opens this note's chats from the card header", async () => {
    const newChat = vi.fn();
    const openHistory = vi.fn();
    ui.parts = { hasMessages: true, chatCount: 3, newChat, openHistory };
    show();
    const region = await screen.findByRole("region", { name: enNotes.assistant.conversation });
    fireEvent.click(within(region).getByRole("button", { name: enAi.header.newChat }));
    fireEvent.click(within(region).getByRole("button", { name: enAi.header.chatHistory }));
    expect(newChat).toHaveBeenCalledOnce();
    expect(openHistory).toHaveBeenCalledOnce();
    expect(within(region).queryByRole("button", { name: enAi.header.settings })).toBeNull();
  });

  it("puts History above the box while the note's chat is still empty, and no card", async () => {
    ui.parts = { hasMessages: false, chatCount: 1 };
    show();
    const history = await screen.findByRole("button", { name: enAi.header.chatHistory });
    expect(history.closest("[data-note-dock-actions]")).not.toBeNull();
    expect(screen.queryByRole("button", { name: enAi.header.newChat })).toBeNull();
    expect(screen.queryByRole("region", { name: enNotes.assistant.conversation })).toBeNull();
    expect(screen.queryByRole("button", { name: enNotes.assistant.foldConversation })).toBeNull();
  });

  it("keeps the glow on while a turn runs and stops it from the pill", async () => {
    const stop = vi.fn();
    ui.parts = { working: true, hasMessages: true, stop };
    useNotesPrefsStore.getState().set("promptCollapsed", true);
    const run = beginChatRun(new AbortController(), "note-1", "note:note-1");
    show();
    const stopButton = await screen.findByRole("button", { name: enAi.composer.stop });
    expect(document.querySelector("[data-prompt-state]")).toHaveAttribute("data-working", "true");
    fireEvent.click(stopButton);
    expect(stop).toHaveBeenCalledOnce();
    endChatRun(run);
  });

  it("mounts the chat only once the folded prompt opens, unless the note has a chat", async () => {
    useNotesPrefsStore.getState().set("promptCollapsed", true);
    tauri.listFiles.mockClear();
    const view = show();
    await act(async () => {});
    expect(screen.queryByTestId("chat-core")).toBeNull();
    expect(tauri.listFiles).not.toHaveBeenCalled();
    act(() => view.ref.current?.focus());
    expect(await screen.findByTestId("chat-core")).toBeInTheDocument();
    view.unmount();
    useChatsStore.setState({
      shownByScope: { "note:note-1": { projectId: "note-1", chats: [], activeId: "chat-1", skippedOnLoad: 0 } },
    });
    show();
    expect(await screen.findByTestId("chat-core")).toBeInTheDocument();
  });

  it("leaves the agent list to the shared picker source", async () => {
    const refresh = vi.mocked(useAcpSessionsStore.getState().refreshCatalog);
    refresh.mockClear();
    render(
      <NotesDataProvider value={data()}>
        <NoteAssistant note={NOTE} bridge={bridge()} shortcutScope={{ current: null }} />
        <NoteAssistant note={{ ...NOTE, id: "note-2", title: "Ablations" }} bridge={bridge()} shortcutScope={{ current: null }} />
      </NotesDataProvider>,
    );
    await waitFor(() => expect(ui.scope).not.toBeNull());
    expect(refresh).not.toHaveBeenCalled();
  });

  it("puts a quote into the draft of a prompt that was never opened", async () => {
    useNotesPrefsStore.getState().set("promptCollapsed", true);
    const { ref } = show();
    act(() => ref.current?.quote("mask ratio"));
    expect(useComposerDrafts.getState().drafts["note-1:builtin"]?.text).toBe("> mask ratio\n\n");
    expect(await screen.findByTestId("chat-core")).toBeInTheDocument();
  });

  it("folds into the pill from the collapse button in the composer's corner", async () => {
    show();
    const shell = await waitFor(() => {
      const found = document.querySelector("[data-composer-shell]");
      if (!found) throw new Error("no composer yet");
      return found as HTMLElement;
    });
    expect(shell.closest(".note-prompt-glow")).not.toBeNull();
    fireEvent.click(within(shell).getByRole("button", { name: enNotes.prompt.collapse }));
    expect(document.querySelector("[data-prompt-state]")).toHaveAttribute("data-prompt-state", "collapsed");
  });

  it("puts a quoted selection at the start of the composer and focuses through its handle", async () => {
    const { ref } = show();
    await waitFor(() => expect(ui.scope).not.toBeNull());
    act(() => ref.current?.quote("  "));
    expect(ui.handle.insertText).not.toHaveBeenCalled();
    act(() => ref.current?.quote("mask ratio\nper pixel"));
    await waitFor(() => expect(ui.handle.insertText).toHaveBeenCalledWith("> mask ratio\n> per pixel\n\n"));
    expect(ui.handle.setCaret).toHaveBeenCalledWith(0);
    act(() => ref.current?.quote("Ratio"));
    await waitFor(() => expect(ui.handle.focus).toHaveBeenCalled());
  });

  it("switches only this note to a CLI agent picked in the picker's rail and carries the draft", async () => {
    useAcpSessionsStore.setState({ catalog: [AGENT] });
    show({ note: LINKED });
    await waitFor(() => expect(ui.scope?.composer?.acpSlot).toBe("paper#note-note-1"));
    const scope = ui.scope as AssistantScopeValue;
    const from = builtinComposerId("note-1");
    const to = acpComposerId("paper#note-note-1", "claude");
    useComposerDrafts.getState().setText(from, "Tighten the abstract");
    act(() => {
      pickAgent(
        { setRuntime: scope.setRuntime, acpSlot: "paper#note-note-1", builtInMemory: scope.modelMemory, fromComposerId: from },
        "claude",
        to,
      );
    });
    expect(selectScopeRuntime("note:note-1")(useAssistantRuntimeStore.getState())).toBe("acp");
    expect(selectScopeRuntime("note:note-2")(useAssistantRuntimeStore.getState())).toBe("acp");
    expect(selectScopeRuntime(WORKSPACE_ASSISTANT_SCOPE)(useAssistantRuntimeStore.getState())).toBe("built-in");
    expect(useComposerDrafts.getState().drafts[to]?.text).toBe("Tighten the abstract");
    expect(useAcpSessionsStore.getState().composers["paper#note-note-1"]?.agentId).toBe("claude");
    const acp = await screen.findByTestId("acp-assistant");
    expect(acp).toHaveAttribute("data-project", "paper");
    expect(acp).toHaveAttribute("data-slot", "paper#note-note-1");
    expect(ui.acpProps).toMatchObject({ variant: "note", runtimeScope: "note:note-1", tree: undefined });
    const [context] = ui.acpProps?.extraSelections?.() ?? [];
    expect(context?.text).toContain('<note title="Masks">');
    expect(screen.getByRole("button", { name: `${enNotes.assistant.label} Claude Code`, hidden: true })).toBeInTheDocument();
    expect(screen.getByTestId("note-agent-writes")).toHaveTextContent(enNotes.assistant.agentCanEdit);
    act(() => {
      useAcpSessionsStore.setState({
        sessions: {
          s9: {
            ...session("s9", "running"),
            controls: { models: [], modelId: null, modelConfigId: null, modes: [{ id: "plan", name: "Plan", description: null, blocked: false }], modeId: "plan" },
          },
        },
        activeByProject: { "paper#note-note-1": "s9" },
      });
    });
    expect(screen.queryByTestId("note-agent-writes")).toBeNull();
  });

  it("goes back to an Oleafly model from a CLI note with no usable agent", async () => {
    useCli();
    show();
    await screen.findByTestId("acp-assistant");
    const props = ui.acpProps as AcpWorkspaceAssistantProps;
    expect(props.runtimeScope).toBe("note:note-1");
    expect(props.builtInComposerId).toBe(builtinComposerId("note-1"));
    const from = acpComposerId("note-1", null);
    useComposerDrafts.getState().setText(from, "Back to the Oleafly model");
    act(() => {
      pickBuiltInModel(
        {
          setRuntime: (next) => useAssistantRuntimeStore.getState().setScopeRuntime(props.runtimeScope ?? "", next),
          acpSlot: props.slot ?? "",
          builtInMemory: props.builtInModelMemory,
          fromComposerId: from,
        },
        { providerId: "openai", modelId: "gpt-5" },
        props.builtInComposerId,
      );
    });
    expect(await screen.findByTestId("chat-core")).toBeInTheDocument();
    expect(selectScopeRuntime("note:note-1")(useAssistantRuntimeStore.getState())).toBe("built-in");
    expect(ui.scope?.modelMemory?.read()).toEqual({ providerId: "openai", modelId: "gpt-5" });
    expect(useComposerDrafts.getState().drafts[builtinComposerId("note-1")]?.text).toBe("Back to the Oleafly model");
  });

  it("gives a CLI agent the note copy, the research actions and the card header for the note's slot", async () => {
    useCli();
    useAcpSessionsStore.setState({ catalog: [AGENT], composers: { "paper#note-note-1": { agentId: "claude" } } });
    const newChat = vi.fn();
    const openHistory = vi.fn();
    ui.acpParts = { chatCount: 2, hasMessages: true, newChat, openHistory };
    show({ note: LINKED });
    await screen.findByTestId("acp-assistant");
    const placeholder = enNotes.assistant.cliPlaceholder.replace("{{agent}}", "Claude Code");
    expect(ui.acpProps?.noteOverrides?.placeholders).toEqual({ start: placeholder, ready: placeholder });
    const items = ui.acpProps?.noteOverrides?.slashItems ?? [];
    expect(items.map((item) => item.id)).toEqual(expect.arrayContaining(["research:claims", "research:proofread"]));
    expect(items.find((item) => item.id === "research:proofread")).toMatchObject({
      label: enNotes.prompt.wholeNote.proofread,
      insertText: expect.stringContaining("Proofread the note."),
    });
    expect(ui.acpProps).not.toHaveProperty("contextStrip");
    expect(ui.acpProps).not.toHaveProperty("contextStripLabel");
    expect(ui.acpProps?.composerHandle).toEqual({ current: null });
    const region = screen.getByRole("region", { name: enNotes.assistant.conversation });
    expect(within(region).getByText("Agent messages")).toBeInTheDocument();
    fireEvent.click(within(region).getByRole("button", { name: enAi.acp.newConversation }));
    fireEvent.click(within(region).getByRole("button", { name: enAi.header.chatHistory }));
    expect(newChat).toHaveBeenCalledOnce();
    expect(openHistory).toHaveBeenCalledOnce();
    expect(screen.getByRole("textbox", { name: "Message Claude Code" })).toHaveAttribute("placeholder", placeholder);
  });

  it("hides a linked note's edit blocks from the reply and shows its suggestions once", async () => {
    useCli();
    show({ note: LINKED });
    await screen.findByTestId("acp-assistant");
    expect(ui.acpProps?.replyTransform?.("Fixed.\n<<<<<<< FIND\n0.75\n=======\n0.6\n>>>>>>> REPLACE")).toBe("Fixed.");
    expect(ui.acpProps?.turnExtras).toEqual(expect.any(Function));
    useAssistantRuntimeStore.getState().setScopeRuntime("note:note-3", "acp");
    show({ note: { ...NOTE, id: "note-3" } });
    await waitFor(() => expect(ui.acpProps?.slot).toBe("note-3"));
    expect(ui.acpProps?.replyTransform).toBeUndefined();
    expect(ui.acpProps?.turnExtras).toBeUndefined();
  });

  it("runs a CLI agent in the linked project, turns its replies into suggestions and releases it on close", async () => {
    useCli();
    const releaseSlot = vi.spyOn(useAcpSessionsStore.getState(), "releaseSlot").mockResolvedValue();
    const editor = bridge();
    const view = show({ bridge: editor, note: LINKED });
    await screen.findByTestId("acp-assistant");
    act(() => {
      useAcpSessionsStore.setState({
        sessions: { s1: session("s1", "running") },
        activeByProject: { "paper#note-note-1": "s1" },
      });
    });
    const stopButtons = () => screen.queryAllByRole("button", { name: enAi.composer.stop });
    act(() => {
      useNotesPrefsStore.getState().set("promptCollapsed", true);
    });
    expect(document.querySelector("[data-working]")).not.toBeNull();
    const now = Date.now() + 1000;
    const events: AcpEvent[] = [
      { sessionId: "s1", projectId: "paper", agentId: "claude", modelId: null, taskId: null, turnId: "t1", sequence: 1, timestamp: now, kind: "agent_message_chunk", data: { content: { type: "text", text: "<<<<<<< FIND\n0.75\n=======\n0.6\n>>>>>>> REPLACE\n<<<<<<< FIND\nmissing\n=======\nx\n>>>>>>> REPLACE" } } },
      { sessionId: "s1", projectId: "paper", agentId: "claude", modelId: null, taskId: null, turnId: "t1", sequence: 2, timestamp: now, kind: "turn_complete", data: {} },
    ];
    act(() => {
      useAcpSessionsStore.setState({ events: { s1: events }, sessions: { s1: session("s1", "ready") } });
    });
    expect(editor.propose).toHaveBeenCalledWith([{ find: "0.75", replace: "0.6" }]);
    expect(stopButtons()).toHaveLength(0);
    view.unmount();
    expect(releaseSlot).toHaveBeenCalledExactlyOnceWith("paper#note-note-1", expect.any(Function));
    const left = releaseSlot.mock.calls[0][1];
    expect(left?.()).toBe(true);
    useNotesPrefsStore.getState().set("promptCollapsed", false);
    show({ bridge: editor, note: LINKED });
    await waitFor(() => expect(left?.()).toBe(false));
  });

  it("stops a running CLI turn from the pill", async () => {
    useCli();
    useNotesPrefsStore.getState().set("promptCollapsed", true);
    useAcpSessionsStore.setState({ sessions: { s2: session("s2", "running") }, activeByProject: { "note-1": "s2" } });
    show();
    await screen.findByTestId("acp-assistant");
    expect(ui.acpProps).toMatchObject({ projectId: "note-1", slot: "note-1" });
    expect(ui.acpProps?.tree).toEqual(expect.any(Array));
    fireEvent.click(await screen.findByRole("button", { name: enAi.composer.stop }));
    expect(acpLib.acpCancel).toHaveBeenCalledWith("note-1", "s2");
  });

  it("quotes into the CLI agent's prompt as a selection", async () => {
    useCli();
    const { ref } = show();
    await screen.findByTestId("acp-assistant");
    act(() => ref.current?.quote("mask ratio"));
    act(() => ref.current?.quote("per pixel"));
    expect(useAcpSessionsStore.getState().composers["note-1"]?.selections?.map((selection) => selection.text)).toEqual([
      "mask ratio",
      "per pixel",
    ]);
  });

  function seedScope() {
    useChatsStore.setState({
      shownByScope: { "note:note-1": { projectId: "note-1", chats: [], activeId: null, skippedOnLoad: 0 } as never },
    });
  }

  it("stops its run when the note closes and forgets the scope once the run ends", async () => {
    const view = show();
    await waitFor(() => expect(ui.scope).not.toBeNull());
    seedScope();
    const controller = new AbortController();
    const run = beginChatRun(controller, "note-1", "note:note-1");
    const approval = vi.fn();
    run.pendingApproval = { req: {} as never, resolve: approval, mode: "ask" as never };
    view.unmount();
    expect(controller.signal.aborted).toBe(true);
    expect(approval).toHaveBeenCalledWith(false);
    expect(activeChatRun("note:note-1")).toBe(run);
    expect(useChatsStore.getState().shownByScope["note:note-1"]).toBeDefined();
    endChatRun(run);
    expect(useChatsStore.getState().shownByScope["note:note-1"]).toBeUndefined();
  });

  it("forgets its scope at once when the note closes with nothing running", async () => {
    const view = show();
    await waitFor(() => expect(ui.scope).not.toBeNull());
    seedScope();
    view.unmount();
    expect(useChatsStore.getState().shownByScope["note:note-1"]).toBeUndefined();
  });

  it("keeps its scope for a note opened again before the run ends", async () => {
    const view = show();
    await waitFor(() => expect(ui.scope).not.toBeNull());
    const run = beginChatRun(new AbortController(), "note-1", "note:note-1");
    view.unmount();
    show();
    await waitFor(() => expect(ui.scope).not.toBeNull());
    seedScope();
    endChatRun(run);
    expect(useChatsStore.getState().shownByScope["note:note-1"]).toBeDefined();
  });

  it("reads the saved note and keeps proposed edits for later once the note's editor has closed", async () => {
    const loadNote = vi.fn(async () => ({ text: SOURCE, version: "v" }));
    const view = show({ notes: data({ loadNote }) });
    await waitFor(() => expect(ui.scope).not.toBeNull());
    const confirm = vi.fn(async () => true);
    const tools = ui.scope?.toolAdditions?.({ projectId: "note-1", confirm, onImage: vi.fn(), runId: () => null, isActive: () => true })[0].tools ?? {};
    view.unmount();
    const result = await tools.propose_note_edits.execute?.({ edits: [{ find: "Ratio 0.75.", replace: "Ratio 0.6." }] });
    expect(result).toMatchObject({ success: true, suggestions: 1, batch: expect.any(String) });
    expect(pendingBatches("note-1")).toEqual([[{ find: "Ratio 0.75.", replace: "Ratio 0.6." }]]);
    expect(await tools.read_note.execute?.({})).toMatchObject({ markdown: SOURCE.replace("0.75", "0.6") });
    expect(loadNote).toHaveBeenCalledWith("note-1");
    const link = { readSource: () => "---\nid: link-1\n---\n\nOpen again.", propose: vi.fn(() => 2), pending: () => 0 };
    const stop = registerNoteEditor("note-1", link);
    expect(await tools.read_note.execute?.({})).toMatchObject({ markdown: link.readSource() });
    await tools.propose_note_edits.execute?.({ edits: [{ find: "Open again.", replace: "Opened." }] });
    expect(link.propose).toHaveBeenCalledWith([{ find: "Open again.", replace: "Opened." }]);
    stop();
  });

  it("remembers the model picked for each note", async () => {
    const view = show();
    await waitFor(() => expect(ui.scope).not.toBeNull());
    ui.scope?.modelMemory?.save({ providerId: "openai", modelId: "gpt-5" });
    view.unmount();
    show({ note: { ...NOTE, id: "note-9" } });
    await waitFor(() => expect(ui.scope?.key).toBe("note:note-9"));
    expect(ui.scope?.modelMemory?.read()).toEqual({ providerId: "openai", modelId: "gpt-5" });
  });

  it("asks before a linked note's agent without a read-only mode gets a message", async () => {
    useCli();
    useAcpSessionsStore.setState({ catalog: [{ ...AGENT, definition: { id: "gemini", name: "Gemini CLI" } } as AcpAgentStatus] });
    const sendPrompt = vi.spyOn(useAcpSessionsStore.getState(), "sendPrompt");
    show({ note: LINKED });
    await screen.findByTestId("acp-assistant");
    const shown = {
      ...session("g1", "ready"),
      agentId: "gemini",
      controls: { models: [], modelId: null, modelConfigId: null, modes: [{ id: "default", name: "Default", description: null, blocked: false }], modeId: "default" },
    } as AcpSession;
    act(() => {
      useAcpSessionsStore.setState({ sessions: { g1: shown }, activeByProject: { "paper#note-note-1": "g1" }, queues: {}, sending: {} });
    });
    const gated = useAcpSessionsStore.getState().sendPrompt("paper#note-note-1", "g1", {
      text: "Summarise",
      attachments: [],
      mentions: [],
      selections: [],
      skill: null,
    });
    const notice = await screen.findByTestId("note-agent-consent");
    expect(notice).toHaveTextContent(enNotes.assistant.allowWritesLabel);
    expect(notice).toHaveTextContent("Gemini CLI has no read-only mode, so it could change files in Encoder paper.");
    fireEvent.click(within(notice).getByRole("button", { name: enNotes.assistant.dontSend }));
    expect(await gated).toBe(false);
    expect(screen.queryByTestId("note-agent-consent")).toBeNull();
    expect(sendPrompt).toHaveBeenCalledOnce();
  });

  it("keeps watching a CLI turn in the note's folder after the note closes", async () => {
    useCli();
    const loadNote = vi.fn(async () => ({ text: SOURCE, version: "v1" }));
    const saveNote = vi.fn(async (_id: string, text: string, version: string) => ({ text, version }));
    const view = show({ notes: data({ loadNote, saveNote }) });
    await screen.findByTestId("acp-assistant");
    act(() => {
      useAcpSessionsStore.setState({ sessions: { s5: session("s5", "running") }, activeByProject: { "note-1": "s5" }, queues: {}, sending: {} });
    });
    vi.spyOn(useAcpSessionsStore.getState(), "resync").mockResolvedValue();
    listeners.attach.mockClear();
    view.unmount();
    expect(listeners.attach).toHaveBeenCalledOnce();
    await waitFor(() => expect(loadNote).toHaveBeenCalledWith("note-1"));
    loadNote.mockResolvedValue({ text: SOURCE.replace("0.75", "0.6"), version: "v2" });
    act(() => {
      useAcpSessionsStore.setState({ sessions: { s5: session("s5", "ready") } });
    });
    await waitFor(() => expect(saveNote).toHaveBeenCalledWith("note-1", SOURCE, "v2"));
    await waitFor(() => expect(pendingBatches("note-1")).toEqual([[{ find: "Ratio 0.75.", replace: "Ratio 0.6." }]]));
  });

  it("creates notes through the Notes create path when it is offered", async () => {
    const createNoteFrom = vi.fn(async () => "note-new");
    show({ notes: data({ createNoteFrom } as Partial<NotesData>) });
    await waitFor(() => expect(ui.scope).not.toBeNull());
    const confirm = vi.fn(async () => true);
    const tools = ui.scope?.toolAdditions?.({ projectId: "note-1", confirm, onImage: vi.fn(), runId: () => null, isActive: () => true })[0].tools ?? {};
    await tools.create_note.execute?.({ title: "Reading list", body: "- A" });
    expect(createNoteFrom).toHaveBeenCalledWith({ title: "Reading list", body: "- A", tags: [], relatedProject: null });
    await tools.search_notes.execute?.({ query: "ratio" });
    expect(tauri.noteSearch).toHaveBeenCalledWith("ratio", 10);
    await tools.list_knowledge_notes.execute?.({});
    expect(tauri.listNoteTags).toHaveBeenCalled();
    expect(await tools.read_note_by_id.execute?.({ id: "note-2" })).toMatchObject({ markdown: "# note-2" });
    expect(await tools.read_note.execute?.({})).toMatchObject({ markdown: SOURCE });
  });

  it("keeps personal notes out of a shared note's assistant", async () => {
    for (const fn of [tauri.noteSearch, tauri.listNoteTags, tauri.noteFacts]) fn.mockClear();
    show({ note: { ...NOTE, shared: true } });
    await waitFor(() => expect(ui.scope).not.toBeNull());
    const scope = ui.scope as AssistantScopeValue;
    expect(scope.excludedNames).toEqual(expect.arrayContaining(["search_notes", "list_knowledge_notes", "read_note_by_id"]));
    expect(scope.mentions?.paths).toEqual([]);
    const context = await scope.contextBlock?.("q");
    expect(context).not.toContain("Ablations");
    expect(context).toContain(`Note: "Masks" (id note-1, link id link-1)`);
    const tools = scope.toolAdditions?.({ projectId: "note-1", confirm: vi.fn(), onImage: vi.fn(), runId: () => null, isActive: () => true })[0].tools ?? {};
    expect(await tools.search_notes.execute?.({ query: "ratio" })).toMatchObject({ notes: [] });
    expect(await tools.list_knowledge_notes.execute?.({})).toMatchObject({ notes: [] });
    expect(await tools.read_note_by_id.execute?.({ id: "note-2" })).toHaveProperty("error");
    expect(tauri.noteSearch).not.toHaveBeenCalled();
    expect(tauri.listNoteTags).not.toHaveBeenCalled();
    expect(tauri.noteFacts).not.toHaveBeenCalled();
  });

  it("swaps the composer for a read-only bar, keeping the conversation, for a note the person can only view", async () => {
    ui.parts = { hasMessages: true, chatCount: 1 };
    const view = show({ viewOnly: true });
    expect(await screen.findByText(enNotes.assistant.viewOnly)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: enNotes.assistant.conversation })).toHaveTextContent("Messages here");
    expect(screen.queryByRole("textbox", { name: "Message OpenAI" })).toBeNull();
    expect(screen.queryByRole("group", { name: enAi.composer.stripLabel })).toBeNull();
    act(() => view.ref.current?.quote("Ratio 0.75."));
    expect(ui.handle.insertText).not.toHaveBeenCalled();
    view.rerender(
      <NotesDataProvider value={data()}>
        <NoteAssistant note={NOTE} bridge={bridge()} shortcutScope={{ current: null }} />
      </NotesDataProvider>,
    );
    expect(await screen.findByRole("textbox", { name: "Message OpenAI" })).toBeInTheDocument();
    expect(screen.queryByText(enNotes.assistant.viewOnly)).toBeNull();
  });

  it("names the model and its provider on the folded pill, not the runtime", async () => {
    ui.parts = { agentLabel: "GPT-5 mini", agentLogo: <span data-testid="pill-logo" /> };
    show();
    const shell = await waitFor(() => {
      const found = document.querySelector("[data-composer-shell]");
      if (!found) throw new Error("no composer yet");
      return found as HTMLElement;
    });
    fireEvent.click(within(shell).getByRole("button", { name: enNotes.prompt.collapse }));
    const pill = await screen.findByRole("button", { name: `${enNotes.assistant.label} GPT-5 mini` });
    expect(within(pill).getByTestId("pill-logo")).toBeInTheDocument();
    expect(within(pill).queryByText(enAi.runtime.builtIn)).toBeNull();
  });

  it("offers a CLI agent next to Connect while no provider is set up, for this note only", async () => {
    ui.parts = { setup: <p>{"Set up"}</p>, composer: null };
    show();
    fireEvent.click(await screen.findByRole("button", { name: enAi.provider.useCliAgent }));
    expect(selectScopeRuntime("note:note-1")(useAssistantRuntimeStore.getState())).toBe("acp");
    expect(selectScopeRuntime(WORKSPACE_ASSISTANT_SCOPE)(useAssistantRuntimeStore.getState())).toBe("built-in");
  });

  it("offers to connect a provider in the same bar while none is set up", async () => {
    ui.parts = { setup: <p>{"Set up"}</p>, composer: null };
    show();
    const action = await screen.findByRole("button", { name: enNotes.assistant.connectProvider });
    expect(screen.getByText(enAi.provider.connectTitle)).toBeInTheDocument();
    expect(screen.queryByText("Set up")).toBeNull();
    expect(screen.queryByRole("group", { name: enAi.composer.stripLabel })).toBeNull();
    fireEvent.click(action);
  });

  it("tells a shared note's CLI agent to stay in the note's folder", async () => {
    useCli();
    show({ note: { ...NOTE, shared: true } });
    await screen.findByTestId("acp-assistant");
    const texts = (ui.acpProps?.extraSelections?.() ?? []).map((selection: AcpSelection) => selection.text);
    expect(texts.at(-1)).toMatch(/don't read, list or search any file outside it/u);
  });

  it("refuses edits from the assistant while the person can only view the note", async () => {
    show({ viewOnly: true });
    await waitFor(() => expect(ui.scope).not.toBeNull());
    const tools = ui.scope?.toolAdditions?.({ projectId: "note-1", confirm: vi.fn(), onImage: vi.fn(), runId: () => null, isActive: () => true })[0].tools ?? {};
    expect(await tools.propose_note_edits.execute?.({ edits: [{ find: "Ratio 0.75.", replace: "Ratio 0.6." }] })).toHaveProperty("error");
  });

  it("keeps a CLI conversation readable behind the read-only bar for a note the person can only view", async () => {
    useCli();
    ui.acpParts = { hasMessages: true, chatCount: 1 };
    show({ viewOnly: true, note: LINKED });
    expect(await screen.findByText(enNotes.assistant.viewOnly)).toBeInTheDocument();
    expect(screen.getByTestId("acp-assistant")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: enNotes.assistant.conversation })).toHaveTextContent("Agent messages");
    expect(screen.queryByRole("textbox", { name: "Message Claude Code" })).toBeNull();
  });
});
