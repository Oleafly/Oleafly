// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installScrollReveal } from "./scroll-reveal";

let uninstall: (() => void) | undefined;

function mount(html: string): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = html;
  document.body.append(host);
  return host;
}

function find(root: ParentNode, selector: string): HTMLElement {
  const element = root.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`${selector} missing`);
  return element;
}

function scroll(target: EventTarget) {
  target.dispatchEvent(new Event("scroll"));
}

function wheel(target: EventTarget) {
  target.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 40 }));
}

beforeEach(() => {
  vi.useFakeTimers();
  uninstall = installScrollReveal();
});

afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("installScrollReveal", () => {
  it("shows a scrolled element's scrollbar until 600 ms after its last scroll", () => {
    const list = mount("<p>Item</p>");
    scroll(list);
    expect(list.hasAttribute("data-scrolling")).toBe(true);

    vi.advanceTimersByTime(400);
    scroll(list);
    vi.advanceTimersByTime(400);
    expect(list.hasAttribute("data-scrolling")).toBe(true);

    vi.advanceTimersByTime(200);
    expect(list.hasAttribute("data-scrolling")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("hides each element on its own schedule when several scroll at once", () => {
    const first = mount("<p>First</p>");
    const second = mount("<p>Second</p>");
    scroll(first);
    vi.advanceTimersByTime(300);
    scroll(second);

    vi.advanceTimersByTime(300);
    expect(first.hasAttribute("data-scrolling")).toBe(false);
    expect(second.hasAttribute("data-scrolling")).toBe(true);

    vi.advanceTimersByTime(300);
    expect(second.hasAttribute("data-scrolling")).toBe(false);
  });

  it("marks the box around an editable area when something inside it scrolls", () => {
    const frame = mount('<div contenteditable="true"><pre>wide code</pre></div>');
    const editable = find(frame, "[contenteditable]");
    scroll(find(editable, "pre"));

    expect(frame.hasAttribute("data-scrolling-inside")).toBe(true);
    expect(frame.hasAttribute("data-scrolling")).toBe(false);
    expect(document.querySelectorAll("[data-scrolling]")).toHaveLength(0);

    vi.advanceTimersByTime(600);
    expect(frame.hasAttribute("data-scrolling-inside")).toBe(false);
  });

  it("marks a terminal under the wheel, and nothing for other wheels or page scrolls", () => {
    const terminal = find(mount('<div class="xterm"><div class="xterm-viewport"><span>$ ls</span></div></div>'), ".xterm");
    const notes = mount("<p>Notes</p>");
    wheel(find(terminal, "span"));
    wheel(notes);
    wheel(document);
    scroll(document);

    expect(terminal.hasAttribute("data-scrolling")).toBe(true);
    expect(document.querySelectorAll("[data-scrolling]")).toHaveLength(1);
  });

  it("stops marking and leaves no timer behind once removed", () => {
    scroll(mount("<p>Before</p>"));
    uninstall?.();
    uninstall = undefined;
    expect(vi.getTimerCount()).toBe(0);

    const list = mount("<p>After</p>");
    const terminal = find(mount('<div class="xterm"><span>$ ls</span></div>'), ".xterm");
    scroll(list);
    wheel(find(terminal, "span"));
    expect(list.hasAttribute("data-scrolling")).toBe(false);
    expect(terminal.hasAttribute("data-scrolling")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});
