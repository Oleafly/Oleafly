// @vitest-environment jsdom

import { useLayoutEffect, useRef } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentTodo } from "@/store/agent-todos";
import type { ChatMessage, TurnTiming } from "@/store/chats";
import { createLiveMessageStore, type LiveMessageStore } from "./live-message";
import { CHAT_SCROLL_TO_INDEX_EVENT, holdChatAnchor, restoredPosition } from "./chat-scroll";
import { useConversationFollow } from "./use-conversation-follow";
import { PathResolverProvider } from "@/components/ui/path-resolver";
import {
  estimateMessageHeight,
  initialMountIndex,
  messageOffsets,
  MessageList,
  nextMountIndex,
  visibleRange,
  type RenderedMessage,
} from "./MessageList";

const itemRenders = vi.hoisted(() => new Map<string, number>());

vi.mock("@/components/ai/chat-parts", async () => {
  const { memo } = await import("react");
  const { usePathResolver } = await import("@/components/ui/path-resolver");
  return {
    MessageItem: memo(function MessageItem({
      msg,
      expansionScope,
      regenerateKind,
      editable,
      onMessageAction,
      turn,
      todos,
      latest,
      assistantName,
      approvalWaitingId,
    }: {
      msg: ChatMessage;
      expansionScope?: string;
      regenerateKind?: string;
      editable?: boolean;
      onMessageAction?: (action: string, id: string) => void;
      turn?: TurnTiming;
      todos?: readonly AgentTodo[];
      latest?: boolean;
      assistantName?: string;
      approvalWaitingId?: string;
    }) {
      itemRenders.set(msg.id ?? "", (itemRenders.get(msg.id ?? "") ?? 0) + 1);
      const resolved = usePathResolver()?.resolve("chapters/intro.tex")?.kind ?? "";
      return (
        <button
          type="button"
          data-testid="message-item"
          data-scope={expansionScope}
          data-content={msg.content}
          data-regenerate={regenerateKind ?? ""}
          data-editable={editable ? "true" : "false"}
          data-turn={turn?.status ?? ""}
          data-todos={todos?.length ?? 0}
          data-latest={latest ? "true" : "false"}
          data-assistant={assistantName ?? ""}
          data-waiting-call={approvalWaitingId ?? ""}
          data-resolved={resolved}
          onClick={() => onMessageAction?.("edit", msg.id ?? "")}
        >
          {msg.id}
        </button>
      );
    }),
  };
});

function conversation(count: number, chars = 100): RenderedMessage[] {
  return Array.from({ length: count }, (_, index) => ({
    key: `m-${index}`,
    index,
    live: index === count - 1,
    isLatestAssistant: index === count - 1,
    msg: {
      id: `m-${index}`,
      role: index % 2 === 0 ? "user" : "assistant",
      content: "x".repeat(chars),
    },
  }));
}

function geometry(element: HTMLElement, values: { top: number; height: number; scrollHeight: number }) {
  Object.defineProperties(element, {
    scrollTop: {
      configurable: true,
      get: () => values.top,
      set: (value: number) => { values.top = value; },
    },
    clientHeight: { configurable: true, get: () => values.height },
    scrollHeight: { configurable: true, get: () => values.scrollHeight },
    scrollTo: {
      configurable: true,
      value: ({ top }: ScrollToOptions) => { values.top = top ?? values.top; },
    },
  });
}

let extrasRenders = 0;

function Harness({ messages, chatId, nearBottom, live, onCommit }: {
  messages: RenderedMessage[];
  chatId: string | null;
  nearBottom: boolean;
  live?: LiveMessageStore;
  onCommit?: (container: HTMLDivElement | null) => void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const nearBottomRef = useRef(nearBottom);
  nearBottomRef.current = nearBottom;
  useLayoutEffect(() => {
    onCommit?.(scrollRef.current);
  });
  return (
    <div ref={scrollRef} data-testid="scroll">
      <MessageList
        messages={messages}
        chatId={chatId}
        scrollRef={scrollRef}
        nearBottomRef={nearBottomRef}
        live={live}
        renderExtras={(entry) => {
          extrasRenders += 1;
          return <span data-testid="extras">{entry.index}</span>;
        }}
      />
    </div>
  );
}

let resizeObserver: {
  elements: Set<Element>;
  callback: ResizeObserverCallback;
  disconnected: boolean;
} | null = null;

describe("MessageList windowing", () => {
  beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    vi.stubGlobal("ResizeObserver", class {
      elements = new Set<Element>();
      disconnected = false;
      callback: ResizeObserverCallback;

      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
        resizeObserver = this;
      }

      observe = (element: Element) => { this.elements.add(element); };
      unobserve = (element: Element) => { this.elements.delete(element); };
      disconnect = () => {
        this.disconnected = true;
        this.elements.clear();
      };
    });
  });

  afterEach(() => {
    cleanup();
    resizeObserver = null;
    itemRenders.clear();
    vi.unstubAllGlobals();
  });

  it("estimates rows and calculates a bounded visible range", () => {
    const messages = conversation(100);
    const offsets = messageOffsets(messages, new Map());
    const range = visibleRange(offsets, offsets[50], 500, 400);

    expect(initialMountIndex(messages)).toBe(90);
    expect(range.visible).toBe(50);
    expect(range.start).toBeLessThan(50);
    expect(range.end).toBeGreaterThan(50);
    expect(range.end - range.start).toBeLessThan(30);
    expect(estimateMessageHeight({ role: "assistant", content: "x".repeat(1_000_000) })).toBe(6000);
  });

  it("estimates a message that only ran tools as the one compact row it shows", () => {
    const step = { name: "read_file main.tex", status: "done" as const };
    const toolsOnly = estimateMessageHeight({ role: "assistant", content: "", toolCalls: [step] });
    const withText = estimateMessageHeight({ role: "assistant", content: "Done.", toolCalls: [step] });

    expect(toolsOnly).toBe(37);
    expect(estimateMessageHeight({ role: "assistant", content: "", toolCalls: [step, step, step] })).toBe(37);
    expect(withText).toBeGreaterThanOrEqual(64);
  });

  it("mounts only the newest window from a long history", () => {
    const { container } = render(<Harness messages={conversation(200)} chatId="chat-a" nearBottom />);

    expect(container.querySelectorAll('[data-testid="message-item"]')).toHaveLength(10);
    expect(container.querySelector('[data-message-spacer="top"]')).not.toBeNull();
    expect(container.querySelector('[data-mm-index="199"]')).not.toBeNull();
    expect(container.querySelector('[data-mm-index="0"]')).toBeNull();
  });

  it("mounts earlier rows when the reader scrolls back", () => {
    const view = render(<Harness messages={conversation(200)} chatId="chat-a" nearBottom={false} />);
    const scroll = view.getByTestId("scroll");
    const values = { top: 0, height: 500, scrollHeight: 30_000 };
    geometry(scroll, values);

    fireEvent.scroll(scroll);

    expect(view.container.querySelector('[data-mm-index="0"]')).not.toBeNull();
    expect(view.container.querySelector('[data-mm-index="199"]')).toBeNull();
    expect(view.container.querySelectorAll('[data-testid="message-item"]').length).toBeLessThan(30);
  });

  it("jumps to an unmounted row by index", () => {
    const messages = conversation(200);
    const view = render(<Harness messages={messages} chatId="chat-a" nearBottom={false} />);
    const scroll = view.getByTestId("scroll");
    const values = { top: 20_000, height: 500, scrollHeight: 30_000 };
    geometry(scroll, values);
    const offsets = messageOffsets(messages, new Map());

    act(() => {
      scroll.dispatchEvent(new CustomEvent(CHAT_SCROLL_TO_INDEX_EVENT, {
        detail: { index: 4 },
      }));
    });

    expect(values.top).toBe(Math.max(0, offsets[4] - 24));
    expect(view.container.querySelector('[data-mm-index="4"]')).not.toBeNull();
  });

  it("holds a smooth jump on its row while the rows above it are measured", () => {
    const messages = conversation(200);
    const view = render(<Harness messages={messages} chatId="chat-a" nearBottom={false} />);
    const scroll = view.getByTestId("scroll");
    const values = { top: 20_000, height: 500, scrollHeight: 60_000 };
    geometry(scroll, values);
    const writes: number[] = [];
    const aims: ScrollToOptions[] = [];
    Object.defineProperties(scroll, {
      scrollTop: {
        configurable: true,
        get: () => values.top,
        set: (value: number) => {
          writes.push(value);
          values.top = value;
        },
      },
      scrollTo: { configurable: true, value: (options: ScrollToOptions) => aims.push(options) },
    });
    const offsets = messageOffsets(messages, new Map());

    act(() => {
      scroll.dispatchEvent(new CustomEvent(CHAT_SCROLL_TO_INDEX_EVENT, {
        detail: { index: 4, behavior: "smooth" },
      }));
    });
    const current = resizeObserver;
    if (!current) throw new Error("missing resize observer");
    const above = [...current.elements].filter((row) => Number((row as HTMLElement).dataset.mmIndex) < 4);
    expect(above).toHaveLength(4);

    act(() => {
      current.callback(above.map((row) => ({
        target: row,
        contentRect: { height: 0 },
        borderBoxSize: [{ blockSize: estimateMessageHeight(messages[Number((row as HTMLElement).dataset.mmIndex)].msg) + 100 }],
      })) as unknown as ResizeObserverEntry[], current as unknown as ResizeObserver);
    });

    expect(writes).toEqual([]);
    expect(aims).toEqual([
      { top: offsets[4] - 24, behavior: "smooth" },
      { top: offsets[4] + 400 - 24, behavior: "smooth" },
    ]);
  });

  it("resets the window when the conversation changes", () => {
    const view = render(<Harness messages={conversation(80)} chatId="chat-a" nearBottom />);
    view.rerender(<Harness messages={conversation(35)} chatId="chat-b" nearBottom />);

    expect(view.container.querySelector('[data-mm-index="34"]')).not.toBeNull();
    expect(view.container.querySelector('[data-mm-index="79"]')).toBeNull();
    expect(view.container.querySelectorAll('[data-testid="message-item"]')).toHaveLength(10);
  });

  it("follows appended messages only while the reader is near the bottom", () => {
    const first = conversation(20);
    const view = render(<Harness messages={first} chatId="chat-a" nearBottom={false} />);
    const scroll = view.getByTestId("scroll");
    const values = { top: 250, height: 500, scrollHeight: 5_000 };
    geometry(scroll, values);
    view.rerender(<Harness messages={conversation(21)} chatId="chat-a" nearBottom={false} />);
    expect(values.top).toBe(250);

    values.scrollHeight = 5_400;
    view.rerender(<Harness messages={conversation(22)} chatId="chat-a" nearBottom />);
    expect(values.top).toBe(5_400);
  });

  it("remeasures a growing row, keeps the bottom pinned, and disconnects its observer", () => {
    const view = render(<Harness messages={conversation(20)} chatId="chat-a" nearBottom />);
    const scroll = view.getByTestId("scroll");
    const values = { top: 100, height: 500, scrollHeight: 8_000 };
    geometry(scroll, values);
    const current = resizeObserver;
    if (!current) throw new Error("missing resize observer");
    const row = [...current.elements].at(-1);
    if (!row) throw new Error("missing observed row");

    act(() => {
      current.callback([
        {
          target: row,
          contentRect: { height: 420 },
          borderBoxSize: [],
        } as unknown as ResizeObserverEntry,
      ], current as unknown as ResizeObserver);
    });

    expect(values.top).toBe(8_000);
    view.unmount();
    expect(current.disconnected).toBe(true);
  });

  it("keeps the reader's place when switching chats away from the bottom", () => {
    const view = render(<Harness messages={conversation(30)} chatId="chat-a" nearBottom={false} />);
    const scroll = view.getByTestId("scroll");
    const values = { top: 300, height: 500, scrollHeight: 4_000 };
    geometry(scroll, values);

    view.rerender(<Harness messages={conversation(12)} chatId="chat-b" nearBottom={false} />);

    expect(values.top).toBe(300);
    const expected = visibleRange(messageOffsets(conversation(12), new Map()), 300, 500).visible;
    expect(scroll.dataset.chatVisibleIndex).toBe(String(expected));
  });

  it("marks the last row visible when a new chat has not laid out yet", () => {
    const view = render(<Harness messages={conversation(5)} chatId="chat-a" nearBottom />);
    const scroll = view.getByTestId("scroll");
    geometry(scroll, { top: 0, height: 0, scrollHeight: 0 });

    view.rerender(<Harness messages={conversation(7)} chatId="chat-b" nearBottom />);

    expect(scroll.dataset.chatVisibleIndex).toBe("6");
  });

  it("jumps to the first row when the request names no index, and sets scrollTop without scrollTo", () => {
    const view = render(<Harness messages={conversation(40)} chatId="chat-a" nearBottom={false} />);
    const scroll = view.getByTestId("scroll");
    const values = { top: 3_000, height: 500 };
    Object.defineProperties(scroll, {
      scrollTop: { configurable: true, get: () => values.top, set: (value: number) => { values.top = value; } },
      clientHeight: { configurable: true, get: () => values.height },
      scrollTo: { configurable: true, value: undefined },
    });

    act(() => {
      scroll.dispatchEvent(new CustomEvent(CHAT_SCROLL_TO_INDEX_EVENT));
    });

    expect(values.top).toBe(0);
    expect(scroll.dataset.chatVisibleIndex).toBe("0");
    expect(view.container.querySelector('[data-mm-index="0"]')).not.toBeNull();
  });

  it("keeps rows above the viewport from shifting what the reader sees", () => {
    const view = render(<Harness messages={conversation(12)} chatId="chat-a" nearBottom={false} />);
    const scroll = view.getByTestId("scroll");
    const values = { top: 2_000, height: 500, scrollHeight: 9_000 };
    geometry(scroll, values);
    const current = resizeObserver;
    if (!current) throw new Error("missing resize observer");
    const rows = [...current.elements] as HTMLElement[];
    const firstRow = rows.find((row) => row.dataset.mmIndex === "2") as HTMLElement;
    const estimate = estimateMessageHeight(conversation(12)[2].msg);

    act(() => {
      current.callback([
        { target: firstRow, contentRect: { height: 0 }, borderBoxSize: [{ blockSize: estimate + 100 }] },
      ] as unknown as ResizeObserverEntry[], current as unknown as ResizeObserver);
    });

    expect(values.top).toBe(2_100);
  });

  it("anchors by the height a row shorter than the estimate really measures", () => {
    const view = render(<Harness messages={conversation(12)} chatId="chat-a" nearBottom={false} />);
    const scroll = view.getByTestId("scroll");
    const values = { top: 2_000, height: 500, scrollHeight: 9_000 };
    geometry(scroll, values);
    const current = resizeObserver;
    if (!current) throw new Error("missing resize observer");
    const row = [...current.elements].find((element) => (element as HTMLElement).dataset.mmIndex === "2") as HTMLElement;
    const estimate = estimateMessageHeight(conversation(12)[2].msg);

    act(() => {
      current.callback([
        { target: row, contentRect: { height: 0 }, borderBoxSize: [{ blockSize: 20 }] },
      ] as unknown as ResizeObserverEntry[], current as unknown as ResizeObserver);
    });

    expect(values.top).toBe(2_000 - (estimate - 20));
  });

  it("turns off the browser's scroll anchoring, which would repeat the list's own", () => {
    const view = render(<Harness messages={conversation(4)} chatId="chat-a" nearBottom />);

    expect(view.getByTestId("scroll").style.overflowAnchor).toBe("none");
  });

  it("ignores resize notices for unknown rows and unchanged heights", () => {
    const view = render(<Harness messages={conversation(4)} chatId="chat-a" nearBottom />);
    const scroll = view.getByTestId("scroll");
    const values = { top: 100, height: 500, scrollHeight: 2_000 };
    geometry(scroll, values);
    const current = resizeObserver;
    if (!current) throw new Error("missing resize observer");
    const row = [...current.elements][1] as HTMLElement;
    const stranger = document.createElement("div");
    const orphan = document.createElement("div");
    orphan.dataset.messageKey = "gone";
    orphan.dataset.mmIndex = "99";
    const same = estimateMessageHeight(conversation(4)[1].msg);

    act(() => {
      current.callback([
        { target: stranger, contentRect: { height: 500 }, borderBoxSize: [] },
        { target: orphan, contentRect: { height: 500 }, borderBoxSize: [] },
        { target: row, contentRect: { height: same }, borderBoxSize: [] },
      ] as unknown as ResizeObserverEntry[], current as unknown as ResizeObserver);
    });

    expect(values.top).toBe(100);
  });

  it("renders without a ResizeObserver and scopes rows to an unnamed chat", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    const { container } = render(<Harness messages={conversation(3)} chatId={null} nearBottom />);

    expect(container.querySelectorAll('[data-testid="message-item"]')).toHaveLength(3);
    expect(container.querySelector('[data-testid="message-item"]')).toHaveAttribute("data-scope", "chat:m-0");
  });

  it("estimates each message once while its content stays the same", () => {
    let reads = 0;
    const messages = conversation(60).map((entry) => {
      const content = entry.msg.content;
      const msg = { ...entry.msg } as ChatMessage;
      Object.defineProperty(msg, "content", {
        get: () => {
          if (entry.index < 40) reads += 1;
          return content;
        },
      });
      return { ...entry, msg };
    });
    const view = render(<Harness messages={messages} chatId="chat-a" nearBottom />);
    const afterMount = reads;

    view.rerender(<Harness messages={[...messages]} chatId="chat-a" nearBottom />);
    view.rerender(<Harness messages={messages.map((entry) => ({ ...entry }))} chatId="chat-a" nearBottom />);

    expect(afterMount).toBeGreaterThan(0);
    expect(reads).toBe(afterMount);
  });

  it("renders streamed text into the newest row without rendering the other rows", () => {
    const messages = conversation(8);
    const live = createLiveMessageStore();
    const view = render(<Harness messages={messages} chatId="chat-a" nearBottom live={live} />);
    const newest = messages[7].msg;
    const before = new Map(itemRenders);

    act(() => live.set({ base: newest, message: { ...newest, content: "Streamed so far" } }));

    expect(view.container.querySelector('[data-mm-index="7"] [data-testid="message-item"]'))
      .toHaveAttribute("data-content", "Streamed so far");
    expect(itemRenders.get("m-7")).toBe((before.get("m-7") ?? 0) + 1);
    for (const index of [0, 1, 2, 3, 4, 5, 6]) {
      expect(itemRenders.get(`m-${index}`)).toBe(before.get(`m-${index}`));
    }
  });

  it("renders a streamed change into the one row it belongs to and skips the extras of every other row", () => {
    const messages = conversation(8);
    const live = createLiveMessageStore();
    const view = render(<Harness messages={messages} chatId="chat-a" nearBottom live={live} />);
    const tool = messages[5].msg;
    const before = new Map(itemRenders);
    const extrasBefore = extrasRenders;

    act(() => live.set({ base: tool, message: { ...tool, content: "Tool output so far" } }));

    expect(view.container.querySelector('[data-mm-index="5"] [data-testid="message-item"]'))
      .toHaveAttribute("data-content", "Tool output so far");
    expect(itemRenders.get("m-5")).toBe((before.get("m-5") ?? 0) + 1);
    for (const index of [0, 1, 2, 3, 4, 6, 7]) {
      expect(itemRenders.get(`m-${index}`)).toBe(before.get(`m-${index}`));
    }
    expect(extrasRenders).toBe(extrasBefore + 1);

    act(() => live.set(null));

    expect(view.container.querySelector('[data-mm-index="5"] [data-testid="message-item"]'))
      .toHaveAttribute("data-content", tool.content);
    expect(extrasRenders).toBe(extrasBefore + 2);
  });

  it("drops streamed text once the conversation moves past the message it started from", () => {
    const messages = conversation(4);
    const live = createLiveMessageStore();
    const view = render(<Harness messages={messages} chatId="chat-a" nearBottom live={live} />);
    act(() => live.set({ base: messages[3].msg, message: { ...messages[3].msg, content: "stale" } }));

    const replaced = messages.map((entry, index) =>
      index === 3 ? { ...entry, msg: { ...entry.msg, content: "final" } } : entry,
    );
    view.rerender(<Harness messages={replaced} chatId="chat-a" nearBottom live={live} />);

    expect(view.container.querySelector('[data-mm-index="3"] [data-testid="message-item"]'))
      .toHaveAttribute("data-content", "final");
  });

  it("keeps the list from rendering again when a mounted row grows", () => {
    const view = render(<Harness messages={conversation(20)} chatId="chat-a" nearBottom />);
    const scroll = view.getByTestId("scroll");
    const values = { top: 100, height: 500, scrollHeight: 8_000 };
    geometry(scroll, values);
    const current = resizeObserver;
    if (!current) throw new Error("missing resize observer");
    const row = [...current.elements].at(-1) as HTMLElement;
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    const before = extrasRenders;

    act(() => {
      current.callback([
        { target: row, contentRect: { height: 0 }, borderBoxSize: [{ blockSize: 900 }] },
      ] as unknown as ResizeObserverEntry[], current as unknown as ResizeObserver);
    });

    expect(values.top).toBe(8_000);
    expect(extrasRenders).toBe(before);
  });

  it("mounts the rows for a scroll position before the next frame", () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    const view = render(<Harness messages={conversation(200)} chatId="chat-a" nearBottom={false} />);
    const scroll = view.getByTestId("scroll");
    geometry(scroll, { top: 0, height: 500, scrollHeight: 30_000 });

    fireEvent.scroll(scroll);

    expect(view.container.querySelector('[data-mm-index="0"]')).not.toBeNull();
    expect(scroll.dataset.chatVisibleIndex).toBe("0");
  });

  it("announces the visible row only when it changes", () => {
    const view = render(<Harness messages={conversation(200)} chatId="chat-a" nearBottom={false} />);
    const scroll = view.getByTestId("scroll");
    const values = { top: 0, height: 500, scrollHeight: 30_000 };
    geometry(scroll, values);
    const announced: number[] = [];
    scroll.addEventListener("oleafly:chat-visible-index", (event) => {
      announced.push((event as CustomEvent<number>).detail);
    });

    values.top = 2;
    fireEvent.scroll(scroll);
    values.top = 4;
    fireEvent.scroll(scroll);
    values.top = 15_000;
    fireEvent.scroll(scroll);
    fireEvent.scroll(scroll);

    const expected = visibleRange(messageOffsets(conversation(200), new Map()), 15_000, 500).visible;
    expect(announced).toEqual([0, expected]);
  });

  it("leaves the reader in place while a row they are reading grows below them", () => {
    const messages = conversation(12);
    const view = render(<Harness messages={messages} chatId="chat-a" nearBottom={false} />);
    const scroll = view.getByTestId("scroll");
    const offsets = messageOffsets(messages, new Map());
    const values = { top: offsets[11] + 40, height: 500, scrollHeight: 9_000 };
    geometry(scroll, values);
    fireEvent.scroll(scroll);
    const current = resizeObserver;
    if (!current) throw new Error("missing resize observer");
    const newest = [...current.elements].find((row) => (row as HTMLElement).dataset.mmIndex === "11");

    act(() => {
      current.callback([
        { target: newest, contentRect: { height: 0 }, borderBoxSize: [{ blockSize: 2_000 }] },
      ] as unknown as ResizeObserverEntry[], current as unknown as ResizeObserver);
    });

    expect(values.top).toBe(offsets[11] + 40);
  });

  it("mounts only enough of the newest long replies to fill the first screen", () => {
    const view = render(<Harness messages={conversation(50, 20_000)} chatId="chat-a" nearBottom />);

    expect(view.container.querySelectorAll('[data-testid="message-item"]')).toHaveLength(2);
    expect(view.container.querySelector('[data-mm-index="49"]')).not.toBeNull();
  });

  it("renders the newest rows of another conversation in the same commit as the switch", () => {
    const view = render(<Harness messages={conversation(80)} chatId="chat-a" nearBottom />);
    const next = conversation(35).map((entry) => ({
      ...entry,
      key: `b-${entry.index}`,
      msg: { ...entry.msg, id: `b-${entry.index}` },
    }));
    let newestAtCommit: boolean | null = null;

    view.rerender(
      <Harness
        messages={next}
        chatId="chat-b"
        nearBottom
        onCommit={(container) => {
          newestAtCommit ??= container?.querySelector('[data-mm-index="34"]') !== null;
        }}
      />,
    );

    expect(newestAtCommit).toBe(true);
    expect(itemRenders.get("b-34")).toBe(1);
  });

  it("mounts an appended message in the same commit when the window reaches the end", () => {
    const view = render(<Harness messages={conversation(20)} chatId="chat-a" nearBottom />);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });

    view.rerender(<Harness messages={conversation(21)} chatId="chat-a" nearBottom />);

    expect(view.container.querySelector('[data-mm-index="20"]')).not.toBeNull();
  });

  it("mounts the previous page of rows above a mounted index", () => {
    const messages = conversation(25);

    expect(nextMountIndex(messages, 18)).toBe(8);
    expect(nextMountIndex(messages, 4)).toBe(0);
    expect(nextMountIndex(messages, 99)).toBe(15);
  });
});

describe("message actions in the list", () => {
  it("passes each row its actions and the action handler", () => {
    const onMessageAction = vi.fn();
    const rows: RenderedMessage[] = [
      { key: "u", index: 0, live: false, isLatestAssistant: false, msg: { id: "u", role: "user", content: "q" }, actions: { editable: true } },
      { key: "a", index: 1, live: false, isLatestAssistant: true, msg: { id: "a", role: "assistant", content: "r" }, actions: { regenerate: "retry" } },
    ];
    const scrollRef = { current: null };
    const nearBottomRef = { current: true };
    const { getAllByTestId } = render(
      <MessageList
        messages={rows}
        chatId="c"
        scrollRef={scrollRef}
        nearBottomRef={nearBottomRef}
        onMessageAction={onMessageAction}
      />,
    );
    const items = getAllByTestId("message-item");
    expect(items[0]).toHaveAttribute("data-editable", "true");
    expect(items[1]).toHaveAttribute("data-regenerate", "retry");
    fireEvent.click(items[0]);
    expect(onMessageAction).toHaveBeenCalledWith("edit", "u");
  });

  it("passes each row its turn, todos, latest flag, waiting call and the assistant's name", () => {
    const rows: RenderedMessage[] = [
      { key: "u", index: 0, live: false, isLatestAssistant: false, msg: { id: "u", role: "user", content: "q" } },
      {
        key: "a",
        index: 1,
        live: false,
        isLatestAssistant: true,
        msg: { id: "a", role: "assistant", content: "r" },
        turn: { startedAt: 1, endedAt: 5, workMs: 4, status: "done" },
        todos: [{ id: "t", content: "Compile", status: "pending" }],
        approvalWaitingId: "call-2",
      },
    ];
    const { getAllByTestId } = render(
      <MessageList messages={rows} chatId="c" scrollRef={{ current: null }} assistantName="Claude Code" />,
    );
    const items = getAllByTestId("message-item");

    expect(items[1]).toHaveAttribute("data-turn", "done");
    expect(items[1]).toHaveAttribute("data-todos", "1");
    expect(items[1]).toHaveAttribute("data-latest", "true");
    expect(items[0]).toHaveAttribute("data-latest", "false");
    expect(items.map((item) => item.getAttribute("data-waiting-call"))).toEqual(["", "call-2"]);
    expect(items.map((item) => item.getAttribute("data-assistant"))).toEqual(["Claude Code", "Claude Code"]);
  });
});

describe("path chips in the list", () => {
  const rows: RenderedMessage[] = [
    { key: "a", index: 0, live: false, isLatestAssistant: true, msg: { id: "a", role: "assistant", content: "r" } },
  ];

  it("resolves project paths for its rows from the tree it is given", () => {
    const { getByTestId } = render(
      <MessageList
        messages={rows}
        chatId="paths"
        scrollRef={{ current: null }}
        paths={{ tree: [{ path: "chapters/intro.tex", is_dir: false }], projectRoot: "/p" }}
      />,
    );

    expect(getByTestId("message-item")).toHaveAttribute("data-resolved", "file");
  });

  it("keeps a resolver the conversation already provides when it is given no tree", () => {
    const outer = { resolve: () => ({ path: "chapters/intro.tex", kind: "folder" as const }), open: vi.fn() };
    const { getByTestId, rerender } = render(
      <PathResolverProvider resolver={outer}>
        <MessageList messages={rows} chatId="paths-outer" scrollRef={{ current: null }} />
      </PathResolverProvider>,
    );
    expect(getByTestId("message-item")).toHaveAttribute("data-resolved", "folder");

    rerender(<MessageList messages={rows} chatId="paths-outer" scrollRef={{ current: null }} />);
    expect(getByTestId("message-item")).toHaveAttribute("data-resolved", "");
  });
});

describe("MessageList disclosures and reflow", () => {
  let observer: { callback: ResizeObserverCallback; elements: Set<Element> } | null = null;

  beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    vi.stubGlobal("ResizeObserver", class {
      elements = new Set<Element>();
      callback: ResizeObserverCallback;
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
        observer = this;
      }
      observe = (element: Element) => { this.elements.add(element); };
      unobserve = (element: Element) => { this.elements.delete(element); };
      disconnect = () => { this.elements.clear(); };
    });
  });

  afterEach(() => {
    cleanup();
    observer = null;
    vi.unstubAllGlobals();
  });

  function resize(row: Element, blockSize: number) {
    const current = observer;
    if (!current) throw new Error("missing resize observer");
    act(() => {
      current.callback(
        [{ target: row, contentRect: { height: 0 }, borderBoxSize: [{ blockSize }] }] as unknown as ResizeObserverEntry[],
        current as unknown as ResizeObserver,
      );
    });
  }

  it("keeps a disclosure header in place while the list is pinned to the bottom", () => {
    const view = render(<Harness messages={conversation(6)} chatId="chat-hold" nearBottom />);
    const scroll = view.getByTestId("scroll");
    const values = { top: 100, height: 500, scrollHeight: 8_000 };
    geometry(scroll, values);
    const row = scroll.querySelector('[data-mm-index="5"]') as HTMLElement;
    const header = row.querySelector("button") as HTMLElement;
    let headerTop = 300;
    header.getBoundingClientRect = () => ({ top: headerTop }) as DOMRect;

    act(() => holdChatAnchor(header));
    headerTop = 340;
    resize(row, 900);

    expect(values.top).toBe(140);

    resize(row, 1_200);
    expect(values.top).toBe(8_000);
  });

  it("ignores a hold for an element outside the conversation", () => {
    const view = render(<Harness messages={conversation(6)} chatId="chat-elsewhere" nearBottom />);
    const scroll = view.getByTestId("scroll");
    const values = { top: 100, height: 500, scrollHeight: 8_000 };
    geometry(scroll, values);
    const outside = document.createElement("button");
    document.body.append(outside);

    act(() => holdChatAnchor(outside));
    resize(scroll.querySelector('[data-mm-index="5"]') as HTMLElement, 900);

    expect(values.top).toBe(8_000);
    outside.remove();
  });

  it("keeps the line the reader is on in place when the column narrows", () => {
    const messages = conversation(12);
    const view = render(<Harness messages={messages} chatId="chat-reflow" nearBottom={false} />);
    const scroll = view.getByTestId("scroll");
    const offsets = messageOffsets(messages, new Map());
    const height = estimateMessageHeight(messages[5].msg);
    const values = { top: offsets[5] + height / 2, height: 500, scrollHeight: 9_000 };
    geometry(scroll, values);
    let width = 400;
    Object.defineProperty(scroll, "clientWidth", { configurable: true, get: () => width });
    const row = scroll.querySelector('[data-mm-index="5"]') as HTMLElement;
    resize(row, height);
    const before = values.top;

    width = 300;
    resize(row, height * 2);

    expect(values.top).toBe(before + height / 2);
  });
});

let lastFollow: ReturnType<typeof useConversationFollow> | null = null;

function FollowHarness({
  messages,
  chatId,
  working = false,
}: {
  messages: RenderedMessage[];
  chatId: string;
  working?: boolean;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const follow = useConversationFollow(scrollRef, { working, resetKey: chatId });
  lastFollow = follow;
  let mode = "anchored";
  if (follow.following) mode = "following";
  else if (follow.released) mode = "released";
  return (
    <div ref={scrollRef} data-testid="scroll" data-follow={mode} data-at-end={follow.atEnd ? "true" : "false"}>
      <MessageList messages={messages} chatId={chatId} scrollRef={scrollRef} follow={follow} />
    </div>
  );
}

describe("MessageList with conversation follow", () => {
  beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    vi.stubGlobal("ResizeObserver", undefined);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("opens a thread at its end", () => {
    const view = render(<FollowHarness messages={conversation(8)} chatId="follow-a" />);
    const scroll = view.getByTestId("scroll");
    const values = { top: 0, height: 500, scrollHeight: 4_000 };
    geometry(scroll, values);

    view.rerender(<FollowHarness messages={conversation(9)} chatId="follow-b" />);

    expect(values.top).toBe(4_000);
    expect(scroll).toHaveAttribute("data-follow", "following");
  });

  it("returns to the row and offset the reader left a thread at", () => {
    const messages = conversation(40);
    const offsets = messageOffsets(messages, new Map());
    const view = render(<FollowHarness messages={messages} chatId="restore-a" />);
    const scroll = view.getByTestId("scroll");
    const values = { top: offsets[39], height: 500, scrollHeight: offsets[40] + 500 };
    geometry(scroll, values);

    fireEvent.wheel(scroll, { deltaY: -120 });
    values.top = offsets[20] + 30;
    fireEvent.scroll(scroll);
    expect(scroll).toHaveAttribute("data-follow", "released");

    view.rerender(<FollowHarness messages={conversation(5)} chatId="restore-b" />);
    expect(scroll).toHaveAttribute("data-follow", "following");
    view.rerender(<FollowHarness messages={messages} chatId="restore-a" />);

    expect(values.top).toBe(offsets[20] + 30);
    expect(view.container.querySelector('[data-mm-index="20"]')).not.toBeNull();
    expect(scroll).toHaveAttribute("data-follow", "released");
    expect(scroll).toHaveAttribute("data-at-end", "false");
  });

  it("keeps the reader's place and the measured rows while the panel is closed", () => {
    const observers: { callback: ResizeObserverCallback; elements: Set<Element> }[] = [];
    vi.stubGlobal("ResizeObserver", class {
      elements = new Set<Element>();
      constructor(readonly callback: ResizeObserverCallback) {
        observers.push(this);
      }
      observe = (element: Element) => { this.elements.add(element); };
      unobserve = (element: Element) => { this.elements.delete(element); };
      disconnect = () => { this.elements.clear(); };
    });
    const resizeAll = (height: (row: HTMLElement) => number) =>
      act(() => {
        for (const observer of observers) {
          const entries = [...observer.elements].map((target) => {
            const blockSize = height(target as HTMLElement);
            return { target, contentRect: { height: blockSize }, borderBoxSize: [{ blockSize }] };
          });
          if (entries.length > 0) observer.callback(entries as unknown as ResizeObserverEntry[], observer as unknown as ResizeObserver);
        }
      });
    const rowHeight = (row: HTMLElement) => estimateMessageHeight(messages[Number(row.dataset.mmIndex ?? 0)].msg);

    const messages = conversation(40);
    const offsets = messageOffsets(messages, new Map());
    const place = { top: offsets[20] + 30, height: 500, scrollHeight: offsets[40] };
    const view = render(<FollowHarness messages={messages} chatId="closed-panel" />);
    const scroll = view.getByTestId("scroll");
    const values = { top: offsets[39], height: 500, scrollHeight: offsets[40] };
    geometry(scroll, values);
    fireEvent.wheel(scroll, { deltaY: -120 });
    values.top = place.top;
    fireEvent.scroll(scroll);
    const mounted = [...scroll.querySelectorAll("[data-mm-index]")].map((row) => row.getAttribute("data-mm-index"));

    view.container.remove();
    Object.assign(values, { top: 0, height: 0, scrollHeight: 0 });
    resizeAll(() => 0);
    fireEvent.scroll(scroll);
    view.rerender(<FollowHarness messages={conversation(40)} chatId="closed-panel" />);
    expect(restoredPosition("closed-panel")).toEqual({ key: "m-20", offset: 30 });

    document.body.append(view.container);
    Object.assign(values, place);
    resizeAll(rowHeight);
    fireEvent.scroll(scroll);

    expect(values.top).toBe(place.top);
    expect([...scroll.querySelectorAll("[data-mm-index]")].map((row) => row.getAttribute("data-mm-index"))).toEqual(mounted);
    expect(scroll.querySelector("[data-message-spacer=top]")).toHaveStyle({ height: `${offsets[Number(mounted[0])]}px` });
    expect(scroll).toHaveAttribute("data-follow", "released");
    expect(scroll).toHaveAttribute("data-at-end", "false");
    expect(restoredPosition("closed-panel")).toEqual({ key: "m-20", offset: 30 });
  });

  it("mounts a new turn at once when the reader sends from far up the thread", () => {
    const messages = conversation(40);
    const offsets = messageOffsets(messages, new Map());
    const view = render(<FollowHarness messages={messages} chatId="send-a" />);
    const scroll = view.getByTestId("scroll");
    const values = { top: offsets[39], height: 500, scrollHeight: offsets[40] + 500 };
    geometry(scroll, values);
    fireEvent.wheel(scroll, { deltaY: -120 });
    values.top = offsets[2];
    fireEvent.scroll(scroll);
    expect(view.container.querySelector('[data-mm-index="39"]')).toBeNull();

    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    const longer = conversation(42);
    const longerOffsets = messageOffsets(longer, new Map());
    act(() => lastFollow?.followNewTurn());
    view.rerender(<FollowHarness messages={longer} chatId="send-a" />);

    const prompt = view.container.querySelector<HTMLElement>('[data-mm-index="40"]');
    expect(prompt).not.toBeNull();
    Object.defineProperty(prompt, "offsetTop", { configurable: true, value: longerOffsets[40] });
    values.scrollHeight = longerOffsets[42];
    act(() => {
      for (let round = 0; round < 20 && frames.length; round++) {
        for (const frame of frames.splice(0)) frame(0);
      }
    });

    expect(scroll).toHaveAttribute("data-follow", "anchored");
    expect(values.top).toBe(longerOffsets[40] - 20);
  });

  it("releases follow when the reader jumps to a turn", () => {
    const view = render(<FollowHarness messages={conversation(30)} chatId="jump-a" />);
    const scroll = view.getByTestId("scroll");
    geometry(scroll, { top: 3_000, height: 500, scrollHeight: 3_500 });

    act(() => {
      scroll.dispatchEvent(new CustomEvent(CHAT_SCROLL_TO_INDEX_EVENT, { detail: { index: 2 } }));
    });

    expect(scroll).toHaveAttribute("data-follow", "released");
  });

  it("lets a turn fold give way to follow while a run works, and holds it otherwise", () => {
    const view = render(<FollowHarness messages={conversation(6)} chatId="fold-a" working />);
    const scroll = view.getByTestId("scroll");
    geometry(scroll, { top: 3_000, height: 500, scrollHeight: 3_500 });
    const toggle = document.createElement("button");
    toggle.dataset.testid = "worked-steps-toggle";
    scroll.querySelector('[data-mm-index="5"]')?.append(toggle);

    act(() => holdChatAnchor(toggle));
    expect(scroll).toHaveAttribute("data-follow", "following");

    view.rerender(<FollowHarness messages={conversation(6)} chatId="fold-a" />);
    act(() => holdChatAnchor(toggle));
    expect(scroll).toHaveAttribute("data-follow", "released");
  });
});

