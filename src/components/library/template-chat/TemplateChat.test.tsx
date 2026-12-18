// @vitest-environment jsdom
import { createRef, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AssistantLayoutParts, AssistantScopeValue } from "@/components/ai/assistant-scope";
import type { ChatComposerHandle } from "@/components/ai/composer/ChatComposer";

const harness = vi.hoisted(() => ({
  parts: {} as Record<string, unknown>,
  scope: null as AssistantScopeValue | null,
  scratch: vi.fn<() => Promise<string>>(),
  toolsets: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@/lib/tauri", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  getOrCreateScratchProject: () => harness.scratch(),
}));
vi.mock("@/contributions/load-ai-toolsets", () => ({ loadAiToolsets: () => harness.toolsets() }));
vi.mock("@/lib/log", () => ({ logError: (...args: unknown[]) => harness.logError(...args) }));
vi.mock("@/components/ai/ChatCore", async () => {
  const { useProvidedAssistantScope } = await import("@/components/ai/assistant-scope");
  return {
    ChatCore: () => {
      const scope = useProvidedAssistantScope();
      harness.scope = scope;
      return (scope?.layout?.render(harness.parts as unknown as AssistantLayoutParts) ?? null) as ReactNode;
    },
  };
});

import enLibrary from "@/i18n/locales/en/library.json" with { type: "json" };
import { assistantScopeHeld } from "@/components/ai/assistant-scope";
import { useChatsStore } from "@/store/chats";
import { useSettingsStore } from "@/store/settings";
import { TemplateChat, type TemplateChatStatus } from "./TemplateChat";
import { SUGGEST_CHANGES } from "./template-tools";

const lib = enLibrary.generate;
const SESSION = "s1";
const KEY = "template:s1";
const BOX = "message box";
const HINT = "Describe the template you want";
const SHORT_HINT = "P";
const LINES = {
  draft: "First draft",
  queued: "Queued",
  working: "Working",
  stack: "Stack",
  end: "End",
  only: "Only a reply",
};

function parts(overrides: Partial<AssistantLayoutParts> = {}): Record<string, unknown> {
  return {
    working: false,
    hasMessages: false,
    scrollRef: createRef<HTMLDivElement>(),
    onScroll: () => {},
    composer: <textarea data-testid="composer" aria-label={BOX} />,
    dialogs: <div data-testid="dialogs" />,
    newChat: () => {},
    openHistory: () => {},
    stop: () => {},
    chatCount: 0,
    setup: null,
    runtime: "built-in",
    phase: "idle",
    label: "Assistant",
    header: { title: null, untitledLabel: "", menu: [], actions: [], host: <div data-testid="header-host" /> },
    ...overrides,
  };
}

function handle(): ChatComposerHandle {
  return {
    focus: vi.fn(),
    setCaret: vi.fn(),
    insertText: vi.fn(),
    openFilePicker: vi.fn(),
    isEmpty: () => true,
    shellElement: () => null,
  };
}

async function mount(onStatus = vi.fn<(status: TemplateChatStatus) => void>()) {
  const submit = vi.fn();
  const view = render(
    <TemplateChat
      session={SESSION}
      host={{ submit }}
      snapshot={() => ({ versions: 0, shown: null })}
      placeholder={HINT}
      onStatus={onStatus}
    />,
  );
  await act(async () => {});
  return { view, onStatus, submit };
}

beforeEach(() => {
  harness.parts = parts();
  harness.scope = null;
  harness.scratch.mockReset().mockResolvedValue("scratch");
  harness.toolsets.mockReset().mockResolvedValue([{ id: "project-tools", mode: "chat", create: () => ({ read_file: {} }) }]);
  harness.logError.mockReset();
  useChatsStore.setState({ shownByScope: {} });
  localStorage.clear();
});

describe("TemplateChat", () => {
  it("shows a placeholder until the hidden project and the tools are ready, then the assistant", async () => {
    let finish: (id: string) => void = () => {};
    harness.scratch.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    render(
      <TemplateChat session={SESSION} host={{ submit: vi.fn() }} snapshot={() => ({ versions: 0, shown: null })} placeholder={SHORT_HINT} onStatus={vi.fn()} />,
    );
    expect(screen.getByTestId("template-generate-composer-loading")).toBeInTheDocument();
    expect(assistantScopeHeld(KEY)).toBe(true);
    await act(async () => finish("scratch"));
    expect(screen.getByTestId("composer")).toBeInTheDocument();
    expect(harness.scope).toMatchObject({ key: KEY, kind: "template", projectId: "scratch", storageKey: KEY });
    expect(harness.scope?.excludedNames).toContain("read_file");
    expect(harness.scope?.composer?.placeholder).toBe(SHORT_HINT);
    await expect(harness.scope?.contextBlock?.("")).resolves.toBe("### Drafts\nNo draft yet.");
  });

  it("says the chat couldn't start when the hidden project can't be made", async () => {
    harness.scratch.mockRejectedValue(new Error("disk full"));
    await mount();
    expect(screen.getByRole("alert")).toHaveTextContent(lib.review.chatFailed);
    expect(harness.logError).toHaveBeenCalledWith("prepare the template chat", expect.any(Error));
  });

  it("ignores a late answer after it is gone", async () => {
    let finish: (id: string) => void = () => {};
    let fail: (error: Error) => void = () => {};
    harness.scratch.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const first = render(
      <TemplateChat session={SESSION} host={{ submit: vi.fn() }} snapshot={() => ({ versions: 0, shown: null })} placeholder={SHORT_HINT} onStatus={vi.fn()} />,
    );
    first.unmount();
    await act(async () => finish("scratch"));
    harness.scratch.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    const second = render(
      <TemplateChat session="s2" host={{ submit: vi.fn() }} snapshot={() => ({ versions: 0, shown: null })} placeholder={SHORT_HINT} onStatus={vi.fn()} />,
    );
    second.unmount();
    await act(async () => fail(new Error("late")));
    expect(harness.scope).toBeNull();
  });

  it("puts the message box first and focuses it at the end before anything is sent", async () => {
    const onStatus = vi.fn();
    const composer = handle();
    harness.toolsets.mockResolvedValue([]);
    const { view } = await mount(onStatus);
    expect(harness.scope?.composer?.handle).toBeDefined();
    if (harness.scope?.composer?.handle) harness.scope.composer.handle.current = composer;
    view.rerender(
      <TemplateChat session={SESSION} host={{ submit: vi.fn() }} snapshot={() => ({ versions: 0, shown: null })} placeholder={HINT} onStatus={onStatus} />,
    );
    await waitFor(() => expect(composer.focus).toHaveBeenCalled());
    expect(composer.setCaret).toHaveBeenCalledWith(Number.MAX_SAFE_INTEGER);
    expect(onStatus).toHaveBeenLastCalledWith({ started: false, working: false, canSend: true });
    expect(document.querySelector('[data-template-chat="new"]')).not.toBeNull();
    expect(screen.getByTestId("dialogs")).toBeInTheDocument();
    expect(screen.getByTestId("header-host")).toBeInTheDocument();
  });

  it("shows a placeholder while the message box loads, and says it can't send yet", async () => {
    harness.parts = parts({ composer: null });
    const { onStatus } = await mount();
    expect(screen.getByTestId("template-generate-composer-loading")).toBeInTheDocument();
    expect(onStatus).toHaveBeenLastCalledWith({ started: false, working: false, canSend: false });
  });

  it("asks for a provider and opens Settings at AI Assistant when there is none", async () => {
    harness.parts = parts({ composer: null, setup: <div /> });
    await mount();
    expect(screen.getByText(lib.noProvider)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("template-generate-open-settings"));
    expect(useSettingsStore.getState().settingsOpen).toBe(true);
    expect(useSettingsStore.getState().settingsInitialSection).toBe("ai");
    act(() => useSettingsStore.setState({ settingsOpen: false }));
  });

  it("shows the thread above the message box once a message is sent", async () => {
    const scrollRef = createRef<HTMLDivElement>();
    harness.parts = parts({
      hasMessages: true,
      working: true,
      scrollRef,
      timeline: <p>{LINES.draft}</p>,
      queue: <p>{LINES.queued}</p>,
      status: <p>{LINES.working}</p>,
      stack: <p>{LINES.stack}</p>,
      scrollToEnd: <button type="button">{LINES.end}</button>,
      banners: [{ id: "quota", tone: "warning", message: "Storage is full" }],
      notices: [{ id: "model", group: "attention", tone: "neutral", title: "Pick a model" }],
    });
    const { onStatus } = await mount();
    const thread = screen.getByTestId("template-generate-thread");
    expect(scrollRef.current).toBe(thread);
    expect(thread).toHaveTextContent("Storage is full");
    expect(thread).toHaveTextContent(LINES.draft);
    expect(thread).toHaveTextContent(LINES.queued);
    expect(thread).toHaveTextContent(LINES.working);
    expect(screen.getByText("Pick a model")).toBeInTheDocument();
    expect(screen.getByText(LINES.stack)).toBeInTheDocument();
    expect(onStatus).toHaveBeenLastCalledWith({ started: true, working: true, canSend: true });
  });

  it("shows the thread without banners when there are none", async () => {
    harness.parts = parts({ hasMessages: true, timeline: <p>{LINES.only}</p> });
    await mount();
    expect(screen.getByTestId("template-generate-thread")).toHaveTextContent(LINES.only);
  });

  it("draws the dialog's cards under the latest reply", async () => {
    await mount();
    const send = vi.fn();
    const message = {
      role: "assistant" as const,
      content: "Here it is.",
      toolCalls: [{ id: "c", name: SUGGEST_CHANGES, status: "done" as const, output: JSON.stringify({ suggestions: ["Add a logo"] }) }],
    };
    render(<div>{harness.scope?.renderTurnExtras?.(message, { send, latest: true })}</div>);
    fireEvent.click(screen.getByRole("button", { name: "Add a logo" }));
    expect(send).toHaveBeenCalledWith("Add a logo");
  });

  it("drops the chat and lets go of the scope when it closes", async () => {
    const chat = { id: "chat_1", projectId: "scratch", title: "T", createdAt: 1, updatedAt: 1, messages: [], headOid: null, scope: KEY };
    const { view } = await mount();
    act(() => {
      useChatsStore.setState((state) => ({
        shownByScope: {
          ...state.shownByScope,
          [KEY]: { projectId: "scratch", chats: [chat], activeId: chat.id, skippedOnLoad: 0, owner: KEY },
        },
      }));
    });
    view.unmount();
    expect(assistantScopeHeld(KEY)).toBe(false);
    await waitFor(() => expect(localStorage.getItem("oleafly.chats.scratch")).toBe("[]"));
    expect(useChatsStore.getState().shownByScope[KEY]).toBeUndefined();
  });
});
