// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const shown = vi.hoisted(() => ({
  pageBox: vi.fn((): { width: number; height: number } | null => ({ width: 600, height: 800 })),
  renderClip: vi.fn(async () => true),
}));
vi.mock("@/components/pdf/pdfController", () => ({ pdfPageBox: shown.pageBox, renderPdfClip: shown.renderClip }));

import type { ReviewChange } from "@/features/pdf-review/model";
import { loadNamespace } from "@/i18n";
import { cropArea, PdfClip, type PdfClipSource } from "./PdfClip";
import { PdfOriginalCrop } from "./PdfOriginalCrop";
import { PdfReviewBar, ReviewDecisions } from "./PdfReviewBar";
import { PdfReviewCompare } from "./PdfReviewCompare";
import { PdfReviewMarkers } from "./PdfReviewMarkers";

function button(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (element) => element.getAttribute("aria-label") === label,
  );
  if (!found) throw new Error(`no button labelled ${label}`);
  return found;
}

function texts(): string[] {
  return [...document.querySelectorAll<HTMLButtonElement>("button")].map((element) => element.textContent ?? "");
}

function textButton(text: string): HTMLButtonElement {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find((element) => element.textContent === text);
  if (!found) throw new Error(`no button reading ${text}`);
  return found;
}

function change(overrides: Partial<ReviewChange> = {}): ReviewChange {
  return {
    key: "a",
    number: 2,
    fileKey: "0",
    fileIndex: 0,
    path: "main.tex",
    unitIds: ["a"],
    whole: null,
    afterLines: [1, 1],
    beforeLines: [1, 1],
    afterBoxes: [{ page: 1, x: 100, y: 300, width: 300, height: 12 }],
    beforeBoxes: [{ page: 1, x: 100, y: 200, width: 300, height: 12 }],
    afterWords: [{ page: 1, x: 160, y: 301, width: 50, height: 10 }],
    beforeWords: [{ page: 1, x: 150, y: 201, width: 40, height: 10 }],
    removedAt: [],
    addedText: "",
    removedText: "",
    beforeSource: "",
    afterSource: "",
    state: "applied",
    noWordDifference: false,
    page: 1,
    y: 200,
    ...overrides,
  };
}

function source(renderClip = vi.fn(async () => true)): PdfClipSource & { renderClip: typeof renderClip } {
  return { pageSize: async () => ({ width: 600, height: 800 }), renderClip };
}

function stubSize(name: "clientWidth" | "scrollWidth", size: (element: HTMLElement) => number) {
  const own = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name);
  Object.defineProperty(HTMLElement.prototype, name, {
    configurable: true,
    get(this: HTMLElement) {
      return size(this);
    },
  });
  return () => {
    if (own) Object.defineProperty(HTMLElement.prototype, name, own);
    else Reflect.deleteProperty(HTMLElement.prototype, name);
  };
}

beforeAll(async () => {
  await loadNamespace("annotations");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  shown.renderClip.mockClear();
  shown.pageBox.mockClear();
});

describe("cropArea", () => {
  it("pads the boxes on the first page and keeps them on the page", () => {
    expect(cropArea([], null)).toBeNull();
    const rect = cropArea(
      [
        { page: 2, x: 2, y: 3, width: 10, height: 10 },
        { page: 2, x: 590, y: 20, width: 20, height: 10 },
        { page: 3, x: 0, y: 0, width: 1, height: 1 },
      ],
      { width: 600, height: 800 },
    );
    expect(rect).toEqual({ page: 2, x: 0, y: 1, width: 600, height: 31 });
  });
});

describe("PdfOriginalCrop", () => {
  it("draws the original beside the revised text at the page's zoom when both fit, with the changed words marked, and enlarges on click", async () => {
    const original = source();
    const onEnlarge = vi.fn();
    const { container } = render(
      <PdfOriginalCrop change={change()} source={original} scale={1.5} maxWidth={2000} maxHeight={300} onEnlarge={onEnlarge} />,
    );
    await waitFor(() => expect(original.renderClip).toHaveBeenCalled());
    const [page, rect, , scale] = original.renderClip.mock.calls[0] as unknown as [number, { x: number; width: number }, unknown, number];
    expect(page).toBe(1);
    expect(rect.x).toBe(92);
    expect(scale).toBe(1.5);
    await waitFor(() => expect(container.querySelectorAll('[data-clip-mark="removed"]')).toHaveLength(1));
    const struck = container.querySelector('[data-clip-mark="removed"]');
    expect(struck?.className).toContain("bg-diff-delete-strong/55");
    expect(struck?.className).toContain("before:h-[1.5px]");
    const figure = screen.getByRole("figure", { name: "Original text of change 2" });
    expect(within(figure).getByText("Original")).toBeTruthy();
    expect(within(figure).getByText("Revised")).toBeTruthy();
    await waitFor(() => expect(container.querySelectorAll('[data-clip-mark="added"]')).toHaveLength(1));
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await user.click(button("Enlarge the original and revised text"));
    expect(onEnlarge).toHaveBeenCalled();
  });

  it("shrinks to fit a narrow preview, caps its height and keeps its final size while it draws", async () => {
    let finish: (ok: boolean) => void = () => {};
    const renderClip = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
    const original = source(renderClip as never);
    const { container } = render(
      <PdfOriginalCrop change={change()} source={original} scale={1.5} maxWidth={158} maxHeight={120} onEnlarge={vi.fn()} />,
    );
    await waitFor(() => expect(renderClip).toHaveBeenCalled());
    expect((renderClip.mock.calls[0] as unknown as [number, unknown, unknown, number])[3]).toBeCloseTo(0.5);
    expect(screen.getByText("Original")).toBeTruthy();
    expect(screen.queryByText("Revised")).toBeNull();
    const clip = container.querySelector<HTMLElement>("[data-pdf-clip]");
    expect(clip?.style.width).toBe("158px");
    expect(clip?.querySelector(".animate-pulse")).not.toBeNull();
    const scroll = clip?.parentElement;
    expect(scroll?.style.maxHeight).toBe("120px");
    expect(scroll).toHaveClass("overflow-y-auto", "overscroll-contain");
    await act(async () => finish(true));
    expect(clip?.querySelector(".animate-pulse")).toBeNull();
  });

  it("draws again 150ms after the zoom changes and stretches the old picture until then", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const original = source();
    const shownChange = change();
    const crop = (scale: number) => (
      <PdfOriginalCrop change={shownChange} source={original} scale={scale} maxWidth={2000} maxHeight={400} onEnlarge={vi.fn()} />
    );
    const { container, rerender } = render(crop(1));
    await vi.waitFor(() => expect(original.renderClip).toHaveBeenCalledOnce());
    rerender(crop(2));
    expect(container.querySelector<HTMLElement>("[data-pdf-clip]")?.style.width).toBe("632px");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(original.renderClip).toHaveBeenCalledOnce();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60);
    });
    expect(original.renderClip).toHaveBeenCalledTimes(2);
    expect((original.renderClip.mock.calls[1] as unknown as [number, unknown, unknown, number])[3]).toBe(2);
  });

  it("says when there is no original version", async () => {
    render(<PdfOriginalCrop change={change()} source={null} scale={1} maxWidth={400} maxHeight={300} onEnlarge={vi.fn()} />);
    expect(await screen.findByText("The original version of this passage isn't available.")).toBeTruthy();
    cleanup();
    const failing = { pageSize: async () => null, renderClip: vi.fn(async () => false) };
    render(
      <PdfOriginalCrop
        change={change({ beforeBoxes: [], beforeWords: [] })}
        source={failing}
        scale={1}
        maxWidth={400}
        maxHeight={300}
        onEnlarge={vi.fn()}
      />,
    );
    expect(await screen.findByText("The original version of this passage isn't available.")).toBeTruthy();
  });
});

describe("PdfReviewCompare", () => {
  function wide() {
    return stubSize("clientWidth", () => 900);
  }

  it("draws the revised passage from the PDF on screen and the original from the earlier one", async () => {
    const restore = wide();
    try {
      const original = source();
      const onCloseAutoFocus = vi.fn((event: Event) => event.preventDefault());
      const onOpenChange = vi.fn();
      render(
        <PdfReviewCompare change={change()} original={original} open onOpenChange={onOpenChange} onCloseAutoFocus={onCloseAutoFocus} />,
      );
      const dialog = await screen.findByRole("dialog", { name: "Change 2, original and revised" });
      expect(dialog).toHaveAttribute("data-pdf-review-compare");
      expect(within(dialog).getByText("Original")).toBeTruthy();
      expect(within(dialog).getByText("Revised")).toBeTruthy();
      await waitFor(() => expect(shown.renderClip).toHaveBeenCalled());
      await waitFor(() => expect(original.renderClip).toHaveBeenCalled());
      expect(shown.pageBox).toHaveBeenCalledWith(1);
      await waitFor(() => expect(dialog.querySelectorAll('[data-clip-mark="added"]')).toHaveLength(1));
      expect(dialog.querySelector('[data-clip-mark="added"]')?.className).toContain("after:h-[1.5px]");
      fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
      expect(onOpenChange).toHaveBeenCalledWith(false);
    } finally {
      restore();
    }
  });

  it("says when the revised passage can't be drawn", async () => {
    const restore = wide();
    try {
      shown.pageBox.mockReturnValueOnce(null);
      render(<PdfReviewCompare change={change()} original={null} open onOpenChange={vi.fn()} onCloseAutoFocus={vi.fn()} />);
      expect(await screen.findByText("The revised passage isn't on the PDF.")).toBeTruthy();
    } finally {
      restore();
    }
  });

  it("draws the revised passage around its words when SyncTeX placed no line for it", async () => {
    const restore = wide();
    try {
      render(<PdfReviewCompare change={change({ afterBoxes: [] })} original={null} open onOpenChange={vi.fn()} onCloseAutoFocus={vi.fn()} />);
      await waitFor(() => expect(shown.renderClip).toHaveBeenCalled());
      expect(shown.renderClip).toHaveBeenCalledWith(
        1,
        { page: 1, x: 152, y: 299, width: 66, height: 14 },
        expect.any(HTMLCanvasElement),
        expect.any(Number),
        expect.any(Number),
      );
    } finally {
      restore();
    }
  });
});

function handlers() {
  return {
    onAccept: vi.fn(),
    onRevert: vi.fn(),
    onComment: vi.fn(),
    onToggleOriginal: vi.fn(),
    onStep: vi.fn(),
  };
}

function bar(props: Partial<Parameters<typeof PdfReviewBar>[0]> = {}) {
  const calls = handlers();
  const view = render(
    <PdfReviewBar
      width={1000}
      footer={null}
      change={change()}
      total={5}
      decision={null}
      busy={false}
      pressing={null}
      showOriginal={false}
      original={() => <p>{"earlier"}</p>}
      composer={null}
      {...calls}
      {...props}
    />,
  );
  return { ...calls, view };
}

describe("PdfReviewBar", () => {
  it("puts text on every button and runs each action", async () => {
    const calls = bar();
    expect(texts()).toEqual(["Accept", "Revert", "Comment", "Original", "Previous", "Next"]);
    expect(screen.getByText("2 of 5")).toBeTruthy();
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await user.click(button("Accept change 2"));
    await user.click(button("Revert change 2"));
    await user.click(button("Comment on change 2"));
    await user.click(textButton("Next"));
    await user.click(textButton("Previous"));
    await user.click(button("Show the original of change 2"));
    expect(calls.onAccept).toHaveBeenCalled();
    expect(calls.onRevert).toHaveBeenCalled();
    expect(calls.onComment).toHaveBeenCalled();
    expect(calls.onStep.mock.calls).toEqual([[1], [-1]]);
    expect(calls.onToggleOriginal).toHaveBeenCalled();
    expect(screen.queryByText("earlier")).toBeNull();
  });

  it("folds the navigation first and then Original into More, but never the decisions", async () => {
    const calls = bar({ width: 30 * 16 - 32 });
    expect(texts()).toEqual(["Accept", "Revert", "Comment", "Original", ""]);
    cleanup();
    bar({ width: 20 * 16 - 32 });
    expect(texts()).toEqual(["Accept", "Revert", "Comment", ""]);
    cleanup();
    const narrow = bar({ width: 120 });
    expect(texts()).toEqual(["Accept", "Revert", "Comment", ""]);
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await user.click(button("More review actions"));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitemcheckbox").map((item) => item.textContent)).toEqual(["OriginalO"]);
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["PreviousK", "NextJ"]);
    await user.click(within(menu).getByRole("menuitem", { name: /Next/u }));
    await user.click(button("More review actions"));
    await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: /Previous/u }));
    expect(narrow.onStep.mock.calls).toEqual([[1], [-1]]);
    expect(calls.onStep).not.toHaveBeenCalled();
  });

  it("folds more into More when the labels turn out wider than they were measured", () => {
    const row = (element: HTMLElement) => element.tagName === "DIV" && element.classList.contains("whitespace-nowrap");
    const restoreScroll = stubSize("scrollWidth", (element) => (row(element) ? 400 : 0));
    const restoreClient = stubSize("clientWidth", (element) => (row(element) ? 300 : 0));
    try {
      bar();
      expect(texts()).toEqual(["Accept", "Revert", "Comment", ""]);
    } finally {
      restoreScroll();
      restoreClient();
    }
  });

  it("names a revert as done and leaves Original out when there is no earlier version", () => {
    bar({ decision: "revert", original: null });
    expect(texts()).toEqual(["Accept", "Reverted", "Comment", "Previous", "Next"]);
    expect(button("Revert change 2")).toHaveAttribute("aria-pressed", "true");
    expect(button("Accept change 2")).toHaveAttribute("aria-pressed", "false");
  });

  it("is a strip named for its change, under the page rather than over it, and shows nothing without a change or feedback", () => {
    bar();
    const strip = screen.getByRole("region", { name: "Change 2" });
    expect(strip).toHaveAttribute("data-testid", "pdf-review-bar");
    expect(strip).toHaveClass("shrink-0", "border-t");
    expect(screen.queryByRole("dialog")).toBeNull();
    cleanup();
    const { container } = render(
      <PdfReviewBar
        width={600}
        footer={null}
        change={null}
        total={5}
        decision={null}
        busy={false}
        pressing={null}
        showOriginal={false}
        original={null}
        composer={null}
        {...handlers()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("carries the feedback and apply actions under the decisions, so the Preview view can finish the review too", () => {
    bar({ footer: <button type="button">{"Send feedback"}</button> });
    const strip = screen.getByRole("region", { name: "Change 2" });
    expect(within(strip).getByRole("button", { name: "Send feedback" })).toBeTruthy();
    cleanup();
    render(
      <PdfReviewBar
        width={600}
        footer={<button type="button">{"Apply 2 changes"}</button>}
        change={null}
        total={5}
        decision={null}
        busy={false}
        pressing={null}
        showOriginal={false}
        original={null}
        composer={null}
        {...handlers()}
      />,
    );
    expect(within(screen.getByRole("region", { name: "Feedback" })).getByRole("button", { name: "Apply 2 changes" })).toBeTruthy();
  });

  it("shows the state of a decision, a spinner while it runs and why an edited change can't be reverted", async () => {
    const { view, onRevert } = bar({ decision: "accept", busy: true, pressing: "accept" });
    expect(screen.getByText("Accepted")).toBeTruthy();
    expect(button("Accept change 2")).toHaveAttribute("aria-pressed", "true");
    expect(button("Accept change 2").querySelector(".animate-spin")).not.toBeNull();
    expect(button("Accept change 2")).toBeDisabled();
    expect(button("Revert change 2")).toBeDisabled();
    view.rerender(
      <PdfReviewBar
        width={1000}
        footer={null}
        change={change({ state: "edited" })}
        total={5}
        decision={null}
        busy={false}
        pressing={null}
        showOriginal
        original={() => <p>{"earlier"}</p>}
        composer={<p>{"composer"}</p>}
        {...handlers()}
        onRevert={onRevert}
      />,
    );
    const revert = button("Revert change 2");
    expect(revert).toHaveAttribute("aria-disabled", "true");
    expect(revert).not.toBeDisabled();
    fireEvent.click(revert);
    expect(onRevert).not.toHaveBeenCalled();
    await userEvent.setup({ pointerEventsCheck: 0 }).hover(revert);
    expect(await screen.findByText("Edited after this turn, so it can't be reverted here.")).toBeTruthy();
    expect(screen.getByText("earlier")).toBeTruthy();
    expect(screen.getByText("composer")).toBeTruthy();
    const original = button("Show the original of change 2");
    expect(original).toHaveAttribute("aria-pressed", "true");
    expect(original.querySelector(".lucide-eye")).not.toBeNull();
  });

  it("offers Reapply instead of Accept for a reverted turn change, and Accept again once it is back", async () => {
    const calls = handlers();
    const { rerender } = render(
      <ReviewDecisions change={change()} decision="revert" reapply busy={false} pressing={null} {...calls} />,
    );
    expect(texts()).toEqual(["Reapply", "Reverted", "Comment"]);
    const reapply = button("Reapply change 2");
    expect(reapply).not.toHaveAttribute("aria-pressed");
    await userEvent.setup({ pointerEventsCheck: 0 }).click(reapply);
    expect(calls.onAccept).toHaveBeenCalled();
    rerender(<ReviewDecisions change={change()} decision={null} busy={false} pressing={null} {...calls} />);
    expect(texts()).toEqual(["Accept", "Revert", "Comment"]);
  });

  it("names the decisions after the annotation and offers Reject for an AI finding", async () => {
    const calls = handlers();
    render(
      <ReviewDecisions change={{ number: 7, state: "applied" }} subject="annotation" decision={null} busy={false} pressing={null} {...calls} />,
    );
    expect(texts()).toEqual(["Accept", "Reject", "Comment"]);
    await userEvent.setup({ pointerEventsCheck: 0 }).click(button("Reject annotation 7"));
    expect(calls.onRevert).toHaveBeenCalled();
    expect(button("Accept annotation 7")).toBeTruthy();
    expect(button("Comment on annotation 7")).toBeTruthy();
  });

  it("shows the original passage inside the strip while it is open", () => {
    bar({ showOriginal: true });
    expect(within(screen.getByRole("region", { name: "Change 2" })).getByText("earlier")).toBeTruthy();
  });

  it("leads with where the change sits in the review", () => {
    bar();
    const lead = screen.getByText("2 of 5");
    expect(lead.closest("button")).toBeNull();
    expect(lead.compareDocumentPosition(button("Accept change 2")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("sits in the preview, so keys typed in it reach the review", () => {
    const preview = document.createElement("div");
    document.body.append(preview);
    const onKey = vi.fn();
    preview.addEventListener("keydown", onKey);
    render(
      <PdfReviewBar
        width={1000}
        footer={null}
        change={change()}
        total={5}
        decision={null}
        busy={false}
        pressing={null}
        showOriginal={false}
        original={null}
        composer={null}
        {...handlers()}
      />,
      { container: preview },
    );
    fireEvent.keyDown(button("Accept change 2"), { key: "j" });
    expect(onKey).toHaveBeenCalledWith(expect.objectContaining({ key: "j" }));
    preview.remove();
  });
});

describe("PdfClip", () => {
  const boxes = [{ page: 1, x: 100, y: 200, width: 300, height: 12 }];

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("draws nothing for a change without boxes", async () => {
    render(<PdfClip source={source()} boxes={[]} marks={[]} tone="added" maxWidth={100} maxScale={1} missing="gone" />);
    expect(await screen.findByText("gone")).toBeTruthy();
  });

  it("draws again at the new pixel ratio when the window moves to another screen", async () => {
    const listeners = new Set<() => void>();
    const matchMedia = vi.fn((_query: string) => ({
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    }));
    const moveTo = (ratio: number) => {
      vi.stubGlobal("devicePixelRatio", ratio);
      act(() => {
        for (const listener of [...listeners]) listener();
      });
    };
    vi.stubGlobal("matchMedia", matchMedia);
    vi.stubGlobal("devicePixelRatio", 0);
    const renderClip = vi.fn(async (..._args: unknown[]) => true);
    const ratioDrawn = () => renderClip.mock.calls.at(-1)?.[4];
    const { unmount } = render(
      <PdfClip source={{ pageSize: async () => ({ width: 600, height: 800 }), renderClip }} boxes={boxes} marks={[]} tone="added" maxWidth={400} maxScale={1} missing="gone" />,
    );
    await waitFor(() => expect(ratioDrawn()).toBe(1));
    expect(matchMedia).toHaveBeenLastCalledWith("(resolution: 1dppx)");
    moveTo(2);
    await waitFor(() => expect(ratioDrawn()).toBe(2));
    expect(matchMedia).toHaveBeenLastCalledWith("(resolution: 2dppx)");
    expect(listeners.size).toBe(1);
    moveTo(0);
    await waitFor(() => expect(ratioDrawn()).toBe(1));
    unmount();
    expect(listeners.size).toBe(0);
  });

  it("says the passage is missing when its page or its picture can't be read", async () => {
    const unreadable = { pageSize: vi.fn(async () => Promise.reject(new Error("page gone"))), renderClip: vi.fn(async () => true) };
    render(<PdfClip source={unreadable} boxes={boxes} marks={[]} tone="added" maxWidth={400} maxScale={1} missing="gone" />);
    expect(await screen.findByText("gone")).toBeTruthy();
    expect(unreadable.renderClip).not.toHaveBeenCalled();
    for (const renderClip of [vi.fn(async () => Promise.reject(new Error("cancelled"))), vi.fn(async () => false)]) {
      cleanup();
      render(
        <PdfClip source={{ pageSize: async () => ({ width: 600, height: 800 }), renderClip }} boxes={boxes} marks={[]} tone="added" maxWidth={400} maxScale={1} missing="gone" />,
      );
      expect(await screen.findByText("gone")).toBeTruthy();
      expect(renderClip).toHaveBeenCalledOnce();
    }
  });
});

describe("PdfReviewMarkers", () => {
  it("places a tick for each change along the scroll height", async () => {
    const scroller = document.createElement("div");
    const content = document.createElement("div");
    const page = document.createElement("div");
    page.dataset.page = "2";
    content.appendChild(page);
    scroller.appendChild(content);
    Object.defineProperty(scroller, "scrollHeight", { value: 2000 });
    Object.defineProperty(page, "offsetTop", { value: 1000 });
    Object.defineProperty(page, "offsetHeight", { value: 800 });
    const ref = { current: scroller };
    const { container } = render(
      <PdfReviewMarkers
        scrollerRef={ref}
        markers={[
          { key: "a", page: 2, y: 400, active: true, elsewhere: false },
          { key: "b", page: 2, y: 0, active: false, elsewhere: true },
          { key: "gone", page: 9, y: 0, active: false, elsewhere: false },
        ]}
      />,
    );
    await waitFor(() => expect(container.querySelectorAll("span")).toHaveLength(2));
    const [first, second] = container.querySelectorAll<HTMLSpanElement>("span");
    expect(first.style.top).toBe("calc(70% - 1px)");
    expect(second.style.top).toBe("calc(50% - 1px)");
  });

  it("renders nothing without a scroller", () => {
    const { container } = render(<PdfReviewMarkers scrollerRef={{ current: null }} markers={[]} />);
    expect(container.innerHTML).toBe("");
  });
});
