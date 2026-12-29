// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { swallowGestureClick } from "./library-drag";

const clicked = vi.fn();
const send = (type: string) => document.body.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));

beforeEach(() => {
  vi.useFakeTimers();
  clicked.mockClear();
  document.body.addEventListener("click", clicked);
});

afterEach(() => {
  send("pointerdown");
  document.body.removeEventListener("click", clicked);
  vi.useRealTimers();
});

describe("swallowGestureClick", () => {
  it("takes only the click that ends the press", () => {
    swallowGestureClick();
    send("pointerup");
    send("click");
    expect(clicked).not.toHaveBeenCalled();
    send("click");
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it("ends with the press when no click comes", () => {
    swallowGestureClick();
    send("pointerup");
    vi.advanceTimersByTime(1);
    send("click");
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it("never takes a click from the keyboard while no press has ended", () => {
    swallowGestureClick();
    send("click");
    send("click");
    expect(clicked).toHaveBeenCalledTimes(2);
  });

  it.each(["pointercancel", "pointerdown"])("ends with %s", (end) => {
    swallowGestureClick();
    send(end);
    send("pointerup");
    send("click");
    expect(clicked).toHaveBeenCalledTimes(1);
  });
});
