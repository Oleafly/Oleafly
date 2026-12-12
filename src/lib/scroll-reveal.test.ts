// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installScrollReveal } from "./scroll-reveal";

let uninstall: () => void;

function element(parent: Element = document.body, attributes: Record<string, string> = {}): HTMLElement {
  const node = document.createElement("div");
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  parent.append(node);
  return node;
}

const scroll = (target: EventTarget) => target.dispatchEvent(new Event("scroll"));
const wheel = (target: EventTarget) => target.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));

beforeEach(() => {
  vi.useFakeTimers();
  uninstall = installScrollReveal();
});

afterEach(() => {
  uninstall();
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("installScrollReveal", () => {
  it("marks a scrolled element for 600 ms", () => {
    const list = element();
    scroll(list);
    expect(list.hasAttribute("data-scrolling")).toBe(true);
    vi.advanceTimersByTime(599);
    expect(list.hasAttribute("data-scrolling")).toBe(true);
    vi.advanceTimersByTime(1);
    expect(list.hasAttribute("data-scrolling")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps the mark while the element keeps scrolling", () => {
    const list = element();
    scroll(list);
    vi.advanceTimersByTime(400);
    scroll(list);
    vi.advanceTimersByTime(200);
    expect(list.hasAttribute("data-scrolling")).toBe(true);
    vi.advanceTimersByTime(400);
    expect(list.hasAttribute("data-scrolling")).toBe(false);
  });

  it("clears each element on its own schedule", () => {
    const first = element();
    const second = element();
    scroll(first);
    vi.advanceTimersByTime(300);
    scroll(second);
    vi.advanceTimersByTime(300);
    expect(first.hasAttribute("data-scrolling")).toBe(false);
    expect(second.hasAttribute("data-scrolling")).toBe(true);
    vi.advanceTimersByTime(300);
    expect(second.hasAttribute("data-scrolling")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("marks the parent of an editable region when something inside it scrolls", () => {
    const frame = element();
    const editable = element(frame, { contenteditable: "true" });
    const block = element(editable);
    scroll(block);
    expect(frame.hasAttribute("data-scrolling-inside")).toBe(true);
    expect(block.hasAttribute("data-scrolling")).toBe(false);
    vi.advanceTimersByTime(600);
    expect(frame.hasAttribute("data-scrolling-inside")).toBe(false);
  });

  it("marks a terminal when the wheel turns over it, and nothing else", () => {
    const terminal = element(document.body, { class: "xterm" });
    const rows = element(terminal);
    const other = element();
    wheel(rows);
    wheel(other);
    expect(terminal.hasAttribute("data-scrolling")).toBe(true);
    expect(other.hasAttribute("data-scrolling")).toBe(false);
  });

  it("ignores scrolling of the document itself", () => {
    scroll(document);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops listening and drops its timer once uninstalled", () => {
    const list = element();
    scroll(list);
    uninstall();
    expect(vi.getTimerCount()).toBe(0);
    const later = element();
    scroll(later);
    expect(later.hasAttribute("data-scrolling")).toBe(false);
  });
});
