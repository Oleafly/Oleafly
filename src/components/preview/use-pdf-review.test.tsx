// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({
  decide: vi.fn(async () => true),
  undoLastDecision: vi.fn(async () => true),
  commentOn: vi.fn(async () => ({ id: "a1" })),
}));
const feedback = vi.hoisted(() => ({ sendFeedback: vi.fn(async () => true) }));
const pdf = vi.hoisted(() => ({ gotoRect: vi.fn(), pageClickToBp: vi.fn() }));
const tasks = vi.hoisted(() => ({ applyTask: vi.fn(async () => ({})) }));

vi.mock("@/features/pdf-review/actions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/pdf-review/actions")>()),
  decide: actions.decide,
  undoLastDecision: actions.undoLastDecision,
  commentOn: actions.commentOn,
}));
vi.mock("@/features/pdf-review/feedback", () => feedback);
vi.mock("@/components/pdf/pdfController", () => ({ ...pdf, pdfPageBox: () => ({ width: 600, height: 800 }) }));
vi.mock("@/store/research-tasks", () => ({ useResearchTasksStore: { getState: () => tasks } }));
vi.mock("@oleafly/preview/pdfMarks", () => ({ pdfAnnotationLayer: { badgeClass: "badge" } }));

import type { PdfReviewView } from "./use-pdf-review";
import { PdfReviewHost } from "./use-pdf-review";
import type { ReviewChange } from "@/features/pdf-review/model";
import { type ReviewSession, usePdfReviewStore } from "@/features/pdf-review/store";
import { loadNamespace } from "@/i18n";

function change(key: string, overrides: Partial<ReviewChange> = {}): ReviewChange {
  return {
    key,
    number: 1,
    fileKey: "0",
    fileIndex: 0,
    path: "main.tex",
    unitIds: [key],
    whole: null,
    afterLines: [2, 2],
    beforeLines: [2, 2],
    afterBoxes: [{ page: 1, x: 50, y: 100, width: 300, height: 12 }],
    beforeBoxes: [],
    afterWords: [{ page: 1, x: 60, y: 101, width: 40, height: 10 }],
    beforeWords: [],
    removedAt: [{ page: 1, x: 120, y: 101, width: 0.5, height: 10 }],
    addedText: "quick",
    removedText: "slow",
    beforeSource: "",
    afterSource: "",
    state: "applied",
    noWordDifference: false,
    page: 1,
    y: 100,
    ...overrides,
  };
}

function session(overrides: Partial<ReviewSession> = {}): ReviewSession {
  return {
    id: 9,
    target: { kind: "turn", projectId: "p", snapshotId: "s", conversation: null },
    phase: "ready",
    failure: null,
    beforeMissing: false,
    buildLog: "",
    files: [],
    changes: [change("a", { number: 1 }), change("b", { number: 2, afterWords: [], removedAt: [], noWordDifference: true, y: 300, afterBoxes: [{ page: 1, x: 50, y: 300, width: 300, height: 12 }] })],
    elsewhere: [{ key: "elsewhere:1:3", page: 1, rects: [{ page: 1, x: 1, y: 500, width: 5, height: 5 }], beforePage: 1, beforeRects: [], addedText: "4", removedText: "3" }],
    elsewhereState: "done",
    activeKey: "a",
    panelOpen: true,
    showBefore: false,
    decisions: {},
    history: [],
    pending: null,
    mainDocument: "main.tex",
    mappedBuild: "build-1",
    afterDocument: null,
    sourceOnly: false,
    extraPaths: [],
    ...overrides,
  };
}

function mount(build = "build-1", ready = true, width = 0) {
  const views: (PdfReviewView | null)[] = [];
  const root = document.createElement("div");
  const container = document.createElement("div");
  const scroller = document.createElement("section");
  if (width > 0) Object.defineProperty(scroller, "clientWidth", { value: width });
  const page = document.createElement("div");
  page.dataset.page = "1";
  scroller.appendChild(page);
  container.appendChild(scroller);
  root.appendChild(container);
  document.body.appendChild(root);
  const slot = document.createElement("div");
  document.body.appendChild(slot);
  const rootRef = createRef<HTMLElement>() as { current: HTMLElement | null };
  rootRef.current = root;
  const result = render(
    <PdfReviewHost
      projectId="p"
      build={build}
      documentReady={ready}
      containerRef={{ current: container }}
      rootRef={rootRef}
      scrollerRef={{ current: scroller }}
      slot={slot}
      onView={(view) => views.push(view)}
    />,
  );
  return { views, root, scroller, page, slot, result };
}

beforeAll(async () => {
  await loadNamespace("annotations");
});

beforeEach(() => {
  for (const mock of [...Object.values(actions), ...Object.values(pdf), feedback.sendFeedback, tasks.applyTask]) mock.mockClear();
  usePdfReviewStore.setState({ session: session() });
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("PdfReviewHost", () => {
  it("paints the active change, its removal caret and other changes on the shown build", async () => {
    const { views } = mount();
    await waitFor(() => expect(views.at(-1)?.marks.length).toBeGreaterThan(0));
    const marks = views.at(-1)?.marks ?? [];
    expect(marks.map((mark) => [mark.id, mark.tone, mark.active ?? false, mark.badge ?? true])).toEqual([
      ["a", "change", true, true],
      ["a:removed", "removal", true, false],
      ["b", "change", false, false],
      ["elsewhere:1:3", "change", false, false],
    ]);
    expect(views.at(-1)?.toolbar).toMatchObject({ count: 2, panelOpen: true });
    expect(await screen.findByRole("heading", { name: "Changes (2)" })).toBeTruthy();
  });

  it("leaves an undone change off the page", async () => {
    usePdfReviewStore.setState({
      session: session({
        changes: [change("a", { state: "undone", afterWords: [], removedAt: [], noWordDifference: true }), change("b", { number: 2, y: 300 })],
        elsewhere: [],
        activeKey: "b",
      }),
    });
    const { views } = mount();
    await waitFor(() => expect(views.at(-1)?.marks.length).toBeGreaterThan(0));
    expect(views.at(-1)?.marks.map((mark) => mark.id)).toEqual(["b", "b:removed"]);
  });

  it("maps a new build and leaves the same build alone", async () => {
    const map = vi.spyOn(usePdfReviewStore.getState(), "map").mockResolvedValue(undefined);
    usePdfReviewStore.setState({ session: session({ phase: "waiting" }) });
    mount("build-2");
    await waitFor(() => expect(map).toHaveBeenCalledWith("build-2"));
    map.mockClear();
    cleanup();
    mount("build-2", false);
    expect(map).not.toHaveBeenCalled();
    map.mockRestore();
  });

  it("drives the review from the keyboard", async () => {
    const { root } = mount();
    await screen.findByRole("heading", { name: "Changes (2)" });
    const press = (key: string) =>
      act(() => {
        root.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      });
    press("j");
    expect(usePdfReviewStore.getState().session?.activeKey).toBe("b");
    await waitFor(() => expect(pdf.gotoRect).toHaveBeenCalled());
    press("k");
    expect(usePdfReviewStore.getState().session?.activeKey).toBe("a");
    press("a");
    expect(actions.decide).toHaveBeenCalledWith("a", "keep");
    press("r");
    expect(actions.decide).toHaveBeenCalledWith("a", "undo");
    press("u");
    expect(actions.undoLastDecision).toHaveBeenCalled();
    press("n");
    press("x");
    expect(usePdfReviewStore.getState().session?.activeKey).toBe("b");
    press("c");
    await waitFor(() => expect(document.querySelector('textarea[aria-label="Comment on change 2"]')).not.toBeNull());
  });

  it("starts with the list closed in a preview too narrow to show the page beside it", async () => {
    mount("build-1", true, 600);
    await waitFor(() => expect(usePdfReviewStore.getState().session?.panelOpen).toBe(false));
    cleanup();
    usePdfReviewStore.setState({ session: session({ id: 9 }) });
    mount("build-1", true, 800);
    await waitFor(() => expect(usePdfReviewStore.getState().session?.panelOpen).toBe(false));
    cleanup();
    usePdfReviewStore.setState({ session: session({ id: 10 }) });
    mount("build-1", true, 1200);
    await screen.findByRole("heading", { name: "Changes (2)" });
    expect(usePdfReviewStore.getState().session?.panelOpen).toBe(true);
  });

  it("ignores keys typed in a field or with a modifier", () => {
    const { root } = mount();
    const input = document.createElement("input");
    root.appendChild(input);
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true }));
      root.dispatchEvent(new KeyboardEvent("keydown", { key: "j", metaKey: true, bubbles: true }));
    });
    expect(usePdfReviewStore.getState().session?.activeKey).toBe("a");
  });

  it("selects a change clicked on the page", () => {
    const { page } = mount();
    pdf.pageClickToBp.mockReturnValue({ page: 1, x: 100, y: 305 });
    act(() => {
      page.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    });
    expect(usePdfReviewStore.getState().session?.activeKey).toBe("b");
    pdf.pageClickToBp.mockReturnValue({ page: 1, x: 5, y: 700 });
    act(() => {
      page.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
      page.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0, metaKey: true }));
    });
    expect(usePdfReviewStore.getState().session?.activeKey).toBe("b");
  });

  it("sends feedback, ends the review and shows notes and other changes from the panel", async () => {
    const { views } = mount();
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await user.click(await screen.findByRole("button", { name: "Send feedback" }));
    expect(feedback.sendFeedback).toHaveBeenCalled();
    await user.click(within(screen.getByRole("region", { name: "Also changed elsewhere" })).getByRole("button"));
    expect(pdf.gotoRect).toHaveBeenCalledWith(expect.objectContaining({ y: 500 }));
    await user.click(screen.getByRole("button", { name: "End review" }));
    expect(usePdfReviewStore.getState().session).toBeNull();
    await waitFor(() => expect(views.at(-1)).toBeNull());
  });

  it("applies the kept changes of a task and shows the task's PDF", async () => {
    usePdfReviewStore.setState({
      session: session({
        target: { kind: "task", projectId: "p", taskId: "t", generation: 2 },
        afterDocument: { bytes: new Uint8Array([1]), identity: "review:t:2" },
        files: [{ key: "main.tex", index: 0, path: "main.tex", change: "modified", units: [], before: "", after: "" }],
        extraPaths: ["research/r/ledger.tsv"],
        changes: [change("a", { fileKey: "main.tex" })],
      }),
    });
    const { views } = mount("review:t:2");
    await waitFor(() => expect(views.at(-1)?.document?.identity).toBe("review:t:2"));
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await user.click(await screen.findByRole("button", { name: "Apply" }));
    await waitFor(() => expect(tasks.applyTask).toHaveBeenCalledWith("t", ["main.tex", "research/r/ledger.tsv"], {}));
    await waitFor(() => expect(usePdfReviewStore.getState().session).toBeNull());
  });

  it("saves a comment from the bar", async () => {
    mount();
    act(() => usePdfReviewStore.getState().setActive("a"));
    await screen.findByRole("heading", { name: "Changes (2)" });
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await user.click(screen.getAllByRole("button", { name: "Comment on change 1" })[0]);
    await waitFor(() => expect(document.querySelector('textarea[aria-label="Comment on change 1"]')).not.toBeNull());
    const field = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment on change 1"]');
    if (!field) throw new Error("no comment field");
    await user.type(field, "Too strong");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(actions.commentOn).toHaveBeenCalledWith("a", "Too strong"));
  });
});
