// @vitest-environment jsdom
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import type { BackgroundPattern } from "@/store/settings";
import {
  HOME_PATTERN_SPOTLIGHT_RADIUS,
  HomeBackgroundPattern,
} from "./HomeBackgroundPattern";

function Harness({ pattern }: Readonly<{ pattern: BackgroundPattern }>) {
  const hostRef = useRef<HTMLDivElement>(null);
  return (
    <div ref={hostRef} data-testid="host">
      <HomeBackgroundPattern pattern={pattern} hostRef={hostRef} />
    </div>
  );
}

function pointerEvent(type: string, init: { clientX?: number; clientY?: number; pointerType?: string } = {}) {
  const event = new MouseEvent(type, {
    bubbles: true,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
  });
  Object.defineProperty(event, "pointerType", { value: init.pointerType ?? "mouse" });
  return event;
}

describe("HomeBackgroundPattern", () => {
  let frames: Map<number, FrameRequestCallback>;
  let nextFrame: number;

  beforeEach(() => {
    frames = new Map();
    nextFrame = 1;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      const id = nextFrame++;
      frames.set(id, cb);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      frames.delete(id);
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  function flushFrames() {
    const pending = [...frames.values()];
    frames.clear();
    for (const cb of pending) cb(performance.now());
  }

  it("renders nothing when pattern is none", () => {
    const { container } = render(<Harness pattern="none" />);
    expect(container.querySelector("[data-home-pattern-spotlight]")).toBeNull();
    expect(container.querySelector("svg")).toBeNull();
  });

  it("reveals and tracks the dots spotlight around the pointer and fades out on leave or blur", () => {
    const { getByTestId, container } = render(<Harness pattern="dots" />);
    const host = getByTestId("host");
    vi.spyOn(host, "getBoundingClientRect").mockReturnValue({
      left: 20,
      top: 10,
      right: 1020,
      bottom: 810,
      width: 1000,
      height: 800,
      x: 20,
      y: 10,
      toJSON: () => ({}),
    });

    const spotlight = container.querySelector<HTMLElement>("[data-home-pattern-spotlight='dots']");
    expect(spotlight).not.toBeNull();
    expect(spotlight?.style.opacity).toBe("0");
    expect(spotlight?.dataset.active).toBe("false");

    host.dispatchEvent(pointerEvent("pointermove", { clientX: 300, clientY: 200 }));
    host.dispatchEvent(pointerEvent("pointermove", { clientX: 420, clientY: 310 }));
    expect(frames.size).toBe(1);
    flushFrames();

    const expectedX = 420 - 20 - HOME_PATTERN_SPOTLIGHT_RADIUS;
    const expectedY = 310 - 10 - HOME_PATTERN_SPOTLIGHT_RADIUS;
    expect(spotlight?.style.getPropertyValue("mask-position")).toBe(`${expectedX}px ${expectedY}px`);
    expect(spotlight?.style.getPropertyValue("-webkit-mask-position")).toBe(`${expectedX}px ${expectedY}px`);
    expect(spotlight?.style.opacity).toBe("1");
    expect(spotlight?.dataset.active).toBe("true");

    host.dispatchEvent(pointerEvent("pointerleave"));
    expect(spotlight?.style.opacity).toBe("0");
    expect(spotlight?.dataset.active).toBe("false");
    expect(spotlight?.style.getPropertyValue("mask-position")).toBe(`${expectedX}px ${expectedY}px`);

    host.dispatchEvent(pointerEvent("pointermove", { clientX: 500, clientY: 400 }));
    flushFrames();
    expect(spotlight?.dataset.active).toBe("true");

    window.dispatchEvent(new Event("blur"));
    expect(spotlight?.style.opacity).toBe("0");
    expect(spotlight?.dataset.active).toBe("false");
  });

  it("reveals the grid pattern around the pointer and ignores touch pointers", () => {
    const { getByTestId, container, unmount } = render(<Harness pattern="grid" />);
    const host = getByTestId("host");
    vi.spyOn(host, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 800,
      bottom: 600,
      width: 800,
      height: 600,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const spotlight = container.querySelector<HTMLElement>("[data-home-pattern-spotlight='grid']");
    expect(spotlight).not.toBeNull();
    expect(container.querySelectorAll("svg pattern")).toHaveLength(3);

    host.dispatchEvent(pointerEvent("pointermove", { clientX: 250, clientY: 260, pointerType: "touch" }));
    expect(frames.size).toBe(0);
    expect(spotlight?.dataset.active).toBe("false");

    host.dispatchEvent(pointerEvent("pointermove", { clientX: 300, clientY: 320, pointerType: "mouse" }));
    expect(frames.size).toBe(1);
    host.dispatchEvent(pointerEvent("pointerleave"));
    expect(frames.size).toBe(0);

    host.dispatchEvent(pointerEvent("pointermove", { clientX: 300, clientY: 320, pointerType: "mouse" }));
    expect(frames.size).toBe(1);
    unmount();
    expect(frames.size).toBe(0);
  });
});
