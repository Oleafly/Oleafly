// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { AcpWorkspaceAssistantProps } from "@/components/ai/acp/AcpWorkspaceAssistant";
import type { AssistantLayoutParts } from "@/components/ai/assistant-scope";
import { markupInventory } from "@/components/ai/acp/tests/markup-inventory";
import { loadNamespace } from "@/i18n";
import type { AcpAgentStatus, AcpSession } from "@/lib/acp";
import { beginChatRun, endChatRun } from "@/components/ai/chat-run-registry";
import { useAcpAgentMemory } from "@/store/acp-agent-memory";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import { useAssistantRuntimeStore } from "@/store/assistant-runtime";
import { useChatsStore } from "@/store/chats";
import { useComposerDrafts } from "@/store/composer-drafts";
import { useNotesPrefsStore } from "@/store/notes-prefs";
import { NoteAssistant, type NoteEditorBridge } from "./NoteAssistant";
import { NotesDataProvider } from "./notes-data";
import { resetPendingSuggestionsForTest } from "./note-pending-suggestions";
import type { NoteItem } from "./types";
import { fakeNotesData } from "./tests/notes-data-fixture";
import "./tests/setup";

const parts = vi.hoisted(() => ({ value: {} as Partial<AssistantLayoutParts> }));

vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri")>()),
  listFiles: vi.fn(async () => []),
  listNoteTags: vi.fn(async () => []),
  noteFacts: vi.fn(async () => []),
  noteSearch: vi.fn(async () => []),
}));
vi.mock("@/lib/acp", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/acp")>()),
  acpCancel: vi.fn(async () => {}),
}));
vi.mock("@/store/acp-sessions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/store/acp-sessions")>()),
  attachAcpListeners: vi.fn(async () => () => {}),
}));
vi.mock("@/components/ai/ChatCore", async () => {
  const { useProvidedAssistantScope } = await import("@/components/ai/assistant-scope");
  const { createElement } = await import("react");
  const { History, Plus, Wrench } = await import("lucide-react");
  return {
    ChatCore: () => {
      const scope = useProvidedAssistantScope();
      const card = createElement(
        "div",
        { "data-composer-shell": "" },
        scope?.composer?.cornerAction,
        createElement("textarea", { "aria-label": "Message OpenAI", placeholder: scope?.composer?.placeholder }),
      );
      const shown: AssistantLayoutParts = {
        working: false,
        hasMessages: false,
        scrollRef: { current: null },
        onScroll: () => {},
        composer: createElement("div", { "data-chat-composer": "" }, scope?.composer?.cardWrapper?.(card) ?? card),
        dialogs: null,
        newChat: () => {},
        openHistory: () => {},
        stop: () => {},
        chatCount: 0,
        setup: null,
        runtime: "built-in",
        phase: "idle",
        label: "AI assistant",
        timeline: createElement("p", null, "Messages"),
        header: {
          title: null,
          untitledLabel: "Untitled chat",
          menu: [],
          actions: [
            { id: "new-chat", label: "New chat", icon: Plus, onSelect: () => {} },
            { id: "history", label: "Chat history", icon: History, onSelect: () => {} },
            { id: "tools", label: "Tools · 3 of 4 enabled", icon: Wrench, onSelect: () => {} },
          ],
        },
        ...parts.value,
      };
      return createElement("div", { "data-testid": "chat-core" }, scope?.layout?.render(shown));
    },
  };
});
vi.mock("@/components/ai/acp/AcpWorkspaceAssistant", async () => {
  const { createElement } = await import("react");
  const { useAcpSessionsStore: sessions } = await import("@/store/acp-sessions");
  return {
    AcpWorkspaceAssistant: (props: AcpWorkspaceAssistantProps) => {
      const key = props.slot ?? props.projectId;
      const status = sessions((state) => state.sessions[state.activeByProject[key] ?? ""]?.status);
      const card = createElement(
        "div",
        { "data-composer-shell": "" },
        props.composerCornerAction,
        createElement("textarea", { "aria-label": "Message Claude Code" }),
      );
      const shown: AssistantLayoutParts = {
        working: status === "running",
        hasMessages: false,
        scrollRef: { current: null },
        onScroll: () => {},
        composer: createElement("div", { "data-chat-composer": "" }, props.composerCardWrapper?.(card) ?? card),
        dialogs: null,
        newChat: () => {},
        openHistory: () => {},
        stop: () => {},
        chatCount: 0,
        setup: null,
        runtime: "acp",
        phase: "idle",
        label: "CLI agent assistant",
        header: { title: null, untitledLabel: "Untitled conversation", menu: [], actions: [] },
        timeline: createElement("p", null, "Agent messages"),
        ...parts.value,
      };
      return createElement("div", { "data-testid": "acp-assistant" }, props.layout?.render(shown));
    },
  };
});

const NOTE: NoteItem = { id: "note-1", title: "Masks", project: "Encoder study", updatedAt: 1, author: "you", summary: "" };
const LINKED: NoteItem = { ...NOTE, relatedProjectId: "paper" };
const CLAUDE = {
  definition: { id: "claude", name: "Claude Code" },
  installed: true,
  executable: "/bin/claude",
} as unknown as AcpAgentStatus;
const GEMINI = { ...CLAUDE, definition: { id: "gemini", name: "Gemini CLI" } } as AcpAgentStatus;
const GEMINI_SESSION = {
  id: "g1",
  projectId: "paper",
  surface: "paper#note-note-1",
  agentId: "gemini",
  status: "ready",
  lastSequence: 0,
  controls: {
    models: [],
    modelId: null,
    modelConfigId: null,
    modes: [{ id: "default", name: "Default", description: null, blocked: false }],
    modeId: "default",
  },
} as unknown as AcpSession;
const MARKERS = [
  "data-prompt-state",
  "data-working",
  "data-glow-ring",
  "data-note-dock",
  "data-composer-shell",
  "data-note-thread",
  "data-note-assistant-view-only",
];

const bridge: NoteEditorBridge = {
  readSource: () => "---\ntitle: Masks\n---\n\nRatio 0.75.",
  pending: () => 0,
  propose: () => 0,
};

function show(note: NoteItem = NOTE, viewOnly = false) {
  const data = fakeNotesData({
    notes: [note],
    projects: [{ id: "paper", name: "Encoder paper" }],
    loadNote: vi.fn(async () => ({ text: "", version: "v" })),
  });
  return render(
    <NotesDataProvider value={data}>
      <NoteAssistant note={note} bridge={bridge} shortcutScope={{ current: null }} viewOnly={viewOnly} />
    </NotesDataProvider>,
  );
}

function useCli() {
  useAssistantRuntimeStore.getState().setScopeRuntime("note:note-1", "acp");
}

function collapse() {
  useNotesPrefsStore.getState().set("promptCollapsed", true);
}

beforeAll(async () => {
  await loadNamespace("ai");
});

const initialPrefs = useNotesPrefsStore.getState();

beforeEach(() => {
  useAcpAgentMemory.setState({ controls: {}, chosen: {} });
  useNotesPrefsStore.setState(initialPrefs, true);
  localStorage.clear();
  parts.value = {};
  useAssistantRuntimeStore.setState({ runtime: "built-in", runtimeByScope: {} });
  useAcpSessionsStore.setState({ catalog: [CLAUDE], sessions: {}, activeByProject: {}, events: {}, composers: {}, queues: {}, sending: {} });
  vi.spyOn(useAcpSessionsStore.getState(), "refreshCatalog").mockResolvedValue(true);
  useChatsStore.setState({ shownByScope: {} });
  useComposerDrafts.setState({ drafts: {} });
});

afterEach(() => {
  vi.restoreAllMocks();
  resetPendingSuggestionsForTest();
});

describe("Notes dock markup inventory", () => {
  it("pins the built-in dock before the note has a conversation", async () => {
    const { container } = show();
    await screen.findByTestId("chat-core");

    expect(markupInventory(container, MARKERS)).toEqual({
      testIds: ["chat-core"],
      tours: [],
      roles: ['button "Hide prompt"', 'textbox "Message OpenAI"'],
      markers: ["data-prompt-state=expanded", "data-glow-ring=true", "data-note-dock=true", "data-composer-shell"],
    });
  });

  it("pins the built-in dock with a conversation", async () => {
    parts.value = { hasMessages: true, chatCount: 2 };
    const { container } = show();
    await screen.findByTestId("chat-core");

    expect(markupInventory(container, MARKERS)).toEqual({
      testIds: ["assistant-conversation-title", "assistant-header-actions", "chat-core"],
      tours: [],
      roles: [
        'button "Chat history"',
        'button "New chat"',
        'button "Tools · 3 of 4 enabled"',
        'button "Fold conversation"',
        'button "Hide prompt"',
        "list",
        "listitem",
        'navigation "Project and conversation"',
        'region "Conversation with the assistant"',
        'textbox "Message OpenAI"',
      ],
      markers: [
        "data-prompt-state=expanded",
        "data-glow-ring=true",
        "data-note-dock=true",
        "data-composer-shell",
        "data-note-thread=true",
      ],
    });
  });

  it("pins the folded built-in dock", async () => {
    collapse();
    const { container } = show();
    await act(async () => {});

    expect(markupInventory(container, MARKERS)).toEqual({
      testIds: [],
      tours: [],
      roles: ['button "Assistant Oleafly Agent"'],
      markers: ["data-prompt-state=collapsed"],
    });
  });

  it("pins the folded built-in dock while a turn runs", async () => {
    parts.value = { working: true, hasMessages: true, chatCount: 1 };
    collapse();
    const run = beginChatRun(new AbortController(), "note-1", "note:note-1");
    onTestFinished(() => endChatRun(run));
    const { container } = show();
    await screen.findByRole("button", { name: "Stop" });

    expect(markupInventory(container, MARKERS)).toEqual({
      testIds: ["assistant-conversation-title", "assistant-header-actions", "chat-core"],
      tours: [],
      roles: ['button "Assistant Oleafly Agent"', 'button "Stop"'],
      markers: [
        "data-prompt-state=collapsed",
        "data-working=true",
        "data-glow-ring=true",
        "data-note-dock=true",
        "data-composer-shell",
        "data-note-thread=true",
      ],
    });
  });

  it("pins the built-in dock of a note the person can only view", async () => {
    const { container } = show(NOTE, true);
    await screen.findByTestId("chat-core");

    expect(markupInventory(container, MARKERS)).toEqual({
      testIds: ["chat-core"],
      tours: [],
      roles: ['button "Hide prompt"'],
      markers: ["data-prompt-state=expanded", "data-note-dock=true", "data-note-assistant-view-only=true"],
    });
  });

  it("pins the CLI dock", async () => {
    useCli();
    const { container } = show();
    await screen.findByTestId("acp-assistant");

    expect(markupInventory(container, MARKERS)).toEqual({
      testIds: ["acp-assistant"],
      tours: [],
      roles: ['button "Hide prompt"', 'textbox "Message Claude Code"'],
      markers: ["data-prompt-state=expanded", "data-glow-ring=true", "data-note-dock=true", "data-composer-shell"],
    });
  });

  it("pins the folded CLI dock", async () => {
    useCli();
    collapse();
    const { container } = show();
    await act(async () => {});

    expect(markupInventory(container, MARKERS)).toEqual({
      testIds: [],
      tours: [],
      roles: ['button "Assistant CLI Agent"'],
      markers: ["data-prompt-state=collapsed"],
    });
  });

  it("pins the folded CLI dock while the agent works", async () => {
    useCli();
    collapse();
    useAcpSessionsStore.setState({
      sessions: { s1: { id: "s1", projectId: "note-1", agentId: "claude", status: "running", lastSequence: 0 } as AcpSession },
      activeByProject: { "note-1": "s1" },
    });
    const { container } = show();
    await screen.findByRole("button", { name: "Stop" });

    expect(markupInventory(container, MARKERS)).toEqual({
      testIds: ["acp-assistant"],
      tours: [],
      roles: ['button "Assistant Claude Code"', 'button "Stop"'],
      markers: [
        "data-prompt-state=collapsed",
        "data-working=true",
        "data-glow-ring=true",
        "data-note-dock=true",
        "data-composer-shell",
      ],
    });
  });

  it("pins the CLI dock of a note the person can only view", async () => {
    useCli();
    const { container } = show(NOTE, true);
    await screen.findByTestId("acp-assistant");

    expect(markupInventory(container, MARKERS)).toEqual({
      testIds: ["acp-assistant"],
      tours: [],
      roles: ['button "Hide prompt"'],
      markers: ["data-prompt-state=expanded", "data-note-dock=true", "data-note-assistant-view-only=true"],
    });
  });

  it("pins the CLI dock of a linked note while it asks before the agent may change files", async () => {
    useCli();
    parts.value = { chatCount: 1 };
    useAcpSessionsStore.setState({ catalog: [GEMINI] });
    const { container } = show(LINKED);
    await screen.findByTestId("acp-assistant");
    act(() => {
      useAcpSessionsStore.setState({ sessions: { g1: GEMINI_SESSION }, activeByProject: { "paper#note-note-1": "g1" } });
    });
    const gated = useAcpSessionsStore.getState().sendPrompt("paper#note-note-1", "g1", {
      text: "Summarise",
      attachments: [],
      mentions: [],
      selections: [],
      skill: null,
    });
    const consent = await screen.findByTestId("note-agent-consent");

    expect(markupInventory(container, MARKERS)).toEqual({
      testIds: ["acp-assistant", "note-agent-consent", "note-agent-writes"],
      tours: [],
      roles: [
        "alert",
        'button "Don\'t send"',
        'button "Send anyway"',
        'button "Hide prompt"',
        "status",
        'textbox "Message Claude Code"',
      ],
      markers: ["data-prompt-state=expanded", "data-glow-ring=true", "data-note-dock=true", "data-composer-shell"],
    });
    fireEvent.click(within(consent).getByRole("button", { name: "Don't send" }));
    expect(await gated).toBe(false);
  });
});
