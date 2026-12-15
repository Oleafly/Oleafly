// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAvailableWidth } from "./toolbar-overflow";

type Space = Omit<ReturnType<typeof useAvailableWidth>, "containerRef">;

function Probe({ onSpace }: Readonly<{ onSpace: (space: Space) => void }>) {
  const { containerRef, ...space } = useAvailableWidth({ centered: true });
  onSpace(space);
  return (
    <div data-row="">
      <div data-slot="" ref={containerRef} />
    </div>
  );
}

function rect(left: number, right: number): DOMRect {
  return { left, right, width: right - left, top: 0, bottom: 30, height: 30, x: left, y: 0, toJSON: () => ({}) };
}

function geometry(slotWidth: number) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.hasAttribute("data-row")) return rect(0, 1000);
    if (this.hasAttribute("data-slot")) return rect(260, 960);
    return rect(0, 0);
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute("data-slot") ? slotWidth : 0;
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useAvailableWidth centred in its row", () => {
  it("keeps the same room on both sides and pads the slot to centre on the row", () => {
    geometry(700);
    const spaces: Space[] = [];
    render(<Probe onSpace={(space) => spaces.push(space)} />);
    expect(spaces.at(-1)).toEqual({ availableWidth: 480, fullWidth: 700, insetLeft: 0, insetRight: 220 });
  });

  it("falls back to the slot's own width when nothing is laid out", () => {
    geometry(0);
    const spaces: Space[] = [];
    render(<Probe onSpace={(space) => spaces.push(space)} />);
    expect(spaces.at(-1)).toEqual({ availableWidth: 0, fullWidth: 0, insetLeft: 0, insetRight: 0 });
  });
});
