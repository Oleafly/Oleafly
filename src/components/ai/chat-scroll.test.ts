// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import {
  CHAT_SCROLL_TO_INDEX_EVENT,
  contentOffset,
  holdChatAnchor,
  onHoldChatAnchor,
  setScrollTop,
} from "./chat-scroll";

function anchor(name: string): HTMLElement {
  return { id: name } as unknown as HTMLElement;
}

describe("chat scroll", () => {
  it("keeps the event name the conversation list listens for", () => {
    expect(CHAT_SCROLL_TO_INDEX_EVENT).toBe("oleafly:chat-scroll-to-index");
  });

  it("tells every listener which element to hold until it unsubscribes", () => {
    const header = anchor("header");
    const first = vi.fn();
    const second = vi.fn();
    const stopFirst = onHoldChatAnchor(first);
    const stopSecond = onHoldChatAnchor(second);

    holdChatAnchor(header);
    stopFirst();
    holdChatAnchor(anchor("footer"));
    stopSecond();
    holdChatAnchor(header);

    expect(first.mock.calls).toEqual([[header]]);
    expect(second.mock.calls.map(([held]) => held.id)).toEqual(["header", "footer"]);
  });

  it("lets a listener unsubscribe while it is being told and still tells the others", () => {
    const header = anchor("header");
    const later = vi.fn();
    const stop = onHoldChatAnchor(() => stop());
    const stopLater = onHoldChatAnchor(later);

    holdChatAnchor(header);
    holdChatAnchor(header);

    expect(later).toHaveBeenCalledTimes(2);
    stopLater();
  });

  it("does nothing when nobody listens", () => {
    expect(() => holdChatAnchor(anchor("alone"))).not.toThrow();
  });
});

function placed(element: HTMLElement, offsetTop: number, offsetParent: Element | null, clientTop = 0) {
  Object.defineProperties(element, {
    offsetTop: { configurable: true, value: offsetTop },
    offsetParent: { configurable: true, value: offsetParent },
    clientTop: { configurable: true, value: clientTop },
  });
}

describe("content offsets", () => {
  it("measures an element from the scroller's content top when the scroller is its offset parent", () => {
    const scroller = document.createElement("div");
    const row = document.createElement("div");
    scroller.append(row);
    placed(row, 120, scroller);

    expect(contentOffset(row, scroller)).toBe(120);
  });

  it("adds up positioned wrappers inside the scroller", () => {
    const scroller = document.createElement("div");
    const wrapper = document.createElement("div");
    const row = document.createElement("div");
    scroller.append(wrapper);
    wrapper.append(row);
    placed(row, 30, wrapper);
    placed(wrapper, 200, scroller, 1);

    expect(contentOffset(row, scroller)).toBe(231);
  });

  it("measures against a shared offset parent outside the scroller", () => {
    const page = document.createElement("main");
    const scroller = document.createElement("div");
    const row = document.createElement("div");
    page.append(scroller);
    scroller.append(row);
    placed(scroller, 48, page, 1);
    placed(row, 300, page);

    expect(contentOffset(row, scroller)).toBe(251);
  });
});

describe("setScrollTop", () => {
  it("uses scrollTo when the element has it and writes scrollTop otherwise", () => {
    const scrollTo = vi.fn();
    const smooth = { scrollTo } as unknown as HTMLElement;
    setScrollTop(smooth, 40, "smooth");
    expect(scrollTo).toHaveBeenCalledWith({ top: 40, behavior: "smooth" });

    const plain = { scrollTop: 0 } as unknown as HTMLElement;
    setScrollTop(plain, 25);
    expect(plain.scrollTop).toBe(25);
  });
});
