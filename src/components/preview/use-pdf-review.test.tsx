// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import type { GroupImperativeHandle } from "react-resizable-panels";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

const done = vi.hoisted(() => <T,>(value: T) => ({ value, notices: [] as ReviewNotice[] }));
const actions = vi.hoisted(() => ({
  decide: vi.fn(async () => done(true)),
  decideAll: vi.fn(async () => done(2)),
  undoLastDecision: vi.fn(async () => done(true)),
  commentOn: vi.fn(async () => ({ id: "a1" })),
}));
const feedback = vi.hoisted(() => ({ sendFeedback: vi.fn(async () => done(true)) }));
const pdf = vi.hoisted(() => ({
  pageClickToBp: vi.fn(),
  pdfClientRect: vi.fn((rect: { x: number; y: number; width: number; height: number }) => new DOMRect(rect.x, rect.y, rect.width, rect.height)),
  renderPdfClip: vi.fn(async () => true),
}));
const tasks = vi.hoisted(() => ({ applyTask: vi.fn(async () => ({})) }));
const announcer = vi.hoisted(() => ({ announce: vi.fn() }));

vi.mock("@/features/pdf-review/actions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/pdf-review/actions")>()),
  decide: actions.decide,
  decideAll: actions.decideAll,
  undoLastDecision: actions.undoLastDecision,
  commentOn: actions.commentOn,
}));
vi.mock("@/features/pdf-review/feedback", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/pdf-review/feedback")>()),
  sendFeedback: feedback.sendFeedback,
}));
vi.mock("@/components/pdf/pdfController", async () => ({
  ...pdf,
  pdfPageBox: () => ({ width: 600, height: 800 }),
  scrollWithinPane: (await import("@oleafly/preview/controller")).scrollWithinPane,
}));
vi.mock("@/store/research-tasks", () => ({ useResearchTasksStore: { getState: () => tasks } }));
vi.mock("@oleafly/preview/pdfMarks", () => ({ pdfAnnotationLayer: { badgeClass: "badge" } }));
vi.mock("@/components/ui/announcer", () => announcer);

import type { PdfReviewView } from "./use-pdf-review";
import { PdfReviewHost } from "./use-pdf-review";
import { ReviewViewSwitch } from "./pdf-review-view";
import type { ReviewNotice } from "@/features/pdf-review/port";
import { storeReviewPort } from "@/features/pdf-review/store-port";
import { EMPTY_TURN_REVIEW, useTurnReviewStore } from "@/components/ai/turns/turn-review-store";
import type { ReviewChange } from "@/features/pdf-review/model";
import { type ReviewSession, usePdfReviewStore } from "@/features/pdf-review/store";
import enAnnotations from "@/i18n/locales/en/annotations.json" with { type: "json" };
import { loadNamespace } from "@/i18n";
import { toast } from "@/lib/toast";
import { useZenStore } from "@/store/zen";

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
    changes: [
      change("a", { number: 1 }),
      change("b", {
        number: 2,
        afterWords: [],
        removedAt: [],
        noWordDifference: true,
        y: 300,
        afterBoxes: [{ page: 1, x: 50, y: 300, width: 300, height: 12 }],
      }),
    ],
    elsewhere: [
      {
        key: "elsewhere:1:3",
        page: 1,
        rects: [{ page: 1, x: 1, y: 500, width: 5, height: 5 }],
        beforePage: 1,
        beforeRects: [],
        addedText: "4",
        removedText: "3",
      },
    ],
    elsewhereState: "done",
    activeKey: "a",
    view: "preview",
    split: true,
    showOriginal: false,
    decisions: {},
    history: [],
    pending: null,
    mainDocument: "main.tex",
    mappedBuild: "build-1",
    afterDocument: null,
    sourceOnly: false,
    extraPaths: [],
    updating: false,
    updateFailed: false,
    ...overrides,
  };
}

interface MountOptions {
  build?: string;
  ready?: boolean;
  width?: number;
  height?: number;
  outlineOpen?: boolean;
  notesOpen?: boolean;
}

interface HostState {
  outline: boolean;
  notes: boolean;
  build?: string;
  ready?: boolean;
  logs?: boolean;
}

function sized(element: HTMLElement, width: number, height: number) {
  Object.defineProperties(element, { clientWidth: { value: width }, clientHeight: { value: height } });
}

function mount({ build = "build-1", ready = true, width = 1200, height = 800, outlineOpen = false, notesOpen = false }: MountOptions = {}) {
  const views: (PdfReviewView | null)[] = [];
  const root = document.createElement("div");
  const body = document.createElement("div");
  sized(body, width, height);
  const dockPanel = document.createElement("div");
  dockPanel.id = "pdf-review-dock";
  const dock = document.createElement("div");
  dockPanel.appendChild(dock);
  const separator = document.createElement("div");
  separator.id = "pdf-review-resize";
  separator.tabIndex = 0;
  const pagePanel = document.createElement("div");
  pagePanel.id = "pdf-review-page";
  const container = document.createElement("div");
  const slot = document.createElement("div");
  const strip = document.createElement("div");
  const scroller = document.createElement("section");
  scroller.dataset.pdfScrollRoot = "";
  sized(scroller, width - 352, height);
  Object.defineProperty(scroller, "scrollHeight", { value: 1000 });
  scroller.getBoundingClientRect = () => new DOMRect(0, 0, width - 352, height);
  scroller.scrollTo = vi.fn() as never;
  const page = document.createElement("div");
  page.dataset.page = "1";
  Object.defineProperties(page, { offsetTop: { value: 0 }, offsetHeight: { value: 1000 } });
  scroller.appendChild(page);
  container.append(slot, scroller, strip);
  pagePanel.appendChild(container);
  body.append(dockPanel, separator, pagePanel);
  root.appendChild(body);
  document.body.appendChild(root);
  const rootRef = createRef<HTMLElement>() as { current: HTMLElement | null };
  rootRef.current = root;
  root.tabIndex = -1;
  const groupRef = createRef<GroupImperativeHandle>();
  const closeOutline = vi.fn();
  const onPickView = vi.fn();
  const notes = { panelOpen: notesOpen, togglePanel: vi.fn() };
  const host = (state: HostState) => (
    <PdfReviewHost
      port={storeReviewPort}
      projectId="p"
      build={state.build ?? build}
      documentReady={state.ready ?? ready}
      scale={1.41}
      containerRef={{ current: container }}
      rootRef={rootRef}
      scroller={state.logs ? null : scroller}
      body={body}
      groupRef={groupRef}
      sidePanels={{ outlineOpen: state.outline, closeOutline, notes: { ...notes, panelOpen: state.notes } }}
      slot={slot}
      strip={strip}
      dock={dock}
      onPickView={onPickView}
      onView={(view) => views.push(view)}
    />
  );
  const result = render(host({ outline: outlineOpen, notes: notesOpen }));
  return { views, root, container, scroller, separator, page, slot, strip, dock, result, closeOutline, notes, host, onPickView };
}

function press(target: EventTarget, key: string) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
}

function viewSwitch(root: HTMLElement) {
  const holder = document.createElement("div");
  root.prepend(holder);
  const { unmount } = render(<ReviewViewSwitch choice="preview" fits compact={false} onChoose={() => {}} />, { container: holder });
  return { chosen: within(holder).getByRole("radio", { checked: true }), remove: unmount };
}

function switcher(views: readonly (PdfReviewView | null)[]): HTMLElement {
  const toolbar = views.at(-1)?.toolbar;
  if (!toolbar) throw new Error("no review toolbar");
  return render(<ReviewViewSwitch {...toolbar.view} compact={false} />).container;
}

function pickIn(container: HTMLElement, name: string) {
  fireEvent.click(within(container).getByRole("radio", { name }));
}

function bar(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-testid="pdf-review-bar"][aria-label^="Change"]');
}

beforeAll(async () => {
  await loadNamespace("annotations");
});

beforeEach(() => {
  for (const mock of [...Object.values(actions), ...Object.values(pdf), feedback.sendFeedback, tasks.applyTask, announcer.announce]) {
    mock.mockClear();
  }
  usePdfReviewStore.setState({ session: session() });
  useTurnReviewStore.getState().reset();
  useZenStore.setState({ active: false });
  localStorage.clear();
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
    expect(views.at(-1)?.toolbar?.view).toMatchObject({ choice: "both", fits: true });
    expect(views.at(-1)?.dock).toMatchObject({ fill: false });
    expect(await screen.findByRole("heading", { name: "Changes (2)" })).toBeTruthy();
  });

  it("drops a change reverted from the chat card from the page at once and keeps the others while the PDF updates", async () => {
    const { views, slot } = mount();
    await waitFor(() => expect(bar()).not.toBeNull());
    act(() => {
      usePdfReviewStore.getState().patch((current) => ({
        updating: true,
        changes: current.changes.map((entry) => (entry.key === "a" ? { ...entry, state: "undone" } : entry)),
      }));
    });
    await waitFor(() => expect(views.at(-1)?.marks.map((mark) => mark.id)).toEqual(["b", "elsewhere:1:3"]));
    expect(bar()).toBeNull();
    await waitFor(() => expect(slot.querySelectorAll("span.absolute")).toHaveLength(2));
    expect(screen.queryByRole("group", { name: "Change 1" })).toBeNull();
    expect(document.querySelector("output")?.textContent).toContain("Updating the PDF…");
    expect(announcer.announce).not.toHaveBeenCalled();
  });

  it("gives a reverted change no bar at all, and A brings it back", async () => {
    usePdfReviewStore.setState({
      session: session({ changes: [change("a", { state: "undone" }), change("b", { number: 2, y: 300 })] }),
    });
    const { root } = mount();
    await screen.findByRole("heading", { name: "Changes (2)" });
    expect(bar()).toBeNull();
    expect(screen.queryByRole("group", { name: "Change 1" })).toBeNull();
    press(root, "a");
    expect(actions.decide).toHaveBeenCalledWith("a", "accept");
  });

  it("decides and comments on a change with no place on the page from its row, with the comment field under it", async () => {
    usePdfReviewStore.setState({
      session: session({
        changes: [change("a", { afterBoxes: [], afterWords: [], removedAt: [], page: 0 }), change("b", { number: 2, y: 300 })],
      }),
    });
    mount();
    await screen.findByRole("heading", { name: "Changes (2)" });
    expect(bar()).toBeNull();
    const row = document.querySelector<HTMLElement>('[data-review-change="a"]') as HTMLElement;
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await user.click(within(row).getByRole("button", { name: "Revert change 1" }));
    expect(actions.decide).toHaveBeenCalledWith("a", "revert");
    await user.click(within(row).getByRole("button", { name: "Comment on change 1" }));
    await waitFor(() => expect(row.querySelector('textarea[aria-label="Comment on change 1"]')).not.toBeNull());
  });

  it("accepts or reverts every change from the toolbar and says how many", async () => {
    mount();
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await user.click(await screen.findByRole("button", { name: "Accept all" }));
    expect(actions.decideAll).toHaveBeenCalledWith("accept");
    await waitFor(() => expect(announcer.announce).toHaveBeenCalledWith("Accepted 2 changes"));
    await user.click(screen.getByRole("button", { name: "Revert all" }));
    expect(actions.decideAll).toHaveBeenLastCalledWith("revert");
    await waitFor(() => expect(announcer.announce).toHaveBeenLastCalledWith("Reverted 2 changes"));
  });

  it("shows each notice the review sends back as a toast of its tone, in its own words", async () => {
    const shown = { success: vi.spyOn(toast, "success"), info: vi.spyOn(toast, "info"), error: vi.spyOn(toast, "error") };
    onTestFinished(() => {
      for (const spy of Object.values(shown)) spy.mockRestore();
    });
    const review = enAnnotations.review;
    const notices: ReviewNotice[] = [
      { tone: "info", key: "editedSince" },
      { tone: "error", key: "writeFailed" },
      { tone: "error", key: "saveFailed" },
      { tone: "success", key: "feedbackSent" },
      { tone: "success", key: "feedbackTaskSent" },
      { tone: "error", key: "feedbackFailed" },
      { tone: "success", key: "applied" },
      { tone: "error", key: "applyFailed" },
    ];
    actions.decideAll.mockResolvedValueOnce({ value: 0, notices });
    mount();
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await user.click(await screen.findByRole("button", { name: "Accept all" }));
    await waitFor(() => expect(shown.error).toHaveBeenCalledTimes(4));
    expect(shown.info.mock.calls).toEqual([[review.editedSince]]);
    expect(shown.success.mock.calls).toEqual([[review.feedbackSent], [review.feedbackTaskSent], [review.applied]]);
    expect(shown.error.mock.calls).toEqual([
      [review.writeFailed],
      [review.saveFailed],
      [review.feedbackFailed],
      [review.applyFailed],
    ]);
    expect(announcer.announce).not.toHaveBeenCalled();
  });

  it("says every change is reverted, once, when Revert all reverts the last ones", async () => {
    actions.decideAll.mockImplementationOnce(async () => {
      usePdfReviewStore.getState().patch((current) => ({
        changes: current.changes.map((entry) => ({ ...entry, state: "undone" as const })),
      }));
      return done(2);
    });
    mount();
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await user.click(await screen.findByRole("button", { name: "Revert all" }));
    await waitFor(() => expect(announcer.announce).toHaveBeenCalledWith(enAnnotations.review.allReverted));
    expect(announcer.announce).toHaveBeenCalledTimes(1);
    expect(announcer.announce).not.toHaveBeenCalledWith("Reverted 2 changes");
  });

  it("hides every mark while the page shows a build the review hasn't mapped yet", async () => {
    const { views } = mount({ build: "build-2" });
    await waitFor(() => expect(views.at(-1)?.toolbar).not.toBeNull());
    expect(views.at(-1)?.marks).toEqual([]);
    expect(bar()).toBeNull();
  });

  it("leaves mapping to the review, so a window without the viewer maps the same way", async () => {
    const map = vi.spyOn(usePdfReviewStore.getState(), "map").mockResolvedValue(undefined);
    usePdfReviewStore.setState({ session: session({ phase: "waiting" }) });
    const { views } = mount({ build: "build-2" });
    await waitFor(() => expect(views.at(-1)?.toolbar).not.toBeNull());
    expect(map).not.toHaveBeenCalled();
    map.mockRestore();
  });

  it("waits for the page to load before it draws marks or the bar, so a review restored in a new window anchors its bar", async () => {
    const { views, result, host } = mount({ ready: false });
    await waitFor(() => expect(views.at(-1)?.toolbar).not.toBeNull());
    expect(views.at(-1)?.marks).toEqual([]);
    expect(bar()).toBeNull();
    result.rerender(host({ outline: false, notes: false, ready: true }));
    await waitFor(() => expect(views.at(-1)?.marks.length).toBeGreaterThan(0));
    await waitFor(() => expect(bar()).not.toBeNull());
  });

  it("drives the review from the keyboard, also with focus in the bar, and keeps the step in view", async () => {
    const { root, scroller } = mount({ height: 300 });
    await screen.findByRole("heading", { name: "Changes (2)" });
    press(root, "j");
    expect(usePdfReviewStore.getState().session?.activeKey).toBe("b");
    await waitFor(() => expect(scroller.scrollTo).toHaveBeenCalled());
    press(root, "k");
    expect(usePdfReviewStore.getState().session?.activeKey).toBe("a");
    press(root, "a");
    expect(actions.decide).toHaveBeenCalledWith("a", "accept");
    await waitFor(() => expect(announcer.announce).toHaveBeenCalledWith("Change 1 accepted"));
    press(root, "r");
    expect(actions.decide).toHaveBeenCalledWith("a", "revert");
    await waitFor(() => expect(announcer.announce).toHaveBeenCalledWith("Change 1 reverted"));
    press(root, "o");
    expect(usePdfReviewStore.getState().session?.showOriginal).toBe(true);
    press(root, "o");
    expect(usePdfReviewStore.getState().session?.showOriginal).toBe(false);
    press(root, "u");
    expect(actions.undoLastDecision).toHaveBeenCalled();
    await waitFor(() => expect(bar()).not.toBeNull());
    expect(root.contains(bar())).toBe(true);
    const accept = bar()?.querySelector<HTMLButtonElement>('button[aria-label="Accept change 1"]');
    if (!accept) throw new Error("no bar");
    press(accept, "j");
    expect(usePdfReviewStore.getState().session?.activeKey).toBe("b");
    press(root, "n");
    press(root, "x");
    expect(usePdfReviewStore.getState().session?.activeKey).toBe("a");
    press(root, "c");
    await waitFor(() => expect(document.querySelector('textarea[aria-label="Comment on change 1"]')).not.toBeNull());
  });

  it("docks the changes beside the page in a wide preview, and shows the view under Both in a narrow one", async () => {
    const wide = mount({ width: 1200 });
    await waitFor(() => expect(wide.views.at(-1)?.dock).toMatchObject({ fill: false, min: "18rem" }));
    cleanup();
    usePdfReviewStore.setState({ session: session({ id: 10 }) });
    const narrow = mount({ width: 700, height: 300 });
    await waitFor(() => expect(narrow.views.at(-1)?.toolbar).not.toBeNull());
    expect(narrow.views.at(-1)?.dock).toBeNull();
    expect(usePdfReviewStore.getState().session).toMatchObject({ view: "preview", split: true });
    cleanup();
    usePdfReviewStore.setState({ session: session({ id: 11, view: "diff" }) });
    const diff = mount({ width: 700 });
    await waitFor(() => expect(diff.views.at(-1)?.dock).toMatchObject({ fill: true }));
  });

  it("fills the preview with the changes in Diff, keeps the bar off the hidden page and still moves the page to each change", async () => {
    usePdfReviewStore.setState({ session: session({ view: "diff", split: false }) });
    const { views, root, scroller, separator } = mount({ height: 300 });
    const heading = await screen.findByRole("heading", { name: "Changes (2)" });
    await waitFor(() => expect(views.at(-1)?.dock).toMatchObject({ fill: true }));
    expect(heading.closest("aside")).toHaveClass("border-r-0");
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(bar()).toBeNull();
    press(root, "j");
    expect(usePdfReviewStore.getState().session?.activeKey).toBe("b");
    await waitFor(() => expect(scroller.scrollTo).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: /^1 ?p\. 1/u }));
    expect(usePdfReviewStore.getState().session).toMatchObject({ activeKey: "a", view: "diff" });
    expect(bar()).toBeNull();
    const end = screen.getByRole("button", { name: "End review" });
    end.focus();
    fireEvent.keyDown(end, { key: "Escape" });
    expect(document.activeElement).toBe(end);
    expect(separator.isConnected).toBe(true);
  });

  it("chooses a view from the switch, remembers it and goes back to the PDF from the compile log", async () => {
    const view = mount();
    await waitFor(() => expect(view.views.at(-1)?.toolbar).not.toBeNull());
    pickIn(switcher(view.views), "Diff");
    expect(usePdfReviewStore.getState().session).toMatchObject({ view: "diff", split: false });
    expect(localStorage.getItem("oleafly.pdfReview.view")).toBe("diff");
    expect(view.onPickView).toHaveBeenCalledOnce();
    await waitFor(() => expect(view.views.at(-1)?.dock).toMatchObject({ fill: true }));
    act(() => view.views.at(-1)?.toolbar?.showPage());
    expect(usePdfReviewStore.getState().session).toMatchObject({ view: "preview", split: false });
    expect(localStorage.getItem("oleafly.pdfReview.view")).toBe("diff");
  });

  it("keeps the strip under the page through view switches and clicks elsewhere, with feedback in it only in Preview", async () => {
    const view = mount();
    await waitFor(() => expect(bar()).not.toBeNull());
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    expect(view.strip.contains(bar())).toBe(true);
    expect(within(view.strip).queryByRole("button", { name: "Send feedback" })).toBeNull();
    pickIn(switcher(view.views), "Preview");
    await waitFor(() => expect(view.views.at(-1)?.dock).toBeNull());
    expect(bar()).not.toBeNull();
    expect(within(view.strip).getByRole("button", { name: "Send feedback" })).toBeTruthy();
    await user.click(outside);
    expect(bar()).not.toBeNull();
    pickIn(switcher(view.views), "Diff");
    await waitFor(() => expect(view.views.at(-1)?.dock).toMatchObject({ fill: true }));
    expect(bar()).toBeNull();
    pickIn(switcher(view.views), "Both");
    await waitFor(() => expect(view.views.at(-1)?.dock).toMatchObject({ fill: false }));
    expect(bar()).not.toBeNull();
    outside.remove();
  });

  it("moves focus to the switch when a view change hides what had focus, or to the preview without one", async () => {
    const view = mount();
    const chooser = viewSwitch(view.root);
    const end = await screen.findByRole("button", { name: "End review" });
    end.focus();
    act(() => usePdfReviewStore.getState().setView("preview"));
    expect(document.activeElement).toBe(chooser.chosen);
    act(() => usePdfReviewStore.getState().setView("both"));
    await waitFor(() => expect(view.views.at(-1)?.dock).toMatchObject({ fill: false }));
    view.separator.focus();
    act(() => usePdfReviewStore.getState().setView("diff"));
    expect(document.activeElement).toBe(chooser.chosen);
    act(() => usePdfReviewStore.getState().setView("both"));
    const elsewhere = document.createElement("button");
    view.root.append(elsewhere);
    elsewhere.focus();
    act(() => usePdfReviewStore.getState().setView("preview"));
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
    chooser.remove();
    act(() => usePdfReviewStore.getState().setView("both"));
    await screen.findByRole("button", { name: "End review" });
    screen.getByRole("button", { name: "End review" }).focus();
    act(() => usePdfReviewStore.getState().setView("preview"));
    expect(document.activeElement).toBe(view.root);
  });

  it("keeps one side panel open at a time, and the outline or notes put the review on Preview without changing the remembered view", async () => {
    localStorage.setItem("oleafly.pdfReview.view", "preview");
    localStorage.setItem("oleafly.pdfReview.split", "1");
    const view = mount({ outlineOpen: true, notesOpen: true });
    await screen.findByRole("heading", { name: "Changes (2)" });
    expect(view.closeOutline).toHaveBeenCalled();
    expect(view.notes.togglePanel).toHaveBeenCalled();
    view.result.rerender(view.host({ outline: true, notes: false }));
    expect(usePdfReviewStore.getState().session).toMatchObject({ split: true });
    view.result.rerender(view.host({ outline: false, notes: false }));
    view.result.rerender(view.host({ outline: true, notes: false }));
    await waitFor(() => expect(usePdfReviewStore.getState().session).toMatchObject({ view: "preview", split: false }));
    await waitFor(() => expect(view.views.at(-1)?.dock).toBeNull());
    expect(view.views.at(-1)?.toolbar).not.toBeNull();
    expect(localStorage.getItem("oleafly.pdfReview.split")).toBe("1");
  });

  it("can't hide the changes in Zen, where the toolbar is gone", async () => {
    useZenStore.setState({ active: true });
    usePdfReviewStore.setState({ session: session({ view: "preview", split: false }) });
    const view = mount();
    await waitFor(() => expect(view.views.at(-1)?.dock).toMatchObject({ collapsible: false, fill: false }));
    expect(view.views.at(-1)?.toolbar).toBeNull();
  });

  it("moves focus to the page when Escape is pressed in the changes or on their separator, and keeps the bar", async () => {
    const { dock, scroller, separator } = mount();
    const heading = await screen.findByRole("heading", { name: "Changes (2)" });
    await waitFor(() => expect(bar()).not.toBeNull());
    const end = within(heading.closest("aside") as HTMLElement).getByRole("button", { name: "End review" });
    end.focus();
    fireEvent.keyDown(end, { key: "Escape" });
    expect(document.activeElement).toBe(scroller);
    expect(dock.contains(end)).toBe(true);
    separator.focus();
    fireEvent.keyDown(separator, { key: "Escape" });
    expect(document.activeElement).toBe(scroller);
    expect(bar()).not.toBeNull();
    const field = document.createElement("input");
    dock.appendChild(field);
    field.focus();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(document.activeElement).toBe(field);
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

  it.each(["preview", "diff"] as const)("says in the %s view that the review failed, with nothing to decide or apply", async (view) => {
    usePdfReviewStore.setState({
      session: session({
        target: { kind: "task", projectId: "p", taskId: "t", generation: 1 },
        phase: "failed",
        failure: "error",
        changes: [],
        elsewhere: [],
        extraPaths: ["notes.md"],
        view,
        split: false,
      }),
    });
    const { root } = mount();
    expect(await screen.findAllByText("The review couldn't be opened.")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /Apply|Accept|Revert/u })).toBeNull();
    press(root, "a");
    press(root, "r");
    expect(actions.decide).not.toHaveBeenCalled();
  });

  it("leaves the changes alone for letters typed outside the page, the strip and the changes", async () => {
    const view = mount();
    await screen.findByRole("heading", { name: "Changes (2)" });
    const before = usePdfReviewStore.getState().session;
    const header = document.createElement("header");
    const toolbar = document.createElement("div");
    const notes = document.createElement("aside");
    const search = document.createElement("div");
    view.root.prepend(header, toolbar);
    view.container.parentElement?.append(notes);
    view.container.append(search);
    for (const place of [header, toolbar, notes, search]) {
      const button = document.createElement("button");
      place.append(button);
      button.focus();
      for (const key of ["a", "r", "u", "c", "o", "j", "k", "n", "e"]) press(button, key);
    }
    expect(actions.decide).not.toHaveBeenCalled();
    expect(actions.undoLastDecision).not.toHaveBeenCalled();
    expect(usePdfReviewStore.getState().session).toBe(before);
    expect(screen.queryByRole("textbox")).toBeNull();

    view.result.rerender(view.host({ outline: false, notes: false, logs: true }));
    press(view.root, "r");
    press(view.root, "a");
    expect(actions.decide).not.toHaveBeenCalled();
    view.result.rerender(view.host({ outline: false, notes: false }));

    const inPage = document.createElement("button");
    const inStrip = document.createElement("button");
    view.page.append(inPage);
    view.strip.append(inStrip);
    const places = [view.root, view.scroller, inPage, inStrip, view.separator, screen.getByRole("button", { name: "End review" }), viewSwitch(view.root).chosen];
    places.forEach((place, at) => {
      press(place, "a");
      expect(actions.decide).toHaveBeenCalledTimes(at + 1);
    });
  });

  it("selects a change clicked on the page without scrolling", async () => {
    const { page, scroller } = mount();
    await screen.findByRole("heading", { name: "Changes (2)" });
    vi.mocked(scroller.scrollTo).mockClear();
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
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(scroller.scrollTo).not.toHaveBeenCalled();
  });

  it("sends feedback, ends the review and shows other changes from the panel", async () => {
    const { views, scroller } = mount({ height: 300 });
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await user.click(await screen.findByRole("button", { name: "Send feedback" }));
    expect(feedback.sendFeedback).toHaveBeenCalled();
    vi.mocked(scroller.scrollTo).mockClear();
    await user.click(within(screen.getByRole("region", { name: "Also changed elsewhere" })).getByRole("button"));
    expect(scroller.scrollTo).toHaveBeenCalled();
    expect(pdf.pdfClientRect).toHaveBeenCalledWith(expect.objectContaining({ y: 500 }), scroller);
    await user.click(screen.getByRole("button", { name: "End review" }));
    expect(usePdfReviewStore.getState().session).toBeNull();
    await waitFor(() => expect(views.at(-1)).toBeNull());
  });

  it("applies the changes of a task that weren't reverted and shows the task's PDF", async () => {
    usePdfReviewStore.setState({
      session: session({
        target: { kind: "task", projectId: "p", taskId: "t", generation: 2 },
        afterDocument: { bytes: new Uint8Array([1]), identity: "review:t:2" },
        mappedBuild: "review:t:2",
        files: [
          { key: "main.tex", index: 0, path: "main.tex", change: "modified", units: [], before: "", after: "", state: "applied", added: 1, removed: 1 },
        ],
        extraPaths: ["research/r/ledger.tsv"],
        changes: [change("a", { fileKey: "main.tex", state: "proposed" })],
      }),
    });
    const { views } = mount({ build: "review:t:2" });
    await waitFor(() => expect(views.at(-1)?.document?.identity).toBe("review:t:2"));
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await user.click(await screen.findByRole("button", { name: "Apply 1 change and 1 other file" }));
    await waitFor(() => expect(tasks.applyTask).toHaveBeenCalledWith("t", ["main.tex", "research/r/ledger.tsv"], {}));
    await waitFor(() => expect(usePdfReviewStore.getState().session).toBeNull());
  });

  it("saves a comment from the bar", async () => {
    mount();
    await waitFor(() => expect(bar()).not.toBeNull());
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const comment = bar()?.querySelector<HTMLButtonElement>('button[aria-label="Comment on change 1"]');
    if (!comment) throw new Error("no bar");
    await user.click(comment);
    await waitFor(() => expect(document.querySelector('textarea[aria-label="Comment on change 1"]')).not.toBeNull());
    const field = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment on change 1"]');
    if (!field) throw new Error("no comment field");
    await user.type(field, "Too strong");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(actions.commentOn).toHaveBeenCalledWith("a", "Too strong"));
  });

  it("after a remap, reveals the change only if it was in view before, measured on the earlier layout", async () => {
    const map = vi.spyOn(usePdfReviewStore.getState(), "map").mockResolvedValue(undefined);
    const moved = (y: number) =>
      change("a", {
        afterBoxes: [{ page: 1, x: 50, y, width: 300, height: 12 }],
        afterWords: [{ page: 1, x: 60, y: y + 1, width: 40, height: 10 }],
        removedAt: [],
      });
    usePdfReviewStore.setState({ session: session({ changes: [moved(101)], elsewhere: [] }) });
    const visible = mount();
    await waitFor(() => expect(bar()).not.toBeNull());
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    vi.mocked(visible.scroller.scrollTo).mockClear();
    visible.result.rerender(visible.host({ outline: false, notes: false, build: "build-2" }));
    act(() => usePdfReviewStore.getState().patch(() => ({ mappedBuild: "build-2", changes: [moved(2000)] })));
    expect(visible.scroller.scrollTo).toHaveBeenCalled();
    cleanup();
    document.body.innerHTML = "";

    usePdfReviewStore.setState({ session: session({ id: 12, changes: [moved(2000)], elsewhere: [] }) });
    const hidden = mount();
    await screen.findByRole("heading", { name: "Changes (1)" });
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    vi.mocked(hidden.scroller.scrollTo).mockClear();
    hidden.result.rerender(hidden.host({ outline: false, notes: false, build: "build-2" }));
    act(() => usePdfReviewStore.getState().patch(() => ({ mappedBuild: "build-2", changes: [moved(760)] })));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(hidden.scroller.scrollTo).not.toHaveBeenCalled();
    map.mockRestore();
  });

  it("doesn't scroll on a later remap after a step that went nowhere", async () => {
    const map = vi.spyOn(usePdfReviewStore.getState(), "map").mockResolvedValue(undefined);
    usePdfReviewStore.setState({
      session: session({
        changes: [change("a", { y: 2000, afterBoxes: [{ page: 1, x: 50, y: 2000, width: 300, height: 12 }], afterWords: [], removedAt: [] })],
        elsewhere: [],
        decisions: { a: "accept" },
      }),
    });
    const view = mount();
    await screen.findByRole("heading", { name: "Changes (1)" });
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    vi.mocked(view.scroller.scrollTo).mockClear();
    press(view.root, "n");
    expect(usePdfReviewStore.getState().session?.activeKey).toBe("a");
    view.result.rerender(view.host({ outline: false, notes: false, build: "build-2" }));
    act(() =>
      usePdfReviewStore.getState().patch((current) => ({
        mappedBuild: "build-2",
        changes: current.changes.map((entry) => ({ ...entry, afterBoxes: [{ page: 1, x: 50, y: 1900, width: 300, height: 12 }] })),
      })),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(view.scroller.scrollTo).not.toHaveBeenCalled();
    map.mockRestore();
  });

  it("reveals the active change again when its row is clicked", async () => {
    usePdfReviewStore.setState({
      session: session({
        changes: [change("a", { y: 2000, afterBoxes: [{ page: 1, x: 50, y: 2000, width: 300, height: 12 }], afterWords: [], removedAt: [] })],
        elsewhere: [],
      }),
    });
    const view = mount();
    await screen.findByRole("heading", { name: "Changes (1)" });
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    vi.mocked(view.scroller.scrollTo).mockClear();
    fireEvent.click(screen.getByRole("button", { name: /^1 ?p\. 1/u }));
    expect(view.scroller.scrollTo).toHaveBeenCalled();
  });

  it("announces once that every change is reverted, after the PDF is updated, only when the review reverted the last one", async () => {
    const only = [change("a", { afterBoxes: [{ page: 1, x: 50, y: 100, width: 300, height: 12 }] })];
    usePdfReviewStore.setState({ session: session({ changes: only, elsewhere: [] }) });
    const view = mount();
    await waitFor(() => expect(bar()).not.toBeNull());
    act(() =>
      usePdfReviewStore.getState().patch((current) => ({
        updating: true,
        changes: current.changes.map((entry) => ({ ...entry, state: "undone" as const })),
      })),
    );
    act(() => usePdfReviewStore.getState().patch(() => ({ updating: false })));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(screen.getByText("Every change from this turn is reverted, so the page shows the text from before the turn.")).toBeTruthy();
    expect(announcer.announce).not.toHaveBeenCalled();
    view.result.unmount();
    document.body.innerHTML = "";

    usePdfReviewStore.setState({ session: session({ id: 13, changes: only, elsewhere: [] }) });
    actions.decide.mockImplementationOnce(async () => {
      usePdfReviewStore.getState().patch((current) => ({
        updating: true,
        changes: current.changes.map((entry) => ({ ...entry, state: "undone" as const })),
      }));
      return done(true);
    });
    const own = mount();
    await waitFor(() => expect(bar()).not.toBeNull());
    press(own.root, "r");
    await waitFor(() => expect(announcer.announce).toHaveBeenCalledWith("Change 1 reverted"));
    expect(screen.queryByText(/Every change from this turn is reverted/u)).toBeNull();
    act(() => usePdfReviewStore.getState().patch(() => ({ updating: false })));
    await waitFor(() =>
      expect(announcer.announce).toHaveBeenLastCalledWith(
        "Every change from this turn is reverted, so the page shows the text from before the turn.",
      ),
    );
    act(() => usePdfReviewStore.getState().patch(() => ({ elsewhereState: "idle" })));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(announcer.announce).toHaveBeenCalledTimes(2);
  });

  it("says once that every change of a task is reverted when its last change is reverted", async () => {
    const taskSession = session({
      target: { kind: "task", projectId: "p", taskId: "t", generation: 2 },
      afterDocument: { bytes: new Uint8Array([1]), identity: "review:t:2" },
      mappedBuild: "review:t:2",
      changes: [change("a", { state: "proposed" })],
      elsewhere: [],
    });
    usePdfReviewStore.setState({ session: taskSession });
    actions.decide.mockImplementationOnce(async () => {
      usePdfReviewStore.getState().patch(() => ({ decisions: { a: "revert" } }));
      return done(true);
    });
    const view = mount({ build: "review:t:2" });
    await waitFor(() => expect(bar()).not.toBeNull());
    press(view.root, "r");
    await waitFor(() => expect(announcer.announce).toHaveBeenCalledWith("Every change is reverted, so there's nothing to apply."));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(announcer.announce).toHaveBeenCalledOnce();
  });

  it("doesn't announce a card's Revert all after U took back a revert the card had already put back", async () => {
    const only = [change("a", { afterBoxes: [{ page: 1, x: 50, y: 100, width: 300, height: 12 }] })];
    usePdfReviewStore.setState({
      session: session({
        changes: only,
        elsewhere: [],
        decisions: { a: "revert" },
        history: [{ key: "a", previous: null, next: "revert" }],
      }),
    });
    actions.undoLastDecision.mockImplementationOnce(async () => {
      usePdfReviewStore.getState().patch(() => ({ decisions: {}, history: [] }));
      return done(true);
    });
    const view = mount();
    await waitFor(() => expect(bar()).not.toBeNull());
    press(view.root, "u");
    await waitFor(() => expect(usePdfReviewStore.getState().session?.history).toEqual([]));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    act(() =>
      usePdfReviewStore.getState().patch((current) => ({
        updating: true,
        changes: current.changes.map((entry) => ({ ...entry, state: "undone" as const })),
      })),
    );
    act(() => usePdfReviewStore.getState().patch(() => ({ updating: false })));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(screen.getByText("Every change from this turn is reverted, so the page shows the text from before the turn.")).toBeTruthy();
    expect(announcer.announce).not.toHaveBeenCalled();
  });

  it("says once that every change of a task is reverted when U takes back the accept of the last one", async () => {
    usePdfReviewStore.setState({
      session: session({
        target: { kind: "task", projectId: "p", taskId: "t", generation: 2 },
        afterDocument: { bytes: new Uint8Array([1]), identity: "review:t:2" },
        mappedBuild: "review:t:2",
        changes: [change("a", { state: "proposed" })],
        elsewhere: [],
        decisions: { a: "accept" },
        history: [{ key: "a", previous: "revert", next: "accept" }],
      }),
    });
    actions.undoLastDecision.mockImplementationOnce(async () => {
      usePdfReviewStore.getState().patch(() => ({ decisions: { a: "revert" }, history: [] }));
      return done(true);
    });
    const view = mount({ build: "review:t:2" });
    await waitFor(() => expect(bar()).not.toBeNull());
    press(view.root, "u");
    await waitFor(() => expect(announcer.announce).toHaveBeenCalledWith("Every change is reverted, so there's nothing to apply."));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(announcer.announce).toHaveBeenCalledOnce();
  });

  it("announces once, after the PDF is updated, when U puts the last change back to the text before the turn", async () => {
    usePdfReviewStore.setState({
      session: session({
        changes: [change("a", { afterBoxes: [{ page: 1, x: 50, y: 100, width: 300, height: 12 }] })],
        elsewhere: [],
        decisions: { a: "accept" },
        history: [{ key: "a", previous: "revert", next: "accept" }],
      }),
    });
    actions.undoLastDecision.mockImplementationOnce(async () => {
      useTurnReviewStore.setState((state) => ({ reviews: { ...state.reviews, s: { ...EMPTY_TURN_REVIEW, revision: 1 } } }));
      usePdfReviewStore.getState().patch((current) => ({
        updating: true,
        decisions: { a: "revert" },
        history: [],
        changes: current.changes.map((entry) => ({ ...entry, state: "undone" as const })),
      }));
      return done(true);
    });
    const view = mount();
    await waitFor(() => expect(bar()).not.toBeNull());
    press(view.root, "u");
    await waitFor(() => expect(usePdfReviewStore.getState().session?.history).toEqual([]));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(announcer.announce).not.toHaveBeenCalled();
    act(() => usePdfReviewStore.getState().patch(() => ({ updating: false })));
    await waitFor(() =>
      expect(announcer.announce).toHaveBeenCalledWith(
        "Every change from this turn is reverted, so the page shows the text from before the turn.",
      ),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(announcer.announce).toHaveBeenCalledOnce();
  });

  it("enlarges the original and puts focus back on it when the view closes", async () => {
    usePdfReviewStore.setState({
      session: session({
        showOriginal: true,
        changes: [change("a", { beforeBoxes: [{ page: 1, x: 50, y: 100, width: 300, height: 12 }] })],
      }),
    });
    mount();
    await waitFor(() => expect(bar()).not.toBeNull());
    const enlarge = bar()?.querySelector<HTMLButtonElement>('button[aria-label="Enlarge the original and revised text"]');
    if (!enlarge) throw new Error("no original");
    fireEvent.click(enlarge);
    const dialog = await screen.findByRole("dialog", { name: "Change 1, original and revised" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Change 1, original and revised" })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(enlarge));
  });
});
