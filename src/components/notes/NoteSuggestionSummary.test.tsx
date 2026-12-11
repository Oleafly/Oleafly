// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import enNotes from "@/i18n/locales/en/notes.json" with { type: "json" };
import type { AcpEvent } from "@/lib/acp";
import { registerNoteEditor as registerOpenEditor } from "@/lib/open-note-editors";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import type { ChatMessage } from "@/store/chats";
import { NoteDockContext } from "./NoteDock";
import { registerNoteEditor, resetPendingSuggestionsForTest } from "./note-pending-suggestions";
import {
  AgentTurnSuggestions,
  agentTurnKey,
  ChatTurnSuggestions,
  forgetSuggestionsForTest,
  NoteSuggestionSummary,
  rememberSuggestions,
  suggestionOutcome,
  turnSuggestions,
  watchSuggestionOutcomes,
  type SuggestionOutcome,
} from "./NoteSuggestionSummary";
import "./tests/setup";

const review = vi.hoisted(() => ({
  pending: true,
  index: 1,
  moveReview: vi.fn(),
}));

vi.mock("./note-suggestions", () => ({
  hasPending: () => review.pending,
  reviewSummary: () => ({ count: 3, index: review.index, activeId: "change-2" }),
  moveReview: review.moveReview,
  isReviewNavigation: (transaction: { navigate?: boolean }) => transaction.navigate === true,
}));

type Listener = (event?: { transaction?: { navigate?: boolean } }) => void;

const EDITS = [
  { find: "The ratio is 0.75.", replace: "The ratio is 0.60." },
  { find: "per pixel", replace: "per patch" },
];
const BEFORE = "---\ntitle: Masks\n---\n\nThe ratio is 0.75. Masks are sampled per pixel.";
const ACCEPTED = BEFORE.replace("0.75", "0.60").replace("per pixel", "per patch");
const TOTALS = { placed: 2, added: 2, removed: 2, unplaced: 0 };
const DOCK = { noteId: "note-1", viewOnly: false, strip: [], notices: [], collapse: vi.fn(), onStatus: vi.fn() };

let source = BEFORE;
let propose = vi.fn((_edits: readonly unknown[]) => 0);
let listeners: Listener[] = [];
let stops: (() => void)[] = [];

function openNote(root: HTMLElement | null = null) {
  const editor = {
    isDestroyed: false,
    on: (_event: string, listener: Listener) => {
      listeners.push(listener);
    },
    off: (_event: string, listener: Listener) => {
      listeners = listeners.filter((entry) => entry !== listener);
    },
  };
  stops.push(registerOpenEditor("note-1", { editor, root } as never));
  stops.push(registerNoteEditor("note-1", { readSource: () => source, propose, pending: () => 0 }));
  return editor;
}

function watch(editor: ReturnType<typeof openNote>) {
  stops.push(watchSuggestionOutcomes("note-1", editor as never));
}

function fire(event?: { transaction?: { navigate?: boolean } }) {
  act(() => {
    for (const listener of [...listeners]) listener(event);
  });
}

async function settle(next: string) {
  await act(async () => {});
  source = next;
  review.pending = false;
  fire();
}

function remember(key: string, edits = EDITS) {
  act(() => rememberSuggestions(key, { noteId: "note-1", edits, unplaced: 0 }));
}

function summary(outcome: SuggestionOutcome | null = null, unplaced = 0) {
  return render(<NoteSuggestionSummary noteId="note-1" totals={{ ...TOTALS, unplaced }} outcome={outcome} />);
}

function turnRow(batch: string) {
  return render(
    <NoteDockContext.Provider value={DOCK}>
      <div data-testid={batch}>
        <ChatTurnSuggestions turn={{ totals: TOTALS, batches: [batch] }} />
      </div>
    </NoteDockContext.Provider>,
  );
}

function outcomeOf(scope: ParentNode = document) {
  return scope.querySelector("[data-suggestion-outcome]");
}

function reviewButton() {
  return screen.queryByRole("button", { name: enNotes.assistant.reviewSuggestions });
}

beforeEach(() => {
  review.pending = true;
  review.index = 1;
  review.moveReview.mockClear();
  source = BEFORE;
  propose = vi.fn(() => 0);
  listeners = [];
  useAcpSessionsStore.setState({ activeByProject: {}, events: {}, sessions: {} });
});

afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
  forgetSuggestionsForTest();
  resetPendingSuggestionsForTest();
});

describe("the suggestion summary row", () => {
  it("counts the suggested changes and shows the lines they add and remove", () => {
    openNote();
    summary();
    expect(screen.getByText(enNotes.assistant.suggested_other.replace("{{count}}", "2"))).toBeInTheDocument();
    expect(document.querySelector('[data-diff-stat="added"]')).toHaveTextContent("+2");
    expect(document.querySelector('[data-diff-stat="removed"]')).toHaveTextContent("-2");
    expect(reviewButton()).toBeInTheDocument();
    expect(outcomeOf()).toBeNull();
  });

  it("scrolls the note to the first pending suggestion and focuses that change's Accept, never a bulk action", async () => {
    const root = document.createElement("div");
    root.innerHTML =
      '<div data-note-review><button type="button">Reject all</button><button type="button">Accept all</button><button type="button" aria-keyshortcuts="Control+Enter Meta+Enter">Accept</button></div>';
    document.body.append(root);
    const editor = openNote(root);
    summary();
    fireEvent.click(reviewButton() as HTMLElement);
    expect(review.moveReview).toHaveBeenCalledWith(editor, -1);
    await waitFor(() => expect(root.querySelector('[aria-keyshortcuts~="Control+Enter"]')).toHaveFocus());
    root.remove();
  });

  it("starts the review at the first suggestion when none is active", () => {
    const editor = openNote();
    review.index = -1;
    summary();
    fireEvent.click(reviewButton() as HTMLElement);
    expect(review.moveReview).toHaveBeenCalledWith(editor, 1);
  });

  it("shows a settled outcome in place of Review, even while other suggestions wait", () => {
    openNote();
    summary({ accepted: 2, total: 2 });
    expect(outcomeOf()).toHaveAttribute("data-suggestion-outcome", "accepted");
    expect(outcomeOf()).toHaveTextContent(enNotes.assistant.suggestionsAccepted);
    expect(reviewButton()).toBeNull();
  });

  it("names a turned-down review and counts a mixed one", () => {
    openNote();
    const { rerender } = summary({ accepted: 0, total: 2 });
    expect(outcomeOf()).toHaveAttribute("data-suggestion-outcome", "rejected");
    expect(outcomeOf()).toHaveTextContent(enNotes.assistant.suggestionsRejected);
    rerender(<NoteSuggestionSummary noteId="note-1" totals={TOTALS} outcome={{ accepted: 1, total: 2 }} />);
    expect(outcomeOf()).toHaveAttribute("data-suggestion-outcome", "partial");
    expect(outcomeOf()).toHaveTextContent("1 of 2 accepted");
  });

  it("offers nothing once nothing waits and it cannot tell what happened", async () => {
    openNote();
    summary();
    await settle(BEFORE);
    expect(outcomeOf()).toBeNull();
    expect(reviewButton()).toBeNull();
  });

  it("says how many suggestions could not be placed, and leaves Accept and Reject to the review bar", () => {
    openNote();
    const { rerender } = summary(null, 2);
    expect(screen.getByText(enNotes.assistant.suggestionsUnplaced_other.replace("{{count}}", "2"))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /accept|reject/iu })).toBeNull();
    rerender(<NoteSuggestionSummary noteId="note-1" totals={{ placed: 0, added: 0, removed: 0, unplaced: 1 }} outcome={null} />);
    expect(screen.getByText(enNotes.assistant.suggestionsUnplaced_one.replace("{{count}}", "1"))).toBeInTheDocument();
    expect(screen.queryByText(/Suggested/u)).toBeNull();
  });
});

describe("what happened to a turn's suggestions", () => {
  it("tags a turn once the note's review settles, and keeps the tag through later edits", async () => {
    const editor = openNote();
    remember("b1");
    watch(editor);
    turnRow("b1");
    expect(screen.getByTestId("b1").querySelectorAll("[data-suggestion-summary]")).toHaveLength(1);
    expect(reviewButton()).toBeInTheDocument();
    await settle(ACCEPTED);
    expect(outcomeOf()).toHaveAttribute("data-suggestion-outcome", "accepted");
    source = BEFORE;
    fire();
    expect(outcomeOf()).toHaveAttribute("data-suggestion-outcome", "accepted");
  });

  it("keeps an earlier turn's tag while a later turn's suggestions wait", async () => {
    const editor = openNote();
    remember("b1");
    watch(editor);
    await settle(BEFORE.replace("per pixel", "per patch"));
    review.pending = true;
    remember("b2", [{ find: "Masks", replace: "Patches" }]);
    fire();
    turnRow("b1");
    turnRow("b2");
    expect(outcomeOf(screen.getByTestId("b1"))).toHaveAttribute("data-suggestion-outcome", "partial");
    expect(screen.getByTestId("b2")).toHaveTextContent(enNotes.assistant.reviewSuggestions);
    await settle(BEFORE.replace("per pixel", "per patch"));
    expect(outcomeOf(screen.getByTestId("b1"))).toHaveAttribute("data-suggestion-outcome", "partial");
    expect(outcomeOf(screen.getByTestId("b2"))).toHaveAttribute("data-suggestion-outcome", "rejected");
  });

  it("takes the tag back when Undo brings the turned-down suggestions back", async () => {
    const editor = openNote();
    remember("b1");
    watch(editor);
    turnRow("b1");
    await settle(BEFORE);
    expect(outcomeOf()).toHaveAttribute("data-suggestion-outcome", "rejected");
    review.pending = true;
    fire({ transaction: { navigate: true } });
    expect(outcomeOf()).toBeNull();
    expect(reviewButton()).toBeInTheDocument();
    await settle(ACCEPTED);
    expect(outcomeOf()).toHaveAttribute("data-suggestion-outcome", "accepted");
  });

  it("tags a batch remembered right after its suggestions showed", async () => {
    const editor = openNote();
    watch(editor);
    remember(agentTurnKey("s1", "t1"));
    await settle(ACCEPTED);
    useAcpSessionsStore.setState({ activeByProject: { "paper#note-note-1": "s1" } });
    render(<AgentTurnSuggestions noteId="note-1" slot="paper#note-note-1" turnId="t1" />);
    expect(outcomeOf()).toHaveAttribute("data-suggestion-outcome", "accepted");
  });

  it("tags only this note's batches, and only once their suggestions showed", async () => {
    review.pending = false;
    const editor = openNote();
    watch(editor);
    remember("b1");
    act(() => rememberSuggestions("other", { noteId: "note-2", edits: EDITS, unplaced: 0 }));
    source = ACCEPTED;
    fire();
    turnRow("b1");
    expect(outcomeOf()).toBeNull();
    review.pending = true;
    fire();
    turnRow("other");
    await settle(ACCEPTED);
    expect(outcomeOf(screen.getByTestId("b1"))).toHaveAttribute("data-suggestion-outcome", "accepted");
    expect(outcomeOf(screen.getByTestId("other"))).toBeNull();
  });

  it("adds up every proposal of the turn into one row and keeps the last call's misses", () => {
    const call = (output: unknown) => ({ id: crypto.randomUUID(), name: "propose_note_edits", status: "done" as const, output: JSON.stringify(output) });
    const message: ChatMessage = {
      role: "assistant",
      content: "Done.",
      toolCalls: [
        call({ success: true, placed: 1, added: 1, removed: 1, skipped: [{ edit: 2 }], batch: "b1" }),
        { id: "r", name: "read_note", status: "done", output: "{}" },
        call({ success: true, placed: 1, added: 2, removed: 0, skipped: [], batch: "b2" }),
      ],
    };
    expect(turnSuggestions(message)).toEqual({
      totals: { placed: 2, added: 3, removed: 1, unplaced: 0 },
      batches: ["b1", "b2"],
    });
  });

  it("counts the edits of a call that could place nothing", () => {
    const message: ChatMessage = {
      role: "assistant",
      content: "",
      toolCalls: [
        {
          id: "c",
          name: "propose_note_edits",
          status: "error",
          output: "Tool error: None of the edits could be placed in the note.",
          input: JSON.stringify({ edits: 3 }),
        },
      ],
    };
    expect(turnSuggestions(message)).toEqual({ totals: { placed: 0, added: 0, removed: 0, unplaced: 3 }, batches: [] });
    expect(turnSuggestions({ toolCalls: [{ id: "r", name: "read_note", status: "done" }] })).toBeNull();
    expect(turnSuggestions({ toolCalls: [{ id: "p", name: "propose_note_edits", status: "running" }] })).toBeNull();
  });

  it("reads an agent turn's suggestions from what was proposed, or from its reply", () => {
    openNote();
    const reply = "Fixed.\n<<<<<<< FIND\nThe ratio is 0.75.\n=======\nThe ratio is 0.60.\n>>>>>>> REPLACE";
    const events: AcpEvent[] = [
      { sessionId: "s1", projectId: "paper", agentId: "claude", modelId: null, taskId: null, turnId: "t1", sequence: 1, timestamp: 1, kind: "agent_message_chunk", data: { content: { type: "text", text: reply } } },
    ];
    useAcpSessionsStore.setState({ activeByProject: { "paper#note-note-1": "s1" }, events: { s1: events } });
    const { unmount } = render(<AgentTurnSuggestions noteId="note-1" slot="paper#note-note-1" turnId="t1" />);
    expect(screen.getByText(enNotes.assistant.suggested_one.replace("{{count}}", "1"))).toBeInTheDocument();
    unmount();
    act(() => rememberSuggestions(agentTurnKey("s1", "t1"), { noteId: "note-1", edits: EDITS, unplaced: 1 }));
    render(<AgentTurnSuggestions noteId="note-1" slot="paper#note-note-1" turnId="t1" />);
    expect(screen.getByText(enNotes.assistant.suggested_other.replace("{{count}}", "2"))).toBeInTheDocument();
    expect(screen.getByText(enNotes.assistant.suggestionsUnplaced_one.replace("{{count}}", "1"))).toBeInTheDocument();
  });
});

describe("a linked note's reply that finished while the note was closed", () => {
  const SLOT = "paper#note-note-1";
  const block = ({ find, replace }: { find: string; replace: string }) => `<<<<<<< FIND\n${find}\n=======\n${replace}\n>>>>>>> REPLACE`;
  const MISSING = { find: "not in the note", replace: "Lost paragraph." };

  function reload(edits = EDITS, status = "ready") {
    review.pending = false;
    const text = ["Fixed.", ...edits.map(block)].join("\n");
    const events: AcpEvent[] = [
      { sessionId: "s1", projectId: "paper", agentId: "claude", modelId: null, taskId: null, turnId: "t1", sequence: 1, timestamp: 1, kind: "agent_message_chunk", data: { content: { type: "text", text } } },
      { sessionId: "s1", projectId: "paper", agentId: "claude", modelId: null, taskId: null, turnId: "t1", sequence: 2, timestamp: 1, kind: "turn_complete", data: {} },
    ];
    useAcpSessionsStore.setState({
      activeByProject: { [SLOT]: "s1" },
      events: { s1: events },
      sessions: { s1: { id: "s1", projectId: "paper", agentId: "claude", status } as never },
    });
    return render(<AgentTurnSuggestions noteId="note-1" slot={SLOT} turnId="t1" />);
  }

  it("puts the suggested edits back in the note", async () => {
    const editor = openNote();
    propose.mockImplementation(() => {
      review.pending = true;
      return 2;
    });
    reload();
    fireEvent.click(reviewButton() as HTMLElement);
    expect(propose).toHaveBeenCalledExactlyOnceWith(EDITS);
    expect(review.moveReview).toHaveBeenCalledWith(editor, -1);
    await act(async () => {});
    fire();
    fireEvent.click(reviewButton() as HTMLElement);
    expect(propose).toHaveBeenCalledOnce();
  });

  it("leaves out the edits the note already has, and says so when it has them all", () => {
    openNote();
    source = BEFORE.replace("0.75", "0.60");
    const view = reload();
    fireEvent.click(reviewButton() as HTMLElement);
    expect(propose).toHaveBeenCalledExactlyOnceWith([EDITS[1]]);
    view.unmount();
    act(() => forgetSuggestionsForTest());
    source = ACCEPTED;
    reload();
    fireEvent.click(reviewButton() as HTMLElement);
    expect(propose).toHaveBeenCalledOnce();
    expect(outcomeOf()).toHaveAttribute("data-suggestion-outcome", "accepted");
  });

  it("waits for a reply that is still being written", () => {
    openNote();
    const view = reload(EDITS, "running");
    expect(reviewButton()).toBeNull();
    act(() => useAcpSessionsStore.setState((state) => ({ sessions: { s1: { ...state.sessions.s1, status: "ready" } } })));
    expect(reviewButton()).toBeInTheDocument();
    view.unmount();
  });

  it("hands over the text of an edit that has no place in the note", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    openNote();
    reload([EDITS[0], MISSING]);
    fireEvent.click(reviewButton() as HTMLElement);
    expect(propose).toHaveBeenCalledExactlyOnceWith([EDITS[0]]);
    expect(screen.getByText(enNotes.assistant.suggestionsUnplaced_one.replace("{{count}}", "1"))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith("Lost paragraph."));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
  });

  it("offers the text of every edit when the note takes no suggestions", () => {
    reload();
    fireEvent.click(reviewButton() as HTMLElement);
    expect(screen.getByText(enNotes.assistant.suggestionsUnplaced_other.replace("{{count}}", "2"))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
  });
});

describe("telling accepted suggestions from rejected ones", () => {
  it("handles growing, shrinking, deleting and appending text", () => {
    const note = "Alpha beta. Gamma delta epsilon. Zeta.";
    expect(suggestionOutcome([{ find: "Alpha", replace: "Alpha beta" }], note)).toEqual({ accepted: 1, total: 1 });
    expect(suggestionOutcome([{ find: "Alpha", replace: "Alpha prime" }], note)).toEqual({ accepted: 0, total: 1 });
    expect(suggestionOutcome([{ find: "Gamma delta epsilon.", replace: "Gamma." }], note)).toEqual({ accepted: 0, total: 1 });
    expect(suggestionOutcome([{ find: "Gamma delta epsilon.", replace: "Gamma." }], "Alpha. Gamma. Zeta.")).toEqual({
      accepted: 1,
      total: 1,
    });
    expect(suggestionOutcome([{ find: "Zeta.", replace: "" }], note)).toEqual({ accepted: 0, total: 1 });
    expect(suggestionOutcome([{ find: "Zeta.", replace: "" }], "Alpha.")).toEqual({ accepted: 1, total: 1 });
    expect(suggestionOutcome([{ find: "", replace: "Eta\n\ntheta." }], `${note}\n\nEta\ntheta.`)).toEqual({ accepted: 1, total: 1 });
  });
});
