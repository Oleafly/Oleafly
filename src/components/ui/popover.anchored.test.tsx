// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { FROSTED } from "@/lib/utils";
import { AnchoredPopover, sideWithRoom } from "./anchored-popover";

const LABEL = "Comment";
const BODY = "Composer";

async function settle() {
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}

function rect(top: number) {
  return new DOMRect(40, top, 60, 16);
}

describe("AnchoredPopover", () => {
  it("opens without a trigger and measures its anchor", async () => {
    const anchor = vi.fn(() => rect(100));
    render(
      <AnchoredPopover open onOpenChange={vi.fn()} anchor={anchor} ariaLabel={LABEL}>
        {BODY}
      </AnchoredPopover>,
    );
    await settle();

    expect(screen.getByRole("dialog", { name: LABEL })).toHaveTextContent(BODY);
    expect(screen.queryByRole("button")).toBeNull();
    expect(anchor).toHaveBeenCalled();
  });

  it("accepts an object with getBoundingClientRect, such as a Range", async () => {
    const getBoundingClientRect = vi.fn(() => rect(20));
    render(
      <AnchoredPopover open onOpenChange={vi.fn()} anchor={{ getBoundingClientRect }} ariaLabel={LABEL}>
        {BODY}
      </AnchoredPopover>,
    );
    await settle();
    expect(getBoundingClientRect).toHaveBeenCalled();
  });

  it("measures the anchor again when its scroller scrolls", async () => {
    const scroller = document.createElement("div");
    scroller.style.overflow = "auto";
    const inner = document.createElement("div");
    scroller.append(inner);
    document.body.append(scroller);
    let top = 100;
    const anchor = vi.fn(() => rect(top));
    render(
      <AnchoredPopover open onOpenChange={vi.fn()} anchor={anchor} contextElement={inner} ariaLabel={LABEL}>
        {BODY}
      </AnchoredPopover>,
    );
    await settle();
    anchor.mockClear();

    top = 40;
    fireEvent.scroll(scroller);
    await settle();

    expect(anchor).toHaveBeenCalled();
    expect(anchor.mock.results.at(-1)?.value).toEqual(rect(40));
    scroller.remove();
  });

  it("drops the card surface when bare, for content with its own box", async () => {
    const { rerender } = render(
      <AnchoredPopover open onOpenChange={vi.fn()} anchor={() => rect(0)} ariaLabel={LABEL}>
        {BODY}
      </AnchoredPopover>,
    );
    await settle();
    const card = screen.getByRole("dialog", { name: LABEL });
    expect(card).toHaveClass("border", FROSTED, "p-1", "shadow-xl");
    expect(card).not.toHaveAttribute("data-bare");

    rerender(
      <AnchoredPopover open bare onOpenChange={vi.fn()} anchor={() => rect(0)} ariaLabel={LABEL}>
        {BODY}
      </AnchoredPopover>,
    );
    await settle();
    const bare = screen.getByRole("dialog", { name: LABEL });
    expect(bare).toHaveAttribute("data-bare");
    expect(bare).toHaveClass("shadow-xl");
    expect(bare).not.toHaveClass("border", FROSTED, "p-1");
  });

  it("renders into the container it is given instead of the page body", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    render(
      <AnchoredPopover open onOpenChange={vi.fn()} anchor={() => rect(10)} container={container} ariaLabel={LABEL}>
        {BODY}
      </AnchoredPopover>,
    );
    await settle();
    expect(container.contains(screen.getByRole("dialog", { name: LABEL }))).toBe(true);
    container.remove();
  });

  it("keeps the card inside its collision boundary, with room for the 12px collision padding", async () => {
    Object.defineProperties(document.documentElement, {
      clientWidth: { configurable: true, value: 1024 },
      clientHeight: { configurable: true, value: 768 },
    });
    const boundary = document.createElement("section");
    Object.defineProperties(boundary, {
      clientWidth: { configurable: true, value: 300 },
      clientHeight: { configurable: true, value: 500 },
    });
    boundary.getBoundingClientRect = () => new DOMRect(100, 0, 300, 500);
    document.body.append(boundary);
    const available = () =>
      document.querySelector<HTMLElement>("[data-radix-popper-content-wrapper]")?.style.getPropertyValue("--radix-popper-available-width");
    const { rerender } = render(
      <AnchoredPopover open onOpenChange={vi.fn()} anchor={() => new DOMRect(150, 40, 60, 16)} ariaLabel={LABEL}>
        {BODY}
      </AnchoredPopover>,
    );
    await settle();
    expect(available()).toBe("1000px");
    rerender(
      <AnchoredPopover
        open
        onOpenChange={vi.fn()}
        anchor={() => new DOMRect(150, 40, 60, 16)}
        collisionBoundary={boundary}
        ariaLabel={LABEL}
      >
        {BODY}
      </AnchoredPopover>,
    );
    await settle();
    expect(available()).toBe("276px");
    boundary.remove();
    Reflect.deleteProperty(document.documentElement, "clientWidth");
    Reflect.deleteProperty(document.documentElement, "clientHeight");
  });

  it("leaves the open state to its caller", async () => {
    const onOpenChange = vi.fn();
    function Host() {
      const [open, setOpen] = useState(true);
      return (
        <AnchoredPopover
          open={open}
          onOpenChange={(next) => {
            onOpenChange(next);
            setOpen(next);
          }}
          anchor={() => rect(0)}
          ariaLabel={LABEL}
        >
          {BODY}
        </AnchoredPopover>
      );
    }
    render(<Host />);
    await settle();

    fireEvent.keyDown(screen.getByRole("dialog", { name: LABEL }), { key: "Escape" });
    await settle();

    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(screen.queryByRole("dialog", { name: LABEL })).toBeNull();
  });
});

describe("sideWithRoom", () => {
  const bounds = new DOMRect(0, 0, 1000, 700);
  const size = { width: 320, height: 120 };
  const order = ["bottom", "top", "right", "left"] as const;

  it("takes the first side in order that fits the popover beside the anchor", () => {
    expect(sideWithRoom(new DOMRect(100, 100, 300, 100), size, bounds, 6, order)).toBe("bottom");
    expect(sideWithRoom(new DOMRect(100, 520, 300, 100), size, bounds, 6, order)).toBe("top");
    expect(sideWithRoom(new DOMRect(100, 40, 300, 620), size, bounds, 6, order)).toBe("right");
    expect(sideWithRoom(new DOMRect(600, 40, 300, 620), size, bounds, 6, order)).toBe("left");
  });

  it("falls back to the side with the most room when none fits", () => {
    expect(sideWithRoom(new DOMRect(40, 20, 900, 600), size, bounds, 6, order)).toBe("bottom");
    expect(sideWithRoom(new DOMRect(40, 90, 900, 600), size, bounds, 6, order)).toBe("top");
  });
});

describe("AnchoredPopover beside its anchor", () => {
  it("moves to a side that has room for its content", async () => {
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");
    const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    Object.defineProperties(HTMLElement.prototype, {
      offsetWidth: { configurable: true, get: () => 320 },
      offsetHeight: { configurable: true, get: () => 120 },
    });
    try {
      render(
        <AnchoredPopover
          open
          onOpenChange={vi.fn()}
          anchor={() => new DOMRect(40, window.innerHeight - 60, 300, 40)}
          sides={["bottom", "top"]}
          ariaLabel={LABEL}
        >
          {BODY}
        </AnchoredPopover>,
      );
      await settle();
      expect(screen.getByRole("dialog", { name: LABEL })).toHaveAttribute("data-side", "top");
    } finally {
      if (width) Object.defineProperty(HTMLElement.prototype, "offsetWidth", width);
      if (height) Object.defineProperty(HTMLElement.prototype, "offsetHeight", height);
    }
  });
});
