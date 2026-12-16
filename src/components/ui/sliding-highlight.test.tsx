// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SlidingHighlight } from "./sliding-highlight";

const savedWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");

beforeAll(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const [left, top, width, height] = (this.dataset.rect ?? "0 0 0 0").split(" ").map(Number);
    return new DOMRect(left, top, width, height);
  });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return Math.round(this.getBoundingClientRect().width);
    },
  });
});

afterAll(() => {
  vi.restoreAllMocks();
  if (savedWidth) Object.defineProperty(HTMLElement.prototype, "offsetWidth", savedWidth);
});

const pill = (container: HTMLElement) => container.querySelector<HTMLElement>("[data-sliding-highlight]");

describe("SlidingHighlight", () => {
  it("sits under the chosen row, never under a switch that is on", () => {
    const { container } = render(
      <div className="relative" data-rect="100 50 200 80" style={{ width: 200 }}>
        <SlidingHighlight />
        <button type="button" role="switch" aria-checked="true" data-rect="100 54 36 20">
          {"On"}
        </button>
        <button type="button" aria-current="page" data-rect="100 90 200 32">
          {"Fast math"}
        </button>
      </div>,
    );
    expect(pill(container)).toHaveStyle({ left: "0px", top: "40px", width: "200px", height: "32px", opacity: "1" });
  });

  it("keeps fractions of a pixel, and measures from inside the list's border", () => {
    const { container } = render(
      <div className="relative" data-rect="10 115.3 160.8 39.6" style={{ width: 160.8, borderStyle: "solid", borderWidth: 4 }}>
        <SlidingHighlight />
        <button type="button" aria-current="page" data-rect="89.3 119.3 77.2 31.6">
          {"System"}
        </button>
      </div>,
    );
    expect(pill(container)).toHaveStyle({ left: "75.3px", top: "0px", width: "77.2px", height: "31.6px" });
  });

  it("finds the same place while the list is drawn smaller, as in a dialog that is opening", () => {
    const { container } = render(
      <div className="relative" data-rect="0 0 100 20" style={{ width: 200 }}>
        <SlidingHighlight />
        <button type="button" aria-current="page" data-rect="40 4 30 14">
          {"System"}
        </button>
      </div>,
    );
    expect(pill(container)).toHaveStyle({ left: "80px", top: "8px", width: "60px", height: "28px" });
  });

  it("follows the chosen item across in column mode and keeps the full height of its row", () => {
    const { container } = render(
      <div className="relative" data-rect="0 0 120 36" style={{ width: 120 }}>
        <SlidingHighlight column>
          <span data-testid="notch" />
        </SlidingHighlight>
        <button type="button" data-rect="6 4 28 28">
          {"Files"}
        </button>
        <button type="button" aria-current="page" data-rect="40 4 28 28">
          {"Search"}
        </button>
      </div>,
    );
    const highlight = pill(container);
    expect(highlight).toHaveStyle({ left: "40px", width: "28px" });
    expect(highlight?.style.top).toBe("");
    expect(highlight?.style.height).toBe("");
    expect(highlight).toHaveClass("h-full");
    expect(highlight?.querySelector('[data-testid="notch"]')).not.toBeNull();
  });
});
