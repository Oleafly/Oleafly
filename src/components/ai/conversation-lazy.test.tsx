// @vitest-environment jsdom

import { Suspense, useRef } from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import type { ChatMessage } from "@/store/chats";
import type { RenderedMessage } from "./message-list-types";

vi.mock("@/components/ai/chat-parts", () => ({
  MessageItem: ({ msg }: { msg: ChatMessage }) => <p data-testid="message-item">{msg.content}</p>,
}));

vi.mock("@/lib/agent-backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agent-backend")>()),
  agentThreadRead: vi.fn(async () => []),
}));

import {
  LazyChatMinimap,
  LazyMessageList,
  LazyRunStatusLine,
  LazyScrollToEndPill,
  LazySessionTranscriptDialog,
  LazySubagentActivity,
  preloadConversation,
} from "./conversation-lazy";

const MESSAGES: ChatMessage[] = [
  { id: "u1", role: "user", content: "Fix the abstract" },
  { id: "a1", role: "assistant", content: "Done." },
  { id: "u2", role: "user", content: "Now the introduction" },
  { id: "a2", role: "assistant", content: "Done too." },
];

const ROWS: RenderedMessage[] = MESSAGES.map((msg, index) => ({
  key: msg.id ?? `${index}`,
  index,
  live: false,
  isLatestAssistant: index === MESSAGES.length - 1,
  msg,
}));

function wide(element: HTMLDivElement | null) {
  if (!element) return;
  Object.defineProperties(element, {
    clientWidth: { configurable: true, value: 800 },
    clientHeight: { configurable: true, value: 600 },
  });
}

function Conversation() {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const nearBottomRef = useRef(true);
  return (
    <div
      ref={(element) => {
        wide(element);
        scrollRef.current = element;
      }}
      data-testid="scroller"
    >
      <Suspense fallback={null}>
        <LazyMessageList
          messages={ROWS}
          chatId="chat-1"
          scrollRef={scrollRef}
          nearBottomRef={nearBottomRef}
        />
        <LazyChatMinimap scrollRef={scrollRef} messages={MESSAGES} />
      </Suspense>
    </div>
  );
}

describe("conversation lazy boundary", () => {
  it("shows nothing while the rows load, then the rows and the minimap", async () => {
    expect(LazyMessageList.loaded()).toBe(false);

    const view = render(<Conversation />);

    expect(view.getByTestId("scroller")).toBeEmptyDOMElement();
    expect(await view.findByTestId("message-window")).toBeInTheDocument();
    expect(view.getAllByTestId("message-item").map((row) => row.textContent)).toEqual([
      "Fix the abstract",
      "Done.",
      "Now the introduction",
      "Done too.",
    ]);
    expect(await view.findByRole("toolbar", { name: enAi.minimap.ariaLabel })).toBeInTheDocument();
  });

  it("renders a wrapped part in its first commit once preloaded", async () => {
    expect(LazySessionTranscriptDialog.loaded()).toBe(false);

    await preloadConversation();

    expect(
      [LazyMessageList, LazySubagentActivity, LazySessionTranscriptDialog, LazyChatMinimap].map((part) =>
        part.loaded(),
      ),
    ).toEqual([true, true, true, true]);
    render(<LazySessionTranscriptDialog threadId="thread-1" onClose={() => {}} />);
    expect(screen.getByTestId("session-transcript-dialog")).toBeInTheDocument();
    expect(await screen.findByText(enAi.transcript.empty)).toBeInTheDocument();
  });

  it("loads the scroll pill and the run status line on their own, off the startup path", async () => {
    expect([LazyScrollToEndPill.loaded(), LazyRunStatusLine.loaded()]).toEqual([false, false]);

    await Promise.all([LazyScrollToEndPill.preload(), LazyRunStatusLine.preload()]);
    render(
      <LazyRunStatusLine
        todos={[{ id: "t", content: "Compile", status: "in_progress" }]}
        turn={null}
      />,
    );

    expect(screen.getByTestId("agent-status-pill")).toBeInTheDocument();
    expect(LazyScrollToEndPill.loaded()).toBe(true);
  });
});
