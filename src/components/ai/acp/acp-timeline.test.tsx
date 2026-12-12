import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useRef, type ReactNode } from "react";

const { restore } = await vi.hoisted(async () => {
  vi.resetModules();
  const { initTestI18n, installUiDom } = await import("./tests/ui-fixtures");
  await initTestI18n();
  return installUiDom();
});

vi.mock("@/components/ai/conversation-lazy", () => ({
  LazyMessageList: ({ messages, renderExtras }: {
    messages: { key: string; msg: { content: string } }[];
    renderExtras: (entry: unknown) => ReactNode;
  }) => (
    <ol>
      {messages.map((entry) => (
        <li key={entry.key} data-testid="timeline-row">
          <p>{entry.msg.content}</p>
          {renderExtras(entry)}
        </li>
      ))}
    </ol>
  ),
  LazyChatMinimap: ({ messages }: { messages: unknown[] }) => <div data-testid="timeline-minimap" data-rows={messages.length} />,
}));
vi.mock("@/components/ai/turns/LazyTurnChangesCard", () => ({
  LazyTurnChangesCard: ({ changes, showUnavailable, onCommit, commitDefaultMessage, conversation }: {
    changes: { files: { path: string }[] };
    showUnavailable: boolean;
    onCommit?: (paths: string[], message: string) => Promise<void>;
    commitDefaultMessage: string;
    conversation: { sessionId: string } | null;
  }) => (
    <section
      data-testid="turn-changes"
      data-unavailable-note={String(showUnavailable)}
      data-conversation={conversation?.sessionId ?? "none"}
    >
      {changes.files.map((file) => file.path).join(", ")}
      {onCommit && (
        <button type="button" onClick={() => void onCommit(changes.files.map((file) => file.path), commitDefaultMessage)}>
          {"Commit"}
        </button>
      )}
    </section>
  ),
}));

import type { AcpEvent } from "@/lib/acp";
import { useConversationFollow } from "@/components/ai/use-conversation-follow";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import { AcpMinimap, AcpTimeline, type AcpTimelineProps } from "./acp-timeline";
import { useAcpConversation } from "./conversation";
import { event, session } from "./tests/ui-fixtures";

type TimelineInput = Partial<Omit<AcpTimelineProps, "conversation" | "scrollRef" | "follow">> & { attached?: boolean };

function Timeline({ attached = true, sessionId = "saved", ...props }: TimelineInput) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const conversation = useAcpConversation(sessionId, false);
  const follow = useConversationFollow(scrollRef, { working: false, resetKey: sessionId });
  return (
    <div ref={attached ? scrollRef : undefined} data-testid="timeline-scroll">
      <AcpTimeline
        conversation={conversation}
        sessionId={sessionId}
        projectId="paper"
        actions={{}}
        scrollRef={scrollRef}
        follow={follow}
        assistantName="Codex"
        paths={{ tree: [], projectRoot: "/paper" }}
        hasEarlier={false}
        loadingEarlier={false}
        onLoadEarlier={vi.fn()}
        commitDefaultMessage="Changes by Codex"
        {...props}
      />
      <AcpMinimap conversation={conversation} scrollRef={scrollRef} />
    </div>
  );
}

function inTurn(turnId: string | null, value: AcpEvent): AcpEvent {
  return { ...value, turnId };
}

function changes(turnId: string, path: string, unavailable: string | null = null) {
  return {
    turnId, snapshotId: unavailable ? null : `snap-${turnId}`, moreFiles: 0, skipped: [], overlapped: false, unavailable,
    files: unavailable ? [] : [{ index: 0, path, change: "modified", beforeSize: 1, afterSize: 2, added: 1, removed: 0, alsoEditedHere: false, build: false }],
  };
}

const twoTurns: AcpEvent[] = [
  inTurn("turn-1", event(1, "user_message", { text: "Tighten the intro" })),
  inTurn("turn-1", event(2, "agent_message_chunk", { content: { type: "text", text: "Tightened it." } })),
  inTurn("turn-1", event(3, "turn_changes", changes("turn-1", "intro.tex"))),
  inTurn("turn-1", event(4, "turn_complete", { stopReason: "end_turn" })),
  inTurn("turn-2", event(5, "user_message", { text: "Now the abstract" })),
  inTurn("turn-2", event(6, "agent_message_chunk", { content: { type: "text", text: "Shortened it." } })),
  inTurn("turn-2", event(7, "turn_changes", changes("turn-2", "abstract.tex"))),
  inTurn("turn-2", event(8, "turn_complete", { stopReason: "end_turn" })),
];

function show(events: readonly AcpEvent[]) {
  act(() => useAcpSessionsStore.setState({
    sessions: { saved: session("saved", { lastSequence: events.length }) },
    events: { saved: [...events] },
  }));
}

beforeEach(() => {
  useAcpSessionsStore.setState({ sessions: {}, events: {} });
});
afterEach(async () => {
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 0));
});
afterAll(restore);

describe("the CLI timeline", () => {
  it("puts each turn's changes under it and commits them for that turn", async () => {
    show(twoTurns);
    const onCommit = vi.fn(async () => {});
    render(<Timeline onCommit={onCommit} />);

    const cards = await screen.findAllByTestId("turn-changes");
    expect(cards.map((card) => card.textContent)).toEqual(["intro.texCommit", "abstract.texCommit"]);
    expect(cards.map((card) => card.dataset.conversation)).toEqual(["saved", "saved"]);
    fireEvent.click(within(cards[1]).getByRole("button", { name: "Commit" }));
    expect(onCommit).toHaveBeenCalledExactlyOnceWith("turn-2", ["abstract.tex"], "Changes by Codex");
  });

  it("offers no commit without a way to commit or for changes outside any turn", async () => {
    show([
      inTurn(null, event(1, "user_message", { text: "Tidy the bibliography" })),
      inTurn(null, event(2, "agent_message_chunk", { content: { type: "text", text: "Tidied it." } })),
      inTurn(null, event(3, "turn_changes", changes("", "refs.bib"))),
    ]);
    const ui = render(<Timeline onCommit={vi.fn(async () => {})} />);
    expect(await screen.findByTestId("turn-changes")).toHaveTextContent(/^refs\.bib$/);

    show(twoTurns);
    ui.rerender(<Timeline />);
    await waitFor(() => expect(screen.getAllByTestId("turn-changes")).toHaveLength(2));
    expect(screen.queryByRole("button", { name: "Commit" })).toBeNull();
  });

  it("says once, on the first such turn, that its changes cannot be reverted", async () => {
    show([
      inTurn("turn-1", event(1, "user_message", { text: "One" })),
      inTurn("turn-1", event(2, "agent_message_chunk", { content: { type: "text", text: "First." } })),
      inTurn("turn-1", event(3, "turn_changes", changes("turn-1", "", "too_many_files"))),
      inTurn("turn-1", event(4, "turn_complete", { stopReason: "end_turn" })),
      inTurn("turn-2", event(5, "user_message", { text: "Two" })),
      inTurn("turn-2", event(6, "agent_message_chunk", { content: { type: "text", text: "Second." } })),
      inTurn("turn-2", event(7, "turn_changes", changes("turn-2", "", "too_many_files"))),
    ]);
    render(<Timeline />);
    const cards = await screen.findAllByTestId("turn-changes");
    expect(cards.map((card) => card.dataset.unavailableNote)).toEqual(["true", "false"]);
  });

  it("adds the host's extras once per turn, under the turn's last reply", async () => {
    show([
      ...twoTurns.slice(0, 2),
      inTurn("turn-1", event(3, "tool_call", { toolCallId: "build", title: "Run latexmk", status: "pending" })),
      inTurn("turn-1", event(4, "agent_message_chunk", { content: { type: "text", text: "Built it." } })),
      inTurn("turn-1", event(5, "turn_complete", { stopReason: "end_turn" })),
      inTurn(null, event(6, "agent_message_chunk", { content: { type: "text", text: "Outside any turn." } })),
    ]);
    const turnExtras = vi.fn((turnId: string) => <aside data-testid="turn-extra">{turnId}</aside>);
    render(<Timeline turnExtras={turnExtras} />);

    const extras = await screen.findAllByTestId("turn-extra");
    expect(extras.map((extra) => extra.textContent)).toEqual(["turn-1"]);
    const rows = screen.getAllByTestId("timeline-row");
    expect(rows.at(-1)).not.toContainElement(extras[0]);
    expect(rows.find((row) => row.contains(extras[0]))).toHaveTextContent("Built it.");
  });

  it("loads earlier activity and keeps the reader's place in the conversation", async () => {
    show(twoTurns.slice(4));
    let height = 1000;
    const onLoadEarlier = vi.fn(() => {
      height = 1600;
      show(twoTurns);
    });
    render(<Timeline hasEarlier onLoadEarlier={onLoadEarlier} />);
    const scroll = screen.getByTestId("timeline-scroll");
    let top = 700;
    Object.defineProperties(scroll, {
      scrollHeight: { configurable: true, get: () => height },
      scrollTop: { configurable: true, get: () => top, set: (value: number) => { top = value; } },
    });

    fireEvent.click(screen.getByRole("button", { name: "Load earlier activity" }));

    expect(onLoadEarlier).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.getAllByTestId("timeline-row")).toHaveLength(4));
    expect(top).toBe(1300);
  });

  it("waits for the earlier activity before moving, and loads it even with no scroll area", async () => {
    show(twoTurns.slice(4));
    const onLoadEarlier = vi.fn();
    const ui = render(<Timeline hasEarlier onLoadEarlier={onLoadEarlier} />);
    const scroll = screen.getByTestId("timeline-scroll");
    let top = 200;
    Object.defineProperties(scroll, {
      scrollHeight: { configurable: true, get: () => 900 },
      scrollTop: { configurable: true, get: () => top, set: (value: number) => { top = value; } },
    });

    fireEvent.click(screen.getByRole("button", { name: "Load earlier activity" }));
    show([...twoTurns.slice(4), inTurn("turn-2", event(9, "agent_message_chunk", { content: { type: "text", text: " Done." } }))]);
    expect(top).toBe(200);

    ui.rerender(<Timeline attached={false} hasEarlier onLoadEarlier={onLoadEarlier} />);
    fireEvent.click(screen.getByRole("button", { name: "Load earlier activity" }));
    expect(onLoadEarlier).toHaveBeenCalledTimes(2);

    ui.rerender(<Timeline attached={false} hasEarlier loadingEarlier onLoadEarlier={onLoadEarlier} />);
    expect(screen.getByRole("button", { name: "Load earlier activity" })).toBeDisabled();
  });

  it("draws the minimap from the second prompt on", async () => {
    show(twoTurns.slice(0, 4));
    render(<Timeline />);
    await screen.findAllByTestId("timeline-row");
    expect(screen.queryByTestId("timeline-minimap")).toBeNull();

    show(twoTurns);
    expect(await screen.findByTestId("timeline-minimap")).toHaveAttribute("data-rows", "4");
  });
});
