// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ReviewChange, ReviewFile } from "@/features/pdf-review/model";
import type { ReviewSession } from "@/features/pdf-review/store";
import { loadNamespace } from "@/i18n";
import type { PdfAnnotation } from "@/lib/tauri";
import { PdfReviewPanel } from "./PdfReviewPanel";

function change(key: string, overrides: Partial<ReviewChange> = {}): ReviewChange {
  return {
    key,
    number: 1,
    fileKey: "0",
    fileIndex: 0,
    path: "main.tex",
    unitIds: [key],
    whole: null,
    afterLines: [4, 4],
    beforeLines: [4, 4],
    afterBoxes: [{ page: 2, x: 0, y: 0, width: 10, height: 10 }],
    beforeBoxes: [],
    afterWords: [],
    beforeWords: [],
    removedAt: [],
    addedText: "quick",
    removedText: "slow",
    beforeSource: "",
    afterSource: "",
    state: "applied",
    noWordDifference: false,
    page: 2,
    y: 0,
    ...overrides,
  };
}

function session(overrides: Partial<ReviewSession> = {}): ReviewSession {
  return {
    id: 1,
    target: { kind: "turn", projectId: "p", snapshotId: "s", conversation: null },
    phase: "ready",
    failure: null,
    beforeMissing: false,
    buildLog: "",
    files: [],
    changes: [
      change("a", { number: 1 }),
      change("b", { number: 2, addedText: "", removedText: "", noWordDifference: true }),
      change("c", { number: 3, afterBoxes: [], page: 0, addedText: "", removedText: "", afterSource: "\\newcommand{\\x}{y}", beforeSource: "" }),
    ],
    elsewhere: [
      { key: "elsewhere:1:0", page: 5, rects: [], beforePage: 5, beforeRects: [], addedText: "4", removedText: "3" },
    ],
    elsewhereState: "done",
    activeKey: "a",
    view: "preview",
    split: true,
    showOriginal: false,
    decisions: { b: "accept" },
    history: [],
    pending: null,
    mainDocument: "main.tex",
    mappedBuild: "b1",
    afterDocument: null,
    sourceOnly: false,
    extraPaths: [],
    updating: false,
    updateFailed: false,
    ...overrides,
  };
}

function handlers() {
  return {
    onEnd: vi.fn(),
    onPick: vi.fn(),
    onStep: vi.fn(),
    onDecide: vi.fn(),
    onDecideAll: vi.fn(),
    onComment: vi.fn(),
    onToggleOriginal: vi.fn(),
    onShowNote: vi.fn(),
    onShowElsewhere: vi.fn(),
    onSend: vi.fn(),
  };
}

const PANEL = { id: "r", annotations: [], composer: null, fill: false, applying: false, pressing: null } as const;

function renderPanel(props: Partial<Parameters<typeof PdfReviewPanel>[0]> = {}) {
  const calls = handlers();
  const view = render(<PdfReviewPanel {...PANEL} id="review" session={session()} {...calls} {...props} />);
  return { ...calls, view };
}

function file(key: string, path: string, overrides: Partial<ReviewFile> = {}): ReviewFile {
  return {
    key,
    index: Number(key),
    path,
    change: "modified",
    units: [],
    before: null,
    after: null,
    state: "applied",
    added: 4,
    removed: 2,
    ...overrides,
  };
}

function rowOf(key: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-review-change="${key}"]`);
  if (!row) throw new Error(`No row for change ${key}`);
  return row;
}

const rewrite = change("r", {
  number: 2,
  afterLines: [27, 29],
  beforeLines: [27, 29],
  removedText: "path. Instead of letting every token attend to every other token, and to This",
  addedText: "path: plus The",
  beforeRuns: [
    { text: "Each layer adds a summary", changed: false },
    { text: "path. Instead of letting every token attend to every other token,", changed: true },
    { text: "each token attends to its neighbours", changed: false },
    { text: "and to", changed: true },
    { text: "the global tokens.", changed: false },
    { text: "This", changed: true },
    { text: "cost grows linearly.", changed: false },
  ],
  afterRuns: [
    { text: "Each layer adds a summary", changed: false },
    { text: "path:", changed: true },
    { text: "each token attends to its neighbours", changed: false },
    { text: "plus", changed: true },
    { text: "the global tokens.", changed: false },
    { text: "The", changed: true },
    { text: "cost grows linearly.", changed: false },
  ],
});

beforeAll(async () => {
  await loadNamespace("annotations");
});

afterEach(cleanup);

describe("PdfReviewPanel", () => {
  it("lists changes by file with where each sits, then the changes elsewhere, and keeps the key hints in a tooltip", async () => {
    const handlers = renderPanel();
    expect(screen.getByRole("heading", { name: "Changes (3)" })).toBeTruthy();
    const main = screen.getByRole("list", { name: "main.tex" });
    expect(within(main).getByText("slow")).toBeTruthy();
    expect(within(main).getByText("quick")).toBeTruthy();
    expect(within(main).getByText("Same words, different formatting")).toBeTruthy();
    expect(within(main).getByText("Accepted")).toBeTruthy();
    expect(within(rowOf("a")).getByText("p. 2")).toBeTruthy();
    expect(within(rowOf("c")).getByText("Not on the PDF")).toBeTruthy();
    expect(within(rowOf("c")).getByText("\\newcommand{\\x}{y}")).toBeTruthy();
    expect(within(rowOf("a")).getByRole("button", { name: /p\. 2/u })).toHaveAttribute("data-tooltip", "main.tex:4");
    await userEvent.click(within(screen.getByRole("region", { name: "Also changed elsewhere" })).getByRole("button"));
    expect(handlers.onShowElsewhere).toHaveBeenCalledWith(expect.objectContaining({ page: 5 }));
    expect(screen.queryByText(/J and K move between changes/u)).toBeNull();
    await userEvent.hover(screen.getByRole("button", { name: "Review keys" }));
    expect((await screen.findAllByText(/J and K move between changes/u)).length).toBeGreaterThan(0);
  });

  it("docks without a close button, and gives the active row Accept, Revert and Comment as text", async () => {
    const calls = renderPanel();
    const panel = screen.getByRole("complementary", { name: "Changes (3)" });
    expect(panel).toHaveAttribute("data-docked", "true");
    expect(screen.queryByRole("button", { name: "Hide the changes" })).toBeNull();
    const active = within(rowOf("a"));
    expect(active.getByRole("button", { name: "Accept change 1" })).toHaveTextContent("Accept");
    expect(active.getByRole("button", { name: "Revert change 1" })).toHaveTextContent("Revert");
    expect(active.getByRole("button", { name: "Comment on change 1" })).toHaveTextContent("Comment");
    expect(within(rowOf("b")).queryByRole("button", { name: /Accept/u })).toBeNull();
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await user.click(active.getByRole("button", { name: "Accept change 1" }));
    await user.click(active.getByRole("button", { name: "Revert change 1" }));
    await user.click(active.getByRole("button", { name: "Comment on change 1" }));
    expect(calls.onDecide.mock.calls).toEqual([
      ["a", "accept"],
      ["a", "revert"],
    ]);
    expect(calls.onComment).toHaveBeenCalledWith("a");
    await user.click(within(rowOf("b")).getAllByRole("button")[0]);
    expect(calls.onPick).toHaveBeenCalledWith("b");
    await user.click(screen.getByRole("button", { name: "Send feedback" }));
    expect(calls.onSend).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "End review" }));
    expect(calls.onEnd).toHaveBeenCalled();
  });

  it("shows the comment field under the row it belongs to", () => {
    renderPanel({ composer: { key: "c", node: <p>{"comment field"}</p> } });
    expect(screen.getByText("comment field").closest('[data-review-change="c"]')).not.toBeNull();
    expect(screen.getAllByText("comment field")).toHaveLength(1);
  });

  it("groups changes under a header per file that folds them, and opens the folded file of the change you move to", async () => {
    const intro = file("1", "sections/intro.tex", { after: "\\section{Introduction}\nWe study foxes.\n", added: 3, removed: 1 });
    const changes = [
      change("a", { number: 1, fileKey: "1", path: "sections/intro.tex", afterLines: [2, 2] }),
      change("b", { number: 2, fileKey: "0", path: "main.tex" }),
    ];
    const props = { ...handlers(), session: session({ files: [intro, file("0", "main.tex")], changes, activeKey: "a", elsewhere: [], elsewhereState: "idle" as const }) };
    const view = render(<PdfReviewPanel {...PANEL} {...props} />);
    expect(screen.getAllByRole("region").map((region) => region.getAttribute("aria-label"))).toEqual(["sections/intro.tex", "main.tex"]);
    expect(within(rowOf("a")).getByText("Introduction")).toBeTruthy();
    const toolbar = screen.getByTestId("review-toolbar");
    expect(within(toolbar).getByText("+7")).toBeTruthy();
    expect(within(toolbar).getByText("-3")).toBeTruthy();
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await user.click(screen.getByRole("button", { name: "Collapse main.tex" }));
    expect(document.querySelector('[data-review-change="b"]')).toBeNull();
    await user.click(screen.getByRole("button", { name: "Collapse sections/intro.tex" }));
    expect(document.querySelector('[data-review-change="a"]')).toBeNull();
    view.rerender(<PdfReviewPanel {...PANEL} {...props} session={{ ...props.session, activeKey: "b" }} />);
    expect(rowOf("b")).toBeTruthy();
    expect(document.querySelector('[data-review-change="a"]')).toBeNull();
  });

  it("names the turn or round under review and counts what is open, accepted and reverted", () => {
    const { view } = renderPanel({ session: session({ decisions: { a: "accept" }, changes: [change("a"), change("b", { number: 2, state: "undone" }), change("c", { number: 3 })] }) });
    const toolbar = screen.getByTestId("review-toolbar");
    expect(within(toolbar).getByText("This turn")).toBeTruthy();
    const counts = within(screen.getByTestId("review-counts"));
    expect(counts.getByText("1 open")).toBeTruthy();
    expect(counts.getByText("1 accepted")).toHaveClass("bg-emerald-500/10");
    expect(counts.getByText("1 reverted")).toBeTruthy();
    view.unmount();
    renderPanel({ session: session({ target: { kind: "task", projectId: "p", taskId: "t", generation: 3 }, decisions: {} }) });
    expect(within(screen.getByTestId("review-toolbar")).getByText("Round 3")).toBeTruthy();
    expect(within(screen.getByTestId("review-counts")).getByText("3 open")).toBeTruthy();
    expect(screen.queryByText(/accepted/u)).toBeNull();
  });

  it("steps and decides every change from the toolbar, and holds the batch buttons when nothing is left to decide", async () => {
    const calls = renderPanel({ session: session({ decisions: {} }) });
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(calls.onStep.mock.calls).toEqual([[1], [-1]]);
    await user.click(screen.getByRole("button", { name: "Accept all" }));
    await user.click(screen.getByRole("button", { name: "Revert all" }));
    expect(calls.onDecideAll.mock.calls).toEqual([["accept"], ["revert"]]);
    cleanup();
    renderPanel({ session: session({ decisions: { a: "accept", b: "accept", c: "accept" } }) });
    expect(screen.getByRole("button", { name: "Accept all" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Revert all" })).toBeEnabled();
    cleanup();
    renderPanel({ session: session({ pending: "*" }) });
    expect(screen.getByRole("button", { name: "Accept all" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Revert all" })).toBeDisabled();
  });

  it("offers Reapply on a reverted turn change and shows the original passage while Original is on", async () => {
    const calls = renderPanel({ session: session({ changes: [change("a", { state: "undone" })], decisions: {} }) });
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await user.click(screen.getByRole("button", { name: "Reapply change 1" }));
    expect(calls.onDecide).toHaveBeenCalledWith("a", "accept");
    expect(screen.queryByRole("button", { name: "Show the original of change 1" })).toBeNull();
    cleanup();
    const shown = renderPanel({ session: session({ changes: [rewrite], activeKey: "r", decisions: {} }) });
    expect(screen.queryByTestId("review-passage-before")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Show the original of change 2" }));
    expect(shown.onToggleOriginal).toHaveBeenCalled();
    shown.view.rerender(
      <PdfReviewPanel {...PANEL} {...handlers()} session={session({ changes: [rewrite], activeKey: "r", decisions: {}, showOriginal: true })} />,
    );
    const toggle = screen.getByRole("button", { name: "Show the original of change 2" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    const block = document.getElementById(toggle.getAttribute("aria-controls") ?? "") as HTMLElement;
    expect(block).toHaveTextContent(/^Original/u);
    expect(within(block).getByTestId("review-passage-before")).toBeTruthy();
  });

  it("says in the feedback strip what Send feedback will send", () => {
    const review = { id: "c1", number: 1, status: "draft", origin: "review", source: null } as unknown as PdfAnnotation;
    const open = { id: "n1", number: 2, status: "draft", origin: "pdf", source: null } as unknown as PdfAnnotation;
    const { view } = renderPanel({
      annotations: [review, open],
      session: session({ changes: [change("a", { state: "undone" }), change("b", { number: 2 })], decisions: {} }),
    });
    expect(within(screen.getByTestId("review-feedback")).getByText(/1 reverted change, 1 comment, and 1 open annotation/u)).toBeTruthy();
    view.unmount();
    renderPanel({ session: session({ decisions: {} }) });
    expect(within(screen.getByTestId("review-feedback")).getByText("Your decisions so far")).toBeTruthy();
  });

  it("shows states as badges, the state ahead of the decision", () => {
    renderPanel({
      session: session({
        changes: [
          change("a", { number: 1, state: "edited" }),
          change("b", { number: 2, state: "partial" }),
          change("c", { number: 3, state: "undone", whole: "added", unitIds: [] }),
          change("d", { number: 4 }),
        ],
        decisions: { a: "accept", b: "accept", d: "accept", "file:0": "accept" },
        activeKey: null,
      }),
    });
    expect(screen.getAllByText("Accepted")).toHaveLength(1);
    expect(screen.getByText("Accepted").closest('[data-review-change="d"]')).not.toBeNull();
    expect(screen.getByText("Accepted")).toHaveClass("rounded-full", "bg-emerald-500/10");
    expect(screen.getByText("Edited after this turn")).toHaveClass("rounded-full", "bg-amber-500/10");
    expect(screen.getByText("Partly reverted")).toHaveClass("rounded-full", "bg-muted");
    expect(screen.getByText("Reverted")).toHaveClass("rounded-full", "bg-muted");
    expect(screen.getByText("New file")).toHaveClass("rounded-full", "bg-muted");
  });

  it("colours each number by state: blue while active, green while its marks show, grey once reverted", () => {
    const { view } = renderPanel({
      session: session({
        changes: [
          change("a", { number: 1 }),
          change("b", { number: 2 }),
          change("c", { number: 3 }),
          change("d", { number: 4, state: "edited" }),
          change("e", { number: 5, state: "partial" }),
          change("f", { number: 6, state: "undone" }),
        ],
        activeKey: "a",
        decisions: { c: "accept", f: "accept" },
      }),
    });
    expect(within(rowOf("a")).getByText("1")).toHaveClass("bg-primary", "text-primary-foreground");
    for (const [key, number] of [["b", "2"], ["c", "3"], ["d", "4"], ["e", "5"]]) {
      expect(within(rowOf(key)).getByText(number)).toHaveClass("bg-diff-insert-strong", "text-foreground");
    }
    expect(within(rowOf("f")).getByText("6")).toHaveClass("bg-muted", "text-muted-foreground");
    expect(within(rowOf("f")).getByText("6")).not.toHaveClass("bg-diff-insert-strong");
    view.unmount();
    renderPanel({
      session: session({
        target: { kind: "task", projectId: "p", taskId: "t", generation: 1 },
        changes: [
          change("g", { number: 1, state: "proposed" }),
          change("h", { number: 2, state: "proposed" }),
          change("i", { number: 3, state: "proposed" }),
        ],
        activeKey: "i",
        decisions: { g: "accept", h: "revert", i: "revert" },
      }),
    });
    expect(within(rowOf("g")).getByText("1")).toHaveClass("bg-diff-insert-strong", "text-foreground");
    expect(within(rowOf("h")).getByText("2")).toHaveClass("bg-muted", "text-muted-foreground");
    expect(within(rowOf("i")).getByText("3")).toHaveClass("bg-primary", "text-primary-foreground");
  });

  it("reads a turn change put back from the chat card as undecided, whatever revert was recorded for it", () => {
    renderPanel({
      session: session({
        changes: [change("x", { number: 1, state: "applied" }), change("y", { number: 2 })],
        activeKey: "y",
        decisions: { x: "revert" },
      }),
    });
    const badge = within(rowOf("x")).getByText("1");
    expect(badge).toHaveClass("bg-diff-insert-strong", "text-foreground");
    expect(badge).not.toHaveClass("bg-muted");
    expect(within(rowOf("x")).queryByText("Reverted")).toBeNull();
    expect(within(screen.getByTestId("review-counts")).getByText("2 open")).toBeTruthy();
  });

  it("shows a rewrite as its revised passage, and the original passage too while Original is on, with the changed words marked", () => {
    renderPanel({ session: session({ changes: [rewrite], activeKey: "r", showOriginal: true, decisions: {} }) });
    const row = rowOf("r");
    expect(within(row).queryByText("path: plus The")).toBeNull();
    expect(within(row).getByTestId("review-passage-before").textContent).toBe(
      "Each layer adds a summary path. Instead of letting every token attend to every other token, each token attends to its neighbours and to the global tokens. This cost grows linearly.",
    );
    expect(within(row).getByTestId("review-passage-after").textContent).toBe(
      "Each layer adds a summary path: each token attends to its neighbours plus the global tokens. The cost grows linearly.",
    );
    for (const removed of ["path. Instead of letting every token attend to every other token,", "and to", "This"]) {
      expect(within(row).getByText(removed)).toHaveClass("bg-diff-delete", "line-through");
    }
    for (const added of ["path:", "plus", "The"]) {
      expect(within(row).getByText(added)).toHaveClass("bg-diff-insert", "underline", "decoration-diff-insert-text");
      expect(within(row).getByText(added)).not.toHaveClass("line-through");
    }
  });

  it("names a passage row by its changed words alone, as the compact row of the same change says them", () => {
    const compact = { ...rewrite, key: "k", beforeRuns: undefined, afterRuns: undefined };
    renderPanel({ session: session({ changes: [rewrite, compact], activeKey: null, decisions: {} }) });
    const spoken = /^2 ?p\. 2 ?path\. Instead of letting every token attend to every other token, and to This ?path: plus The$/u;
    expect(within(rowOf("r")).getByRole("button")).toHaveAccessibleName(spoken);
    expect(within(rowOf("k")).getByRole("button")).toHaveAccessibleName(spoken);
    expect(within(rowOf("r")).getByTestId("review-passage-after").parentElement).toHaveAttribute("aria-hidden", "true");
  });

  it("trims the unchanged words far from the changes, so a late change still shows", () => {
    const opening =
      "Sparse attention keeps the cost of long inputs in check by letting each position read only a fixed set of others, and the set is chosen so that information can still travel across the whole input in a few layers. In our experiments the model was trained on";
    const between = "datasets and evaluated on held out splits drawn from the same sources as the training data, with";
    const closing = "baselines run under the same budget and the same tokenizer for every model in the comparison.";
    const late = change("l", {
      removedText: "five three",
      addedText: "six two",
      beforeRuns: [
        { text: opening, changed: false },
        { text: "five", changed: true },
        { text: between, changed: false },
        { text: "three", changed: true },
        { text: closing, changed: false },
      ],
      afterRuns: [
        { text: opening, changed: false },
        { text: "six", changed: true },
        { text: between, changed: false },
        { text: "two", changed: true },
        { text: closing, changed: false },
      ],
    });
    renderPanel({ session: session({ changes: [late], activeKey: "l", showOriginal: true, decisions: {} }) });
    const row = rowOf("l");
    expect(within(row).getByTestId("review-passage-before").textContent).toBe(
      "… experiments the model was trained on five datasets and evaluated on held out … sources as the training data, with three baselines run under the same budget …",
    );
    expect(within(row).getByTestId("review-passage-after").textContent).toBe(
      "… experiments the model was trained on six datasets and evaluated on held out … sources as the training data, with two baselines run under the same budget …",
    );
    expect(within(row).getByText("five")).toHaveClass("bg-diff-delete", "line-through");
    expect(within(row).getByText("two")).toHaveClass("bg-diff-insert", "underline");
    expect(row).not.toHaveTextContent("Sparse attention");
    expect(row).not.toHaveTextContent("every model in the comparison");
  });

  it("keeps a middle stretch of up to twelve unchanged words whole", () => {
    const close = change("m", {
      removedText: "Slow jump",
      addedText: "Quick leap",
      beforeRuns: [
        { text: "Slow", changed: true },
        { text: "red foxes in the long grass by the river under the trees", changed: false },
        { text: "jump", changed: true },
      ],
      afterRuns: [
        { text: "Quick", changed: true },
        { text: "red foxes in the long grass by the river under the trees", changed: false },
        { text: "leap", changed: true },
      ],
    });
    renderPanel({ session: session({ changes: [close], activeKey: null, decisions: {} }) });
    expect(within(rowOf("m")).getByTestId("review-passage-after").textContent).toBe(
      "Quick red foxes in the long grass by the river under the trees leap",
    );
  });

  it("shows passages for two separate changes on a side, even when they cover most of it", () => {
    const split = change("s", {
      removedText: "Slow jump high",
      addedText: "Quick leap",
      beforeRuns: [
        { text: "Slow", changed: true },
        { text: "foxes", changed: false },
        { text: "jump high", changed: true },
      ],
      afterRuns: [
        { text: "Quick", changed: true },
        { text: "foxes", changed: false },
        { text: "leap", changed: true },
      ],
    });
    renderPanel({ session: session({ changes: [split], activeKey: "s", showOriginal: true, decisions: {} }) });
    const row = rowOf("s");
    expect(within(row).queryByText("Slow jump high")).toBeNull();
    expect(within(row).getByTestId("review-passage-before").textContent).toBe("Slow foxes jump high");
    expect(within(row).getByTestId("review-passage-after").textContent).toBe("Quick foxes leap");
  });

  it("leaves out the side of a passage that has no changed words", () => {
    const inserted = change("i", {
      removedText: "",
      addedText: "tuned 2019",
      beforeRuns: [{ text: "We compare against the baseline from the original paper.", changed: false }],
      afterRuns: [
        { text: "We compare against the", changed: false },
        { text: "tuned", changed: true },
        { text: "baseline from the original", changed: false },
        { text: "2019", changed: true },
        { text: "paper.", changed: false },
      ],
    });
    renderPanel({ session: session({ changes: [inserted], activeKey: null, decisions: {} }) });
    const row = rowOf("i");
    expect(within(row).queryByTestId("review-passage-before")).toBeNull();
    expect(within(row).getByTestId("review-passage-after").textContent).toBe(
      "We compare against the tuned baseline from the original 2019 paper.",
    );
  });

  it("keeps a one-word change inside a long line as the compact word diff", () => {
    const counted = change("h", {
      removedText: "five",
      addedText: "six",
      beforeRuns: [
        { text: "We trained the model on", changed: false },
        { text: "five", changed: true },
        { text: "datasets drawn from public benchmarks and two private corpora of scanned letters.", changed: false },
      ],
      afterRuns: [
        { text: "We trained the model on", changed: false },
        { text: "six", changed: true },
        { text: "datasets drawn from public benchmarks and two private corpora of scanned letters.", changed: false },
      ],
    });
    renderPanel({ session: session({ changes: [counted], activeKey: null, decisions: {} }) });
    const row = rowOf("h");
    expect(within(row).getByText("five")).toHaveClass("bg-diff-delete", "line-through");
    expect(within(row).getByText("six")).toHaveClass("bg-diff-insert", "underline");
    expect(row).not.toHaveTextContent("We trained the model");
    expect(within(row).queryByTestId("review-passage-before")).toBeNull();
    expect(within(row).queryByTestId("review-passage-after")).toBeNull();
  });

  it("keeps a pure insertion that shares a line with older text as the compact word diff", () => {
    const inserted = change("q", {
      removedText: "",
      addedText: "All code is public.",
      beforeRuns: [{ text: "We report results on three benchmarks.", changed: false }],
      afterRuns: [
        { text: "We report results on three benchmarks.", changed: false },
        { text: "All code is public.", changed: true },
      ],
    });
    renderPanel({ session: session({ changes: [inserted], activeKey: null, decisions: {} }) });
    const row = rowOf("q");
    expect(within(row).getByText("All code is public.")).toHaveClass("bg-diff-insert", "underline");
    expect(row).not.toHaveTextContent("We report results");
    expect(within(row).queryByTestId("review-passage-before")).toBeNull();
    expect(within(row).queryByTestId("review-passage-after")).toBeNull();
  });

  it("says when every change is reverted, once the PDF shows it, for a turn and for a task", () => {
    const reverted = [change("a", { state: "undone" }), change("b", { number: 2, state: "undone" })];
    const note = "Every change from this turn is reverted, so the page shows the text from before the turn.";
    const props = { ...PANEL, ...handlers() };
    const view = render(<PdfReviewPanel {...props} session={session({ changes: reverted, decisions: {}, updating: true })} />);
    expect(screen.queryByText(note)).toBeNull();
    view.rerender(<PdfReviewPanel {...props} session={session({ changes: reverted, decisions: {}, updateFailed: true })} />);
    expect(screen.queryByText(note)).toBeNull();
    expect(screen.getByText("The PDF couldn't be updated, so it still shows the earlier text.")).toBeTruthy();
    view.rerender(<PdfReviewPanel {...props} session={session({ changes: reverted, decisions: {} })} />);
    expect(screen.getByText(note)).toBeTruthy();
    expect(within(screen.getByTestId("review-counts")).getByText("2 reverted")).toBeTruthy();
    view.unmount();
    renderPanel({
      onApply: vi.fn(),
      session: session({
        target: { kind: "task", projectId: "p", taskId: "t", generation: 1 },
        changes: [change("a", { state: "proposed" })],
        decisions: { a: "revert" },
      }),
    });
    expect(screen.getByText("Every change is reverted, so there's nothing to apply.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Apply 0 changes" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send feedback" })).toBeEnabled();
  });

  it("warns when the PDF couldn't be updated and says while it updates", () => {
    const { view } = renderPanel({ session: session({ updateFailed: true }) });
    expect(screen.getByText("The PDF couldn't be updated, so it still shows the earlier text.")).toBeTruthy();
    view.unmount();
    renderPanel({ session: session({ updating: true }) });
    expect(document.querySelector("output")?.textContent).toContain("Updating the PDF…");
  });

  it("never says a change kept its words while the PDF is still catching up with it", () => {
    renderPanel({ session: session({ updating: true }) });
    expect(within(rowOf("b")).getByText("Updating the PDF…")).toBeTruthy();
    expect(screen.queryByText("Same words, different formatting")).toBeNull();
    expect(within(rowOf("a")).getByText("quick")).toBeTruthy();
  });

  it("shows what a reverted change was instead of the words now on the page", () => {
    renderPanel({
      session: session({
        changes: [
          change("a", { state: "undone", removedText: "slow", addedText: "", beforeSource: "three datasets", afterSource: "five datasets" }),
        ],
        decisions: {},
        activeKey: null,
      }),
    });
    expect(screen.getByText("three datasets")).toBeTruthy();
    expect(screen.getByText("five datasets")).toBeTruthy();
    expect(screen.queryByText("slow")).toBeNull();
    expect(screen.getAllByText("Reverted")).toHaveLength(1);
  });

  it("links notes that overlap a change", async () => {
    const note = {
      id: "n",
      number: 7,
      status: "sent",
      source: { path: "main.tex", startLine: 4, endLine: 4, excerpt: "" },
    } as PdfAnnotation;
    const calls = renderPanel({ annotations: [note] });
    const link = screen.getAllByRole("button", { name: "Note 7" })[0];
    expect(link).toHaveClass("rounded-full", "bg-primary/10");
    await userEvent.click(link);
    expect(calls.onShowNote).toHaveBeenCalledWith(note);
  });

  it("offers to apply the changes of a task that weren't reverted, and says reverted ones are left out", async () => {
    const onApply = vi.fn();
    const { view } = renderPanel({
      onApply,
      session: session({ target: { kind: "task", projectId: "p", taskId: "t", generation: 1 }, decisions: { a: "revert" } }),
    });
    await userEvent.click(screen.getByRole("button", { name: "Apply 2 changes" }));
    expect(onApply).toHaveBeenCalled();
    expect(within(screen.getByTestId("review-counts")).getByText("1 reverted")).toBeTruthy();
    expect(screen.getByText("Reverted changes are left out when you apply.")).toBeTruthy();
    view.unmount();
    renderPanel({
      onApply,
      session: session({ target: { kind: "task", projectId: "p", taskId: "t", generation: 1 }, decisions: { a: "revert", b: "revert" } }),
    });
    expect(screen.getByRole("button", { name: "Apply 1 change" })).toBeEnabled();
  });

  it("keeps its edge beside the page and drops it when it fills the preview", () => {
    const { view } = renderPanel();
    expect(screen.getByRole("complementary", { name: "Changes (3)" })).toHaveClass("border-r");
    view.unmount();
    renderPanel({ fill: true });
    const panel = screen.getByRole("complementary", { name: "Changes (3)" });
    expect(panel).toHaveClass("border-r-0");
    expect(panel).not.toHaveClass("border-r");
  });

  it("reports progress, failures and a missing earlier version", () => {
    const props = { ...PANEL, ...handlers() };
    const { rerender } = render(<PdfReviewPanel {...props} session={session({ phase: "building", changes: [] })} />);
    expect(screen.getByText("Compiling the version from before the changes…")).toBeTruthy();
    expect(screen.getAllByText("Preparing review").length).toBeGreaterThan(0);
    expect(document.querySelector(".animate-spin")).toBeNull();
    rerender(<PdfReviewPanel {...props} session={session({ phase: "failed", failure: "expired", changes: [] })} />);
    expect(screen.getByRole("alert").textContent).toContain("too old");
    rerender(
      <PdfReviewPanel
        {...props}
        session={session({ phase: "failed", failure: "afterFailed", buildLog: "! Missing $", changes: [], target: { kind: "task", projectId: "p", taskId: "t", generation: 1 } })}
      />,
    );
    expect(screen.getByRole("alert").textContent).toContain("task's version");
    expect(screen.getByText("! Missing $")).toBeTruthy();
    rerender(<PdfReviewPanel {...props} session={session({ beforeMissing: true, buildLog: "log" })} />);
    expect(screen.getByText(/marked by whole lines/u)).toBeTruthy();
    rerender(<PdfReviewPanel {...props} session={session({ changes: [], elsewhereState: "running" })} />);
    expect(screen.getByText("Nothing to review.")).toBeTruthy();
    rerender(<PdfReviewPanel {...props} session={session({ phase: "compiling" })} />);
    expect(screen.getByText("Compiling the current version…")).toBeTruthy();
    rerender(<PdfReviewPanel {...props} session={session({ phase: "mapping" })} />);
    expect(screen.getByText("Finding the changes on the PDF…")).toBeTruthy();
    rerender(<PdfReviewPanel {...props} session={session({ phase: "loading" })} />);
    expect(screen.getByText("Loading the changes…")).toBeTruthy();
    rerender(<PdfReviewPanel {...props} session={session({ phase: "failed", failure: "noChanges", changes: [] })} />);
    expect(screen.getByRole("alert").textContent).toContain("No source files changed");
    rerender(<PdfReviewPanel {...props} session={session({ phase: "failed", failure: "error", changes: [] })} />);
    expect(screen.getByRole("alert").textContent).toContain("couldn't be opened");
    rerender(<PdfReviewPanel {...props} session={session({ sourceOnly: true })} />);
    expect(screen.getByText(/listed by file/u)).toBeTruthy();
  });
});
