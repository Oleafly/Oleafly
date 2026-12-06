// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ReviewChange } from "@/features/pdf-review/model";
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
    panelOpen: true,
    showBefore: false,
    decisions: { b: "keep" },
    history: [],
    pending: null,
    mainDocument: "main.tex",
    mappedBuild: "b1",
    afterDocument: null,
    sourceOnly: false,
    extraPaths: [],
    ...overrides,
  };
}

function renderPanel(props: Partial<Parameters<typeof PdfReviewPanel>[0]> = {}) {
  const handlers = {
    onClose: vi.fn(),
    onEnd: vi.fn(),
    onPick: vi.fn(),
    onDecide: vi.fn(),
    onComment: vi.fn(),
    onShowNote: vi.fn(),
    onShowElsewhere: vi.fn(),
    onSend: vi.fn(),
  };
  render(
    <PdfReviewPanel id="review" session={session()} open annotations={[]} composer={null} applying={false} {...handlers} {...props} />,
  );
  return handlers;
}

beforeAll(async () => {
  await loadNamespace("annotations");
});

afterEach(cleanup);

describe("PdfReviewPanel", () => {
  it("lists changes on the PDF, changes off the PDF and changes elsewhere", async () => {
    const handlers = renderPanel();
    expect(screen.getByRole("heading", { name: "Changes (3)" })).toBeTruthy();
    const onPdf = screen.getByRole("list", { name: "On the PDF" });
    expect(within(onPdf).getByText("slow")).toBeTruthy();
    expect(within(onPdf).getByText("quick")).toBeTruthy();
    expect(within(onPdf).getByText("Same words, different formatting")).toBeTruthy();
    expect(within(onPdf).getByText("Kept")).toBeTruthy();
    const offPdf = screen.getByRole("region", { name: "Not on the PDF" });
    expect(within(offPdf).getByText("\\newcommand{\\x}{y}")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /p\. 5/u }));
    expect(handlers.onShowElsewhere).toHaveBeenCalledWith(expect.objectContaining({ page: 5 }));
    expect(screen.getByText(/J and K move between changes/u)).toBeTruthy();
  });

  it("decides on the active change and picks others", async () => {
    const handlers = renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "Keep change 1" }));
    expect(handlers.onDecide).toHaveBeenCalledWith("a", "keep");
    await userEvent.click(screen.getByRole("button", { name: "Undo change 1" }));
    expect(handlers.onDecide).toHaveBeenCalledWith("a", "undo");
    await userEvent.click(screen.getByRole("button", { name: "Comment on change 1" }));
    expect(handlers.onComment).toHaveBeenCalledWith("a");
    const second = screen.getAllByRole("button", { name: /main\.tex:4/u })[1];
    await userEvent.click(second);
    expect(handlers.onPick).toHaveBeenCalledWith("b");
    await userEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    expect(handlers.onSend).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "End review" }));
    expect(handlers.onEnd).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Hide the changes" }));
    expect(handlers.onClose).toHaveBeenCalled();
  });

  it("disables Undo for a change edited since the turn and shows its state", () => {
    renderPanel({ session: session({ changes: [change("a", { state: "edited" })], decisions: {} }) });
    expect(screen.getByRole("button", { name: "Undo change 1" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("Edited after this turn")).toBeTruthy();
  });

  it("shows what an undone change was instead of the words now on the page", () => {
    renderPanel({
      session: session({
        changes: [
          change("a", { state: "undone", removedText: "slow", addedText: "", beforeSource: "three datasets", afterSource: "five datasets" }),
        ],
        decisions: {},
      }),
    });
    expect(screen.getByText("three datasets")).toBeTruthy();
    expect(screen.getByText("five datasets")).toBeTruthy();
    expect(screen.queryByText("slow")).toBeNull();
    expect(screen.getByText("Undone")).toBeTruthy();
  });

  it("links notes that overlap a change", async () => {
    const note = {
      id: "n",
      number: 7,
      status: "sent",
      source: { path: "main.tex", startLine: 4, endLine: 4, excerpt: "" },
    } as PdfAnnotation;
    const handlers = renderPanel({ annotations: [note] });
    await userEvent.click(screen.getAllByRole("button", { name: "Note 7" })[0]);
    expect(handlers.onShowNote).toHaveBeenCalledWith(note);
  });

  it("shows the composer under the change being commented on", () => {
    renderPanel({ composer: { key: "a", node: <p>{"composer here"}</p> } });
    expect(screen.getByText("composer here")).toBeTruthy();
  });

  it("offers Apply for a task, counting the changes that weren't undone", async () => {
    const onApply = vi.fn();
    renderPanel({
      onApply,
      session: session({ target: { kind: "task", projectId: "p", taskId: "t", generation: 1 }, decisions: { a: "undo" } }),
    });
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(onApply).toHaveBeenCalled();
    expect(screen.getByText("1 of 3 decided")).toBeTruthy();
  });

  it("reports progress, failures and a missing earlier version", () => {
    const { rerender } = render(
      <PdfReviewPanel
        id="r"
        session={session({ phase: "building", changes: [] })}
        open
        annotations={[]}
        composer={null}
        applying={false}
        onClose={vi.fn()}
        onEnd={vi.fn()}
        onPick={vi.fn()}
        onDecide={vi.fn()}
        onComment={vi.fn()}
        onShowNote={vi.fn()}
        onShowElsewhere={vi.fn()}
        onSend={vi.fn()}
      />,
    );
    expect(screen.getByText("Compiling the version from before the changes…")).toBeTruthy();
    const props = {
      id: "r",
      open: true,
      annotations: [],
      composer: null,
      applying: false,
      onClose: vi.fn(),
      onEnd: vi.fn(),
      onPick: vi.fn(),
      onDecide: vi.fn(),
      onComment: vi.fn(),
      onShowNote: vi.fn(),
      onShowElsewhere: vi.fn(),
      onSend: vi.fn(),
    };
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
