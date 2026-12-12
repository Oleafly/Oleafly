// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, fireEvent, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type ScrollEdgesOptions,
  SIDEWAYS_FADE,
  useScrollEdges,
  useSidewaysScroll,
  VERTICAL_FADE,
} from "./use-sideways-scroll";

const ACTIVE = { selector: "[data-on]", attribute: "data-on" };
let revealed: Element[] = [];

function Strip({ items, active }: Readonly<{ items: readonly string[]; active: string }>) {
  const [strip, setStrip] = useState<HTMLDivElement | null>(null);
  useSidewaysScroll(strip, ACTIVE);
  return (
    <div ref={setStrip} data-testid="strip">
      {items.map((item) => (
        <span key={item} data-on={item === active ? "" : undefined}>
          {item}
        </span>
      ))}
    </div>
  );
}

function Column({ options }: Readonly<{ options: boolean | ScrollEdgesOptions }>) {
  const [column, setColumn] = useState<HTMLDivElement | null>(null);
  useScrollEdges(column, options);
  return (
    <div ref={setColumn} data-testid="column">
      <p>{"a"}</p>
    </div>
  );
}

function tall(column: HTMLElement, scrollHeight: number, clientHeight: number) {
  Object.defineProperty(column, "scrollHeight", { configurable: true, value: scrollHeight });
  Object.defineProperty(column, "clientHeight", { configurable: true, value: clientHeight });
}

function scrollDown(column: HTMLElement, top: number) {
  column.scrollTop = top;
  fireEvent.scroll(column);
}

function sized(strip: HTMLElement, scrollWidth: number, clientWidth: number) {
  Object.defineProperty(strip, "scrollWidth", { configurable: true, value: scrollWidth });
  Object.defineProperty(strip, "clientWidth", { configurable: true, value: clientWidth });
}

function scrollTo(strip: HTMLElement, left: number) {
  strip.scrollLeft = left;
  fireEvent.scroll(strip);
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  revealed = [];
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    configurable: true,
    writable: true,
    value(this: Element) {
      revealed.push(this);
    },
  });
});

afterEach(() => {
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  vi.unstubAllGlobals();
});

describe("useSidewaysScroll", () => {
  it("marks the edges items are hidden past, and clears them once everything fits", () => {
    const view = render(<Strip items={["a", "b", "c"]} active="a" />);
    const strip = view.getByTestId("strip");
    expect(strip).not.toHaveAttribute("data-overflow-start");
    expect(strip).not.toHaveAttribute("data-overflow-end");

    sized(strip, 600, 200);
    scrollTo(strip, 0);
    expect(strip).toHaveAttribute("data-overflow-end");
    expect(strip).not.toHaveAttribute("data-overflow-start");
    scrollTo(strip, 200);
    expect(strip).toHaveAttribute("data-overflow-start");
    expect(strip).toHaveAttribute("data-overflow-end");
    scrollTo(strip, 400);
    expect(strip).toHaveAttribute("data-overflow-start");
    expect(strip).not.toHaveAttribute("data-overflow-end");

    sized(strip, 200, 200);
    scrollTo(strip, 0);
    expect(strip).not.toHaveAttribute("data-overflow-start");
    expect(strip).not.toHaveAttribute("data-overflow-end");

    sized(strip, 600, 200);
    scrollTo(strip, 200);
    view.unmount();
    expect(strip).not.toHaveAttribute("data-overflow-start");
    expect(strip).not.toHaveAttribute("data-overflow-end");
  });

  it("brings the active item into view when it changes or arrives, and leaves the scroll alone otherwise", async () => {
    const view = render(<Strip items={["a", "b"]} active="a" />);
    expect(revealed.map((item) => item.textContent)).toEqual(["a"]);

    view.rerender(<Strip items={["a", "b"]} active="b" />);
    await settle();
    expect(revealed.at(-1)?.textContent).toBe("b");

    revealed = [];
    view.rerender(<Strip items={["a", "b", "c"]} active="b" />);
    await settle();
    expect(revealed).toEqual([]);

    view.rerender(<Strip items={["a", "b", "c", "d"]} active="d" />);
    await settle();
    expect(revealed.at(-1)?.textContent).toBe("d");
  });

  it("updates the edges when items come and go", async () => {
    const view = render(<Strip items={["a"]} active="a" />);
    const strip = view.getByTestId("strip");
    sized(strip, 600, 200);
    view.rerender(<Strip items={["a", "b"]} active="a" />);
    await settle();
    expect(strip).toHaveAttribute("data-overflow-end");
  });

  it("turns a vertical wheel into a sideways scroll only while the strip overflows", () => {
    const view = render(<Strip items={["a", "b"]} active="a" />);
    const strip = view.getByTestId("strip");
    sized(strip, 200, 200);
    expect(fireEvent.wheel(strip, { deltaY: 40 })).toBe(true);
    expect(strip.scrollLeft).toBe(0);

    sized(strip, 600, 200);
    expect(fireEvent.wheel(strip, { deltaY: 40 })).toBe(false);
    expect(strip.scrollLeft).toBe(40);
    expect(fireEvent.wheel(strip, { deltaX: 30, deltaY: 10 })).toBe(true);
  });
});

describe("useScrollEdges", () => {
  it("marks the top and bottom edges on the y axis and leaves the sideways ones alone", () => {
    const view = render(<Column options={{ axis: "y" }} />);
    const column = view.getByTestId("column");
    expect(column).not.toHaveAttribute("data-overflow-top");
    expect(column).not.toHaveAttribute("data-overflow-bottom");

    tall(column, 900, 300);
    scrollDown(column, 0);
    expect(column).toHaveAttribute("data-overflow-bottom");
    expect(column).not.toHaveAttribute("data-overflow-top");
    scrollDown(column, 300);
    expect(column).toHaveAttribute("data-overflow-top");
    expect(column).toHaveAttribute("data-overflow-bottom");
    scrollDown(column, 600);
    expect(column).toHaveAttribute("data-overflow-top");
    expect(column).not.toHaveAttribute("data-overflow-bottom");
    expect(column).not.toHaveAttribute("data-overflow-start");
    expect(column).not.toHaveAttribute("data-overflow-end");

    tall(column, 300, 300);
    scrollDown(column, 0);
    expect(column).not.toHaveAttribute("data-overflow-top");
    expect(column).not.toHaveAttribute("data-overflow-bottom");

    tall(column, 900, 300);
    scrollDown(column, 300);
    view.unmount();
    expect(column).not.toHaveAttribute("data-overflow-top");
    expect(column).not.toHaveAttribute("data-overflow-bottom");
  });

  it("does nothing while it is switched off, either way it is asked", () => {
    const view = render(<Column options={{ axis: "y", enabled: false }} />);
    const column = view.getByTestId("column");
    tall(column, 900, 300);
    scrollDown(column, 300);
    expect(column).not.toHaveAttribute("data-overflow-top");

    view.rerender(<Column options={false} />);
    Object.defineProperty(column, "scrollWidth", { configurable: true, value: 600 });
    Object.defineProperty(column, "clientWidth", { configurable: true, value: 200 });
    column.scrollLeft = 200;
    fireEvent.scroll(column);
    expect(column).not.toHaveAttribute("data-overflow-start");

    view.rerender(<Column options={true} />);
    expect(column).toHaveAttribute("data-overflow-start");
    expect(column).toHaveAttribute("data-overflow-end");
  });

  it("follows only children coming and going, so text streaming into a child reads no layout", async () => {
    let watched: Element[] = [];
    let rewatches = 0;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe(target: Element) {
          watched.push(target);
        }
        unobserve(target: Element) {
          watched = watched.filter((element) => element !== target);
        }
        disconnect() {
          watched = [];
          rewatches += 1;
        }
      },
    );
    const view = render(<Column options={{ axis: "y" }} />);
    const column = view.getByTestId("column");
    const first = column.firstElementChild as HTMLElement;
    expect(watched).toEqual([column, first]);
    const settled = rewatches;
    let reads = 0;
    Object.defineProperty(column, "scrollHeight", {
      configurable: true,
      get: () => {
        reads += 1;
        return 900;
      },
    });
    Object.defineProperty(column, "clientHeight", { configurable: true, value: 300 });

    first.append(document.createTextNode(" streamed"), document.createElement("strong"));
    (first.firstChild as Text).appendData(" more");
    await settle();
    expect(reads).toBe(0);
    expect(rewatches).toBe(settled);
    expect(watched).toEqual([column, first]);
    expect(column).not.toHaveAttribute("data-overflow-bottom");

    const added = document.createElement("p");
    column.append(added);
    await settle();
    expect(watched).toEqual([column, first, added]);
    expect(reads).toBeGreaterThan(0);
    expect(column).toHaveAttribute("data-overflow-bottom");

    added.remove();
    await settle();
    expect(watched).toEqual([column, first]);

    view.unmount();
    expect(watched).toEqual([]);
  });

  it("fades through one short class per axis whose mask lives in the stylesheet", () => {
    const styles = readFileSync(join(process.cwd(), "src/styles/globals.css"), "utf8");
    expect(SIDEWAYS_FADE).toBe("sideways-fade");
    expect(VERTICAL_FADE).toBe("vertical-fade");
    expect(styles).toContain(".sideways-fade:is([data-overflow-start], [data-overflow-end]) {");
    expect(styles).toContain(".vertical-fade:is([data-overflow-top], [data-overflow-bottom]) {");
  });
});
