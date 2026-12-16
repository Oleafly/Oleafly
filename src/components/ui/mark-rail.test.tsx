// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarkRail } from "./mark-rail";

const PITCH = 10;
const VIEW = 200;
const TITLE = "Outline";

let scrolled: ScrollToOptions[] = [];

function Rail({ count, current }: Readonly<{ count: number; current: number }>) {
  return (
    <MarkRail
      label={TITLE}
      edge="right"
      marks={Array.from({ length: count }, (_, index) => ({ key: index, label: `Part ${index}` }))}
      current={current}
      width={() => 1}
      preview={(mark) => ({ title: `Part ${mark}` })}
      onSelect={() => undefined}
    />
  );
}

const marks = () => [...document.querySelectorAll<HTMLElement>("[data-rail-mark]")];
const list = () => screen.getByTestId("rail-marks");
const more = (side: "above" | "below") => screen.queryByTestId(`rail-more-${side}`);

beforeEach(() => {
  scrolled = [];
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(VIEW);
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => marks().length * PITCH);
  HTMLElement.prototype.scrollBy = function scrollBy(options?: ScrollToOptions | number) {
    scrolled.push(options as ScrollToOptions);
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollBy");
});

function scrollTo(top: number) {
  act(() => {
    list().scrollTop = top;
    fireEvent.scroll(list());
  });
}

describe("MarkRail", () => {
  it("has no arrows while every mark fits", () => {
    render(<Rail count={20} current={0} />);
    expect(more("above")).toBeNull();
    expect(more("below")).toBeNull();
  });

  it("shows an arrow only on the side that has more marks, and scrolls that way", () => {
    render(<Rail count={100} current={0} />);
    expect(more("above")).toHaveClass("invisible");
    expect(more("below")).not.toHaveClass("invisible");

    fireEvent.click(more("below") as HTMLElement);
    expect(scrolled.at(-1)?.top).toBeGreaterThan(0);

    scrollTo(400);
    expect(more("above")).not.toHaveClass("invisible");
    fireEvent.click(more("above") as HTMLElement);
    expect(scrolled.at(-1)?.top).toBeLessThan(0);

    scrollTo(800);
    expect(more("below")).toHaveClass("invisible");
  });

  it("keeps the place being read in the middle, except while the pointer is on the rail", () => {
    const { rerender } = render(<Rail count={100} current={0} />);
    rerender(<Rail count={100} current={50} />);
    expect(list().scrollTop).toBe(50.5 * PITCH - VIEW / 2);

    const rail = screen.getByRole("toolbar");
    fireEvent.mouseEnter(rail);
    rerender(<Rail count={100} current={60} />);
    expect(list().scrollTop).toBe(50.5 * PITCH - VIEW / 2);
    fireEvent.mouseLeave(rail);
    expect(list().scrollTop).toBe(60.5 * PITCH - VIEW / 2);
  });

  it("opens the card beside the pointed mark wherever the rail is scrolled", () => {
    render(<Rail count={100} current={0} />);
    scrollTo(300);
    fireEvent.mouseEnter(marks()[35]);
    expect(screen.getByTestId("rail-preview")).toHaveTextContent("Part 35");
    expect(screen.getByTestId("rail-preview")).toHaveStyle({ top: `${35.5 * PITCH - 300}px` });
  });
});
