// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { BarChart3, Download, History, PictureInPicture2, Plus, Server, Settings2, Wrench } from "lucide-react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssistantHeaderModel, HeaderAction } from "@/components/ai/assistant-contracts";
import type { AssistantLayoutParts } from "@/components/ai/assistant-scope";
import { loadNamespace } from "@/i18n";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import enNotes from "@/i18n/locales/en/notes.json" with { type: "json" };
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import type { AttachedNoticeItem } from "@/components/ui/attached-notice";
import { useSettingsStore } from "@/store/settings";
import { NoteDock, NoteDockContext, type NoteDockUi } from "./NoteDock";
import "./tests/setup";

const MORE = enShell.toolbar.moreActions;

function action(id: string, label: string): HeaderAction {
  const icons: Record<string, HeaderAction["icon"]> = {
    "new-chat": Plus,
    "new-conversation": Plus,
    history: History,
    tools: Wrench,
    "usage-report": BarChart3,
    "mcp-servers": Server,
    settings: Settings2,
    "agent-setup": Settings2,
    float: PictureInPicture2,
  };
  return { id, label, icon: icons[id] ?? Plus, onSelect: vi.fn() };
}

const BUILT_IN: AssistantHeaderModel = {
  title: null,
  untitledLabel: enAi.history.untitled,
  menu: [],
  actions: [
    action("new-chat", enAi.header.newChat),
    action("history", enAi.header.chatHistory),
    action("float", enAi.shell.float),
    action("tools", "Tools · 3 of 4 enabled"),
    action("usage-report", enAi.header.usageReport),
    action("mcp-servers", enAi.header.mcpAriaLabel),
    action("settings", enAi.header.settings),
  ],
};

const AGENT: AssistantHeaderModel = {
  title: "Ratio check",
  untitledLabel: enAi.acp.untitledConversation,
  menu: [],
  actions: [
    action("new-conversation", enAi.acp.newConversation),
    action("history", enAi.header.chatHistory),
    action("usage-report", enAi.acp.usageReport),
    action("mcp-servers", enAi.header.mcpAriaLabel),
    action("agent-setup", enAi.acp.agentSetup),
  ],
};

function parts(over: Partial<AssistantLayoutParts> = {}): AssistantLayoutParts {
  return {
    working: false,
    hasMessages: false,
    scrollRef: { current: null },
    onScroll: () => {},
    composer: <div data-testid="composer" />,
    dialogs: <div data-testid="dialogs" />,
    newChat: vi.fn(),
    openHistory: vi.fn(),
    stop: vi.fn(),
    chatCount: 0,
    setup: null,
    runtime: "built-in",
    phase: "idle",
    label: "AI assistant",
    header: BUILT_IN,
    timeline: <p>{"Timeline"}</p>,
    queue: <p>{"Queued"}</p>,
    status: <p>{"Status"}</p>,
    ...over,
  };
}

const OPEN_MENU: AssistantHeaderModel["menu"] = [{ id: "export", label: "Export chat", icon: Download, onSelect: () => {} }];

function dock(over: Partial<NoteDockUi> = {}): NoteDockUi {
  return {
    noteId: "note-1",
    viewOnly: false,
    notices: [],
    collapse: vi.fn(),
    onStatus: vi.fn(),
    ...over,
  };
}

function show(shown: AssistantLayoutParts, ui: NoteDockUi = dock()) {
  const tree = (next: AssistantLayoutParts) => (
    <NoteDockContext.Provider value={ui}>
      <NoteDock parts={next} />
    </NoteDockContext.Provider>
  );
  const view = render(tree(shown));
  return { ...view, ui, again: (next: AssistantLayoutParts) => view.rerender(tree(next)) };
}

function card() {
  return screen.queryByRole("region", { name: enNotes.assistant.conversation });
}

function lead() {
  return document.querySelector<HTMLElement>("[data-note-dock-actions]");
}

beforeAll(async () => {
  await loadNamespace("ai");
  await loadNamespace("shell");
});

beforeEach(() => {
  useSettingsStore.setState({ settingsOpen: false });
});

describe("the Notes dock", () => {
  it("shows only the composer, with the dock marker, before the note has a conversation", () => {
    const { container } = show(parts());
    expect(card()).toBeNull();
    expect(screen.getByTestId("composer")).toBeInTheDocument();
    expect(screen.getByTestId("dialogs")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: MORE })).toBeNull();
    expect(screen.queryByText("Timeline")).toBeNull();
    expect(container.querySelector("[data-note-dock]")).toHaveAttribute("data-runtime", "built-in");
    expect(lead()).toBeNull();
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("puts History, New chat and Tools in the card header for the built-in runtime", () => {
    show(parts({ hasMessages: true, chatCount: 2, banners: [{ id: "quota", tone: "warning", message: "Storage is full" }] }));
    const region = card() as HTMLElement;
    expect(within(region).getByTestId("assistant-conversation-title")).toHaveTextContent(enAi.history.untitled);
    expect(within(region).queryByText("Masks")).toBeNull();
    const bar = within(region)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label"));
    expect(bar).toEqual([
      enAi.header.chatHistory,
      enAi.header.newChat,
      "Tools · 3 of 4 enabled",
      enNotes.assistant.foldConversation,
    ]);
    const thread = region.querySelector("[data-note-thread]") as HTMLElement;
    expect(thread.textContent).toBe("Storage is fullTimelineQueuedStatus");
  });

  it("puts History, New chat, Agent setup and Usage report in the card header for a CLI agent", () => {
    show(parts({ runtime: "acp", header: AGENT, hasMessages: true, chatCount: 1 }));
    const region = card() as HTMLElement;
    expect(within(region).getByTestId("assistant-conversation-title")).toHaveTextContent("Ratio check");
    expect(within(region).getByRole("button", { name: enAi.header.chatHistory })).toBeInTheDocument();
    expect(within(region).getByRole("button", { name: enAi.acp.newConversation })).toBeInTheDocument();
    expect(within(region).getByRole("button", { name: enAi.acp.agentSetup })).toBeInTheDocument();
    expect(within(region).getByRole("button", { name: enAi.acp.usageReport })).toBeInTheDocument();
    expect(within(region).queryByRole("button", { name: enAi.header.mcpAriaLabel })).toBeNull();
  });

  it("puts History above the box before a conversation exists when the note has saved ones", () => {
    const openHistory = vi.fn();
    const header = { ...BUILT_IN, actions: BUILT_IN.actions.map((entry) => (entry.id === "history" ? { ...entry, onSelect: openHistory } : entry)) };
    show(parts({ chatCount: 1, header, banners: [{ id: "quota", tone: "warning", message: "Storage is full" }] }));
    expect(card()).toBeNull();
    const row = lead() as HTMLElement;
    expect(within(row).getAllByRole("button").map((button) => button.textContent)).toEqual([enAi.header.chatHistory]);
    expect(row.compareDocumentPosition(screen.getByRole("alert")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("Status").compareDocumentPosition(screen.getByTestId("composer")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(within(row).getByRole("button", { name: enAi.header.chatHistory }));
    expect(openHistory).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: enNotes.assistant.foldConversation })).toBeNull();
  });

  it("adds New chat beside History once a conversation is open but still empty", () => {
    show(parts({ chatCount: 2, header: { ...BUILT_IN, menu: OPEN_MENU } }));
    expect(within(lead() as HTMLElement).getAllByRole("button").map((button) => button.textContent)).toEqual([
      enAi.header.chatHistory,
      enAi.header.newChat,
    ]);
  });

  it("offers New chat without History when the open conversation is the note's first", () => {
    show(parts({ chatCount: 0, header: { ...BUILT_IN, menu: OPEN_MENU } }));
    expect(within(lead() as HTMLElement).getAllByRole("button").map((button) => button.textContent)).toEqual([
      enAi.header.newChat,
    ]);
  });

  it("moves History and New chat into the card header once the conversation has messages", () => {
    show(parts({ hasMessages: true, chatCount: 1, header: { ...BUILT_IN, menu: OPEN_MENU } }));
    expect(lead()).toBeNull();
    expect(within(card() as HTMLElement).getByRole("button", { name: enAi.header.chatHistory })).toBeInTheDocument();
  });

  it("folds the conversation to a strip that names the thread it opens, and opens it when a turn starts", () => {
    const shown = parts({ hasMessages: true, chatCount: 1 });
    const { again } = show(shown);
    const threadId = card()?.querySelector("[data-note-thread]")?.id;
    const fold = screen.getByRole("button", { name: enNotes.assistant.foldConversation });
    expect(fold).toHaveAttribute("aria-expanded", "true");
    expect(fold).toHaveAttribute("aria-controls", threadId);
    fireEvent.click(fold);
    expect(card()).toBeNull();
    const strip = screen.getByRole("button", { name: enNotes.assistant.showConversation });
    expect(strip).toHaveAttribute("aria-expanded", "false");
    expect(strip).toHaveAttribute("aria-controls", threadId);
    again({ ...shown, working: true });
    expect(card()).toBeInTheDocument();
  });

  it("keeps keyboard focus on the toggle that takes the place of the one it pressed", () => {
    const shown = parts({ hasMessages: true, chatCount: 1 });
    const { again } = show(shown);
    const fold = screen.getByRole("button", { name: enNotes.assistant.foldConversation });
    fold.focus();
    fireEvent.click(fold);
    const strip = screen.getByRole("button", { name: enNotes.assistant.showConversation });
    expect(strip).toHaveFocus();
    fireEvent.click(strip);
    expect(screen.getByRole("button", { name: enNotes.assistant.foldConversation })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: enNotes.assistant.foldConversation }));
    expect(screen.getByRole("button", { name: enNotes.assistant.showConversation })).toHaveFocus();
    again({ ...shown, working: true });
    expect(screen.getByRole("button", { name: enNotes.assistant.foldConversation })).toHaveFocus();
  });

  it("leaves focus where it was when the toggle was not focused", () => {
    const shown = parts({ hasMessages: true, chatCount: 1 });
    const { again } = show(shown);
    const outside = document.createElement("button");
    document.body.append(outside);
    outside.focus();
    fireEvent.click(screen.getByRole("button", { name: enNotes.assistant.foldConversation }));
    expect(outside).toHaveFocus();
    again({ ...shown, working: true });
    expect(outside).toHaveFocus();
    outside.remove();
  });

  it("moves banners, the queue and the status above the composer while the thread is folded", () => {
    const shown = parts({ hasMessages: true, chatCount: 1, banners: [{ id: "save", tone: "warning", message: "Chat couldn't be saved" }] });
    show(shown);
    const thread = card()?.querySelector("[data-note-thread]") as HTMLElement;
    expect(within(thread).getByText("Chat couldn't be saved")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: enNotes.assistant.foldConversation }));
    expect(within(thread).queryByText("Chat couldn't be saved")).toBeNull();
    expect(within(thread).queryByText("Queued")).toBeNull();
    expect(within(thread).queryByText("Status")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("Chat couldn't be saved");
    const composer = screen.getByTestId("composer");
    for (const text of ["Queued", "Status"]) {
      expect(screen.getByText(text).compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("shows a prompt queued before the conversation has its first message", () => {
    show(parts({ runtime: "acp", header: AGENT }));
    expect(card()).toBeNull();
    const queued = screen.getByText("Queued");
    expect(queued.compareDocumentPosition(screen.getByTestId("composer")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("gives a CLI note its saved conversations and a new one above the box before any message", () => {
    const { again } = show(parts({ runtime: "acp", header: AGENT, chatCount: 0 }));
    expect(lead()).toBeNull();
    again(parts({ runtime: "acp", header: AGENT, chatCount: 1 }));
    expect(card()).toBeNull();
    expect(within(lead() as HTMLElement).getAllByRole("button").map((button) => button.textContent)).toEqual([
      enAi.header.chatHistory,
    ]);
    again(parts({ runtime: "acp", header: { ...AGENT, menu: OPEN_MENU }, chatCount: 1 }));
    expect(within(lead() as HTMLElement).getAllByRole("button").map((button) => button.textContent)).toEqual([
      enAi.header.chatHistory,
      enAi.acp.newConversation,
    ]);
  });

  it("reports when the assistant works, how to stop it and which model or agent it uses", () => {
    const stop = vi.fn();
    const logo = <span data-testid="provider-logo" />;
    const { ui, again } = show(parts({ stop }));
    expect(ui.onStatus).toHaveBeenLastCalledWith(false, stop, undefined, undefined);
    again(parts({ stop, working: true, agentLabel: "GPT-5", agentLogo: logo }));
    expect(ui.onStatus).toHaveBeenLastCalledWith(true, stop, "GPT-5", logo);
  });

  it("stacks environment notices before attention ones above the composer", () => {
    const note: AttachedNoticeItem = { id: "consent", group: "attention", tone: "warning", title: "Let the agent change files", testId: "consent" };
    const trust: AttachedNoticeItem = { id: "trust", group: "environment", tone: "warning", title: "Trust this folder", testId: "trust" };
    const approval: AttachedNoticeItem = { id: "approval", group: "attention", tone: "warning", title: "Approve", testId: "approval" };
    show(parts({ notices: [approval, trust] }), dock({ notices: [note] }));
    const order = [...document.querySelectorAll("[data-notice-group]")].map((item) => item.getAttribute("data-testid"));
    expect(order).toEqual(["trust", "consent", "approval"]);
    const composer = screen.getByTestId("composer");
    expect(screen.getByTestId("approval").compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("swaps the composer for a read-only bar with no strip under it", () => {
    const ui = dock({ viewOnly: true });
    show(parts({ hasMessages: true, chatCount: 1 }), ui);
    expect(screen.queryByTestId("composer")).toBeNull();
    expect(screen.getByText(enNotes.assistant.viewOnly)).toBeInTheDocument();
    expect(card()).toHaveTextContent("Timeline");
    expect(screen.queryByRole("group", { name: enAi.composer.stripLabel })).toBeNull();
    expect(screen.queryByTestId("composer-strip")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: enNotes.prompt.collapse }));
    expect(ui.collapse).toHaveBeenCalledOnce();
  });

  it("offers to connect a provider in the same bar while none is set up", () => {
    const openSettingsAt = vi.spyOn(useSettingsStore.getState(), "openSettingsAt");
    show(parts({ composer: null, setup: <p>{"Provider setup"}</p> }));
    expect(screen.queryByText("Provider setup")).toBeNull();
    expect(screen.getByText(enAi.provider.connectTitle)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: enNotes.assistant.connectProvider }));
    expect(openSettingsAt).toHaveBeenCalledWith("ai");
    expect(screen.queryByTestId("composer-strip")).toBeNull();
  });

  it("uses design-system controls without rings or pixel text", () => {
    show(parts({ hasMessages: true, chatCount: 1 }), dock({ viewOnly: true }));
    for (const element of document.querySelectorAll("[class]")) {
      expect(element.getAttribute("class")).not.toMatch(/(?:^|\s)(?:\S*:)?(?:ring-|outline-)|text-\[\d+px\]/u);
    }
  });
});
