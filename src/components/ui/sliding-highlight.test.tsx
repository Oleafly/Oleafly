// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SlidingHighlight } from "./sliding-highlight";

const props = ["offsetWidth", "offsetHeight", "offsetTop", "offsetLeft"] as const;
const saved = new Map<string, PropertyDescriptor | undefined>();

beforeAll(() => {
  for (const prop of props) {
    saved.set(prop, Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop));
    Object.defineProperty(HTMLElement.prototype, prop, {
      configurable: true,
      get(this: HTMLElement) {
        return Number(this.dataset[prop] ?? 0);
      },
    });
  }
});

afterAll(() => {
  for (const prop of props) {
    const descriptor = saved.get(prop);
    if (descriptor) Object.defineProperty(HTMLElement.prototype, prop, descriptor);
  }
});

describe("SlidingHighlight", () => {
  it("sits under the chosen row, never under a switch that is on", () => {
    const { container } = render(
      <div className="relative">
        <SlidingHighlight />
        <button type="button" role="switch" aria-checked="true" data-offset-width="36" data-offset-height="20" data-offset-top="4">
          {"On"}
        </button>
        <button type="button" aria-current="page" data-offset-width="200" data-offset-height="32" data-offset-top="40">
          {"Fast math"}
        </button>
      </div>,
    );
    const highlight = container.querySelector<HTMLElement>("[data-sliding-highlight]");
    expect(highlight?.style.width).toBe("200px");
    expect(highlight?.style.height).toBe("32px");
    expect(highlight?.style.transform).toBe("translate(0px, 40px)");
    expect(highlight?.style.opacity).toBe("1");
  });

  it("follows the chosen item across in column mode and keeps the full height of its row", () => {
    const { container } = render(
      <div className="relative">
        <SlidingHighlight column>
          <span data-testid="notch" />
        </SlidingHighlight>
        <button type="button" data-offset-width="28" data-offset-height="28" data-offset-left="6" data-offset-top="4">
          {"Files"}
        </button>
        <button type="button" aria-current="page" data-offset-width="28" data-offset-height="28" data-offset-left="40" data-offset-top="4">
          {"Search"}
        </button>
      </div>,
    );
    const highlight = container.querySelector<HTMLElement>("[data-sliding-highlight]");
    expect(highlight?.style.width).toBe("28px");
    expect(highlight?.style.height).toBe("");
    expect(highlight).toHaveClass("h-full");
    expect(highlight?.style.transform).toBe("translate(40px, 0px)");
    expect(highlight?.querySelector('[data-testid="notch"]')).not.toBeNull();
  });
});
