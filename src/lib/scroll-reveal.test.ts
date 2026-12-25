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

function scroller(parent?: Element): HTMLElement {
  const node = element(parent);
  for (const [name, value] of Object.entries({ clientWidth: 192, clientHeight: 100, scrollWidth: 192, scrollHeight: 900 })) {
    Object.defineProperty(node, name, { value });
  }
  return node;
}

const LANE = 195;
const TEXT = 50;

function pointer(type: string, target: EventTarget, init: PointerEventInit & { offsetX?: number } = {}): PointerEvent {
  const { offsetX = TEXT, ...rest } = init;
  const event = new PointerEvent(type, { bubbles: true, cancelable: true, ...rest });
  Object.defineProperty(event, "offsetX", { value: offsetX });
  Object.defineProperty(event, "offsetY", { value: 40 });
  target.dispatchEvent(event);
  return event;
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
    expect(list.hasAttribute("data-scrollbar-shown")).toBe(true);
    vi.advanceTimersByTime(599);
    expect(list.hasAttribute("data-scrollbar-shown")).toBe(true);
    vi.advanceTimersByTime(1);
    expect(list.hasAttribute("data-scrollbar-shown")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps the mark while the element keeps scrolling", () => {
    const list = element();
    scroll(list);
    vi.advanceTimersByTime(400);
    scroll(list);
    vi.advanceTimersByTime(200);
    expect(list.hasAttribute("data-scrollbar-shown")).toBe(true);
    vi.advanceTimersByTime(400);
    expect(list.hasAttribute("data-scrollbar-shown")).toBe(false);
  });

  it("clears each element on its own schedule", () => {
    const first = element();
    const second = element();
    scroll(first);
    vi.advanceTimersByTime(300);
    scroll(second);
    vi.advanceTimersByTime(300);
    expect(first.hasAttribute("data-scrollbar-shown")).toBe(false);
    expect(second.hasAttribute("data-scrollbar-shown")).toBe(true);
    vi.advanceTimersByTime(300);
    expect(second.hasAttribute("data-scrollbar-shown")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("marks the parent of an editable region when something inside it scrolls", () => {
    const frame = element();
    const editable = element(frame, { contenteditable: "true" });
    const block = element(editable);
    scroll(block);
    expect(frame.hasAttribute("data-scrollbar-shown-inside")).toBe(true);
    expect(block.hasAttribute("data-scrollbar-shown")).toBe(false);
    vi.advanceTimersByTime(600);
    expect(frame.hasAttribute("data-scrollbar-shown-inside")).toBe(false);
  });

  it("marks a terminal when the wheel turns over it, and nothing else", () => {
    const terminal = element(document.body, { class: "xterm" });
    const rows = element(terminal);
    const other = element();
    wheel(rows);
    wheel(other);
    expect(terminal.hasAttribute("data-scrollbar-shown")).toBe(true);
    expect(other.hasAttribute("data-scrollbar-shown")).toBe(false);
  });

  it("marks an element for as long as the pointer rests on its scrollbar, and 600 ms more", () => {
    const list = scroller();
    pointer("pointermove", list);
    expect(list.hasAttribute("data-scrollbar-shown")).toBe(false);
    pointer("pointermove", list, { offsetX: LANE });
    vi.advanceTimersByTime(5_000);
    expect(list.getAttribute("data-scrollbar-shown")).toBe("hover");
    expect(vi.getTimerCount()).toBe(0);
    scroll(list);
    expect(list.getAttribute("data-scrollbar-shown")).toBe("hover");
    pointer("pointermove", list);
    expect(list.getAttribute("data-scrollbar-shown")).toBe("");
    vi.advanceTimersByTime(599);
    expect(list.hasAttribute("data-scrollbar-shown")).toBe(true);
    vi.advanceTimersByTime(1);
    expect(list.hasAttribute("data-scrollbar-shown")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("lets go of the scrollbar when the pointer leaves the window over it", () => {
    const list = scroller();
    pointer("pointermove", list, { offsetX: LANE });
    pointer("pointerout", list, { relatedTarget: null });
    vi.advanceTimersByTime(600);
    expect(list.hasAttribute("data-scrollbar-shown")).toBe(false);
  });

  it("does not mark an element while something is dragged over its scrollbar", () => {
    const list = scroller();
    pointer("pointermove", list, { offsetX: LANE, buttons: 1 });
    expect(list.hasAttribute("data-scrollbar-shown")).toBe(false);
  });

  it("marks the parent of an editable region when the pointer is on a scrollbar inside it", () => {
    const frame = element();
    const block = scroller(element(frame, { contenteditable: "true" }));
    pointer("pointermove", block, { offsetX: LANE });
    expect(frame.getAttribute("data-scrollbar-shown-inside")).toBe("hover");
    expect(block.hasAttribute("data-scrollbar-shown")).toBe(false);
  });

  it("clears both marks of a page that scrolls itself and holds an editable region that scrolls", () => {
    const page = scroller();
    const block = element(element(page, { contenteditable: "true" }));
    scroll(block);
    pointer("pointermove", page, { offsetX: LANE });
    expect(page.getAttribute("data-scrollbar-shown")).toBe("hover");
    vi.advanceTimersByTime(600);
    expect(page.hasAttribute("data-scrollbar-shown-inside")).toBe(false);
    expect(page.getAttribute("data-scrollbar-shown")).toBe("hover");
    pointer("pointermove", page);
    vi.advanceTimersByTime(600);
    expect(page.getAttributeNames()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("marks a terminal when the pointer is on its scrollbar", () => {
    const terminal = element(document.body, { class: "xterm" });
    pointer("pointermove", element(terminal));
    expect(terminal.hasAttribute("data-scrollbar-shown")).toBe(false);
    pointer("pointermove", element(element(terminal, { class: "scrollbar" }), { class: "slider" }));
    expect(terminal.getAttribute("data-scrollbar-shown")).toBe("hover");
  });

  it("leaves presses and moves on a scrollbar as they are, so menus and dialogs see them", () => {
    const list = scroller();
    const events = [pointer("pointermove", list, { offsetX: LANE }), pointer("pointerdown", list, { offsetX: LANE })];
    expect(events.map((event) => event.defaultPrevented)).toEqual([false, false]);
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
    pointer("pointermove", scroller(), { offsetX: LANE });
    expect(document.querySelectorAll("[data-scrollbar-shown]")).toHaveLength(1);
    expect(later.hasAttribute("data-scrollbar-shown")).toBe(false);
  });
});
