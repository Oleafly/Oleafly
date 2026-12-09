// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { type OverflowAxis, useOverflowing } from "./use-overflowing";

interface Box {
  clientWidth: number;
  scrollWidth: number;
  clientHeight: number;
  scrollHeight: number;
}

const FITS: Box = { clientWidth: 200, scrollWidth: 200, clientHeight: 40, scrollHeight: 40 };
const boxes = new Map<string, Box>();
const originals = Object.fromEntries(
  Object.keys(FITS).map((name) => [name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)]),
);

for (const name of Object.keys(FITS) as (keyof Box)[]) {
  Object.defineProperty(HTMLElement.prototype, name, {
    configurable: true,
    get(this: HTMLElement) {
      return (boxes.get(this.textContent ?? "") ?? FITS)[name];
    },
  });
}

afterEach(() => {
  boxes.clear();
  vi.unstubAllGlobals();
});

afterAll(() => {
  for (const [name, descriptor] of Object.entries(originals)) {
    if (descriptor) Object.defineProperty(HTMLElement.prototype, name, descriptor);
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
  }
});

function Line({ text, watching, axis }: Readonly<{ text: string; watching?: boolean; axis?: OverflowAxis }>) {
  const [ref, overflowing] = useOverflowing<HTMLParagraphElement>(text, watching, axis);
  return (
    <p ref={ref} data-testid="line" data-overflowing={overflowing}>
      {text}
    </p>
  );
}

const cut = () => screen.getByTestId("line").dataset.overflowing === "true";

function sizeObserver() {
  const observed: Element[] = [];
  const callbacks: ((entries: { target: Element }[]) => void)[] = [];
  const disconnected = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: (entries: { target: Element }[]) => void) {
        callbacks.push(callback);
      }
      observe(target: Element) {
        observed.push(target);
      }
      unobserve(target: Element) {
        observed.splice(observed.indexOf(target), 1);
      }
      disconnect() {
        disconnected();
      }
    },
  );
  return {
    observed,
    callbacks,
    disconnected,
    resize: () =>
      act(() => {
        for (const callback of callbacks) callback(observed.map((target) => ({ target })));
      }),
  };
}

describe("useOverflowing", () => {
  it("says the text is cut when it runs more than a pixel past the box sideways, and not for a rounding pixel", () => {
    boxes.set("wide", { ...FITS, scrollWidth: 202 });
    boxes.set("rounded", { ...FITS, scrollWidth: 201 });
    const { rerender } = render(<Line text="wide" />);
    expect(cut()).toBe(true);

    rerender(<Line text="rounded" />);
    expect(cut()).toBe(false);
  });

  it("says the text is cut when it runs more than a pixel past the box downwards, and not for a rounding pixel", () => {
    boxes.set("tall", { ...FITS, scrollHeight: 42 });
    boxes.set("rounded", { ...FITS, scrollHeight: 41 });
    const { rerender } = render(<Line text="tall" />);
    expect(cut()).toBe(true);

    rerender(<Line text="rounded" />);
    expect(cut()).toBe(false);
  });

  it("ignores sideways overflow when asked to look at the height only, as a clamped shrink to fit box rounds a pixel past its width", () => {
    boxes.set("rounded wide", { ...FITS, scrollWidth: 210 });
    boxes.set("clamped", { ...FITS, scrollHeight: 60 });
    const { rerender } = render(<Line text="rounded wide" axis="height" />);
    expect(cut()).toBe(false);

    rerender(<Line text="rounded wide" />);
    expect(cut()).toBe(true);

    rerender(<Line text="clamped" axis="height" />);
    expect(cut()).toBe(true);
  });

  it("never calls empty text cut", () => {
    boxes.set("", { ...FITS, scrollWidth: 400, scrollHeight: 400 });
    render(<Line text="" />);

    expect(cut()).toBe(false);
  });

  it("measures again when the text changes", () => {
    boxes.set("long", { ...FITS, scrollWidth: 400 });
    const { rerender } = render(<Line text="short" />);
    expect(cut()).toBe(false);

    rerender(<Line text="long" />);
    expect(cut()).toBe(true);
  });

  it("measures again when the box changes size", () => {
    const observer = sizeObserver();
    render(<Line text="grows" />);
    expect(cut()).toBe(false);

    boxes.set("grows", { ...FITS, clientWidth: 100 });
    observer.resize();
    expect(cut()).toBe(true);

    boxes.delete("grows");
    observer.resize();
    expect(cut()).toBe(false);
  });

  it("keeps its last answer while it is not watching, and measures again once it is", () => {
    const observer = sizeObserver();
    boxes.set("clamped", { ...FITS, scrollHeight: 120 });
    const { rerender } = render(<Line text="clamped" />);
    expect(cut()).toBe(true);

    rerender(<Line text="clamped" watching={false} />);
    expect(observer.observed).toEqual([]);
    boxes.delete("clamped");
    observer.resize();
    expect(cut()).toBe(true);

    rerender(<Line text="clamped" />);
    expect(cut()).toBe(false);
  });

  it("watches every line through one shared observer and lets it go with the last line", () => {
    const observer = sizeObserver();
    const { unmount } = render(
      <>
        <Line text="one" />
        <Line text="two" />
        <Line text="three" />
      </>,
    );

    expect(observer.callbacks).toHaveLength(1);
    expect(observer.observed.map((element) => element.textContent)).toEqual(["one", "two", "three"]);
    expect(observer.disconnected).not.toHaveBeenCalled();

    unmount();
    expect(observer.observed).toEqual([]);
    expect(observer.disconnected).toHaveBeenCalledOnce();
  });
});
