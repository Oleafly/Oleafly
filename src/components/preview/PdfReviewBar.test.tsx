// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const before = vi.hoisted(() => ({ document: null as unknown }));
const pageBox = vi.hoisted(() => vi.fn(() => ({ width: 600, height: 800 })));
vi.mock("@/features/pdf-review/store", () => ({ reviewBeforeDocument: () => before.document }));
vi.mock("@/components/pdf/pdfController", () => ({ pdfPageBox: pageBox }));

import type { ReviewChange } from "@/features/pdf-review/model";
import { loadNamespace } from "@/i18n";
import { cropArea, PdfBeforeCrop } from "./PdfBeforeCrop";
import { PdfReviewBar } from "./PdfReviewBar";
import { PdfReviewMarkers } from "./PdfReviewMarkers";

function button(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (element) => element.getAttribute("aria-label") === label,
  );
  if (!found) throw new Error(`no button labelled ${label}`);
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
    afterBoxes: [],
    beforeBoxes: [{ page: 1, x: 100, y: 200, width: 300, height: 12 }],
    afterWords: [],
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

beforeAll(async () => {
  await loadNamespace("annotations");
});

afterEach(() => {
  cleanup();
  before.document = null;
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
    expect(rect).toEqual({ page: 2, x: 0, y: 2, width: 600, height: 29 });
  });
});

describe("PdfBeforeCrop", () => {
  it("draws the earlier version of the passage with its removed words tinted", async () => {
    const renderClip = vi.fn(async () => true);
    before.document = { pageSize: async () => ({ width: 600, height: 800 }), renderClip };
    const { container } = render(<PdfBeforeCrop change={change()} />);
    await waitFor(() => expect(renderClip).toHaveBeenCalled());
    const [page, rect] = renderClip.mock.calls[0] as unknown as [number, { x: number; width: number }];
    expect(page).toBe(1);
    expect(rect.x).toBe(92);
    await waitFor(() => expect(container.querySelectorAll("span[aria-hidden]")).toHaveLength(1));
    expect(screen.getByRole("figure", { name: "Change 2 before" })).toBeTruthy();
  });

  it("says when there is no earlier version", async () => {
    render(<PdfBeforeCrop change={change()} />);
    expect(await screen.findByText("The earlier version of this passage isn't available.")).toBeTruthy();
    cleanup();
    before.document = { pageSize: async () => null, renderClip: vi.fn(async () => false) };
    render(<PdfBeforeCrop change={change({ beforeBoxes: [], beforeWords: [] })} />);
    expect(await screen.findByText("The earlier version of this passage isn't available.")).toBeTruthy();
  });
});

describe("PdfReviewBar", () => {
  it("keeps, undoes, comments, steps and shows the earlier version", async () => {
    const handlers = {
      onKeep: vi.fn(),
      onUndo: vi.fn(),
      onComment: vi.fn(),
      onToggleBefore: vi.fn(),
      onStep: vi.fn(),
      onDismiss: vi.fn(),
    };
    const anchor = document.createElement("div");
    document.body.appendChild(anchor);
    const { rerender } = render(
      <PdfReviewBar
        anchor={() => new DOMRect(10, 10, 50, 10)}
        contextElement={anchor}
        change={change()}
        total={5}
        decision={null}
        busy={false}
        showBefore={false}
        before={<p>{"earlier"}</p>}
        composer={null}
        {...handlers}
      />,
    );
    expect(screen.getByText("2 of 5")).toBeTruthy();
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await user.click(button("Keep change 2"));
    await user.click(button("Undo change 2"));
    await user.click(button("Comment on change 2"));
    await user.click(button("Next change (J)"));
    await user.click(button("Previous change (K)"));
    await user.click(button("Show before"));
    expect(handlers.onKeep).toHaveBeenCalled();
    expect(handlers.onUndo).toHaveBeenCalled();
    expect(handlers.onComment).toHaveBeenCalled();
    expect(handlers.onStep.mock.calls).toEqual([[1], [-1]]);
    expect(handlers.onToggleBefore).toHaveBeenCalled();
    expect(screen.queryByText("earlier")).toBeNull();
    rerender(
      <PdfReviewBar
        anchor={() => new DOMRect(10, 10, 50, 10)}
        contextElement={anchor}
        change={change({ state: "edited" })}
        total={5}
        decision="keep"
        busy={false}
        showBefore
        before={<p>{"earlier"}</p>}
        composer={<p>{"composer"}</p>}
        {...handlers}
      />,
    );
    expect(screen.getByText("earlier")).toBeTruthy();
    expect(screen.getByText("composer")).toBeTruthy();
    expect(button("Keep change 2").getAttribute("aria-pressed")).toBe("true");
    expect(button("Undo change 2").hasAttribute("disabled")).toBe(true);
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    anchor.remove();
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
