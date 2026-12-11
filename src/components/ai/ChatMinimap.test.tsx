// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import type { ChatMessage } from "@/store/chats";
import { ChatMinimap } from "./ChatMinimap";
import { CHAT_SCROLL_TO_INDEX_EVENT } from "./chat-scroll";

let resizeCallbacks: ResizeObserverCallback[] = [];

function turns(count: number): ChatMessage[] {
  return Array.from({ length: count * 2 }, (_, index) =>
    index % 2 === 0
      ? { role: "user" as const, content: `Question ${index / 2}\nwith more detail` }
      : { role: "assistant" as const, content: `Answer ${(index - 1) / 2}` },
  );
}

function scroller(size = { width: 800, height: 600 }) {
  const element = document.createElement("div");
  Object.defineProperties(element, {
    clientWidth: { configurable: true, get: () => size.width },
    clientHeight: { configurable: true, get: () => size.height },
  });
  element.getBoundingClientRect = () => ({ top: 0, bottom: size.height, height: size.height }) as DOMRect;
  document.body.append(element);
  return { ref: { current: element }, size };
}

function rows(element: HTMLElement, count: number, visible: (index: number) => boolean) {
  for (let index = 0; index < count; index++) {
    const row = document.createElement("div");
    row.dataset.mmIndex = String(index);
    row.getBoundingClientRect = () =>
      (visible(index) ? { top: 100, bottom: 200, height: 100 } : { top: -400, bottom: -300, height: 100 }) as DOMRect;
    element.append(row);
  }
}

function strips(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("[data-rail-mark]")];
}

function marked(): number[] {
  return strips().flatMap((strip, index) => (strip.hasAttribute("aria-current") ? [index] : []));
}

function jumps(element: HTMLElement) {
  const listener = vi.fn();
  element.addEventListener(CHAT_SCROLL_TO_INDEX_EVENT, listener);
  return () => listener.mock.calls.map(([event]) => (event as CustomEvent).detail);
}

beforeEach(() => {
  resizeCallbacks = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: ResizeObserverCallback) {
        resizeCallbacks.push(callback);
      }
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("ChatMinimap rail", () => {
  it("shows one strip per prompt in a toolbar, each named by its prompt's first line", () => {
    const { ref } = scroller();
    render(<ChatMinimap scrollRef={ref} messages={turns(3)} />);

    const rail = screen.getByRole("toolbar", { name: enAi.minimap.ariaLabel });
    expect(rail).toHaveAttribute("aria-orientation", "vertical");
    expect(strips()).toHaveLength(3);
    expect(strips()[1]).toHaveAccessibleName(enAi.minimap.jumpTo.replace("{{text}}", "Question 1"));
  });

  it("shows nothing for a conversation with one prompt", () => {
    const { ref } = scroller();
    render(<ChatMinimap scrollRef={ref} messages={turns(1)} />);

    expect(screen.queryByRole("toolbar")).toBeNull();
  });

  it("hides itself while the conversation is narrower than 40rem", () => {
    const { ref, size } = scroller({ width: 600, height: 600 });
    render(<ChatMinimap scrollRef={ref} messages={turns(3)} />);
    expect(screen.queryByRole("toolbar")).toBeNull();

    size.width = 700;
    act(() => {
      for (const callback of resizeCallbacks) callback([], {} as ResizeObserver);
    });

    expect(screen.getByRole("toolbar")).toBeInTheDocument();
  });

  it("merges strips when the rail is too short to keep them 5px apart", () => {
    const { ref } = scroller({ width: 800, height: 300 });
    render(<ChatMinimap scrollRef={ref} messages={turns(30)} />);

    expect(strips()).toHaveLength(10);
    expect(strips()[1]).toHaveAccessibleName(enAi.minimap.jumpTo.replace("{{text}}", "Question 3"));
  });

  it("never sets a native title", () => {
    const { ref } = scroller();
    const { container } = render(<ChatMinimap scrollRef={ref} messages={turns(3)} />);
    fireEvent.mouseEnter(strips()[0]);

    expect(container.querySelector("[title]")).toBeNull();
  });
});

describe("ChatMinimap jumps", () => {
  it("asks the list to bring a prompt into view", () => {
    const { ref } = scroller();
    const detail = jumps(ref.current);
    render(<ChatMinimap scrollRef={ref} messages={turns(3)} />);

    fireEvent.click(strips()[2]);

    expect(detail()).toEqual([{ index: 4, behavior: "smooth" }]);
  });

  it("jumps without animation under reduced motion", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const { ref } = scroller();
    const detail = jumps(ref.current);
    render(<ChatMinimap scrollRef={ref} messages={turns(3)} />);

    fireEvent.click(strips()[1]);

    expect(detail()).toEqual([{ index: 2, behavior: "auto" }]);
  });

  it("steps to the previous and next turn from the turn on screen", () => {
    const { ref } = scroller();
    rows(ref.current, 6, (index) => index === 2 || index === 3);
    const detail = jumps(ref.current);
    render(<ChatMinimap scrollRef={ref} messages={turns(3)} />);

    fireEvent.click(screen.getByRole("button", { name: enAi.minimap.nextTurn }));
    fireEvent.click(screen.getByRole("button", { name: enAi.minimap.previousTurn }));

    expect(detail().map((jump) => jump.index)).toEqual([4, 0]);
  });

  it("moves along the rail with the arrow keys, Home and End, and jumps on Enter", async () => {
    const user = userEvent.setup();
    const { ref } = scroller();
    const detail = jumps(ref.current);
    render(<ChatMinimap scrollRef={ref} messages={turns(4)} />);

    await user.tab();
    expect(strips()[0]).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(strips()[1]).toHaveFocus();
    await user.keyboard("{End}");
    expect(strips()[3]).toHaveFocus();
    await user.keyboard("{Home}");
    expect(strips()[0]).toHaveFocus();
    await user.keyboard("{ArrowDown}{Enter}");

    expect(detail().map((jump) => jump.index)).toEqual([2]);
    expect(strips().map((strip) => strip.tabIndex)).toEqual([-1, 0, -1, -1]);
  });

  it("leaves the rail and drops the preview on Escape", async () => {
    const user = userEvent.setup();
    const { ref } = scroller();
    render(<ChatMinimap scrollRef={ref} messages={turns(3)} />);

    await user.tab();
    expect(screen.getByTestId("rail-preview")).toBeInTheDocument();
    await user.keyboard("{Escape}");

    expect(strips()[0]).not.toHaveFocus();
    expect(screen.queryByTestId("rail-preview")).toBeNull();
  });
});

describe("ChatMinimap strips", () => {
  it("marks the turn at the top of the screen, and the last one at the end", () => {
    const { ref, size } = scroller();
    const height = vi.fn(() => 4_000);
    Object.defineProperty(ref.current, "scrollHeight", { configurable: true, get: height });
    rows(ref.current, 6, (index) => index === 3 || index === 4);
    render(<ChatMinimap scrollRef={ref} messages={turns(3)} />);
    expect(marked()).toEqual([1]);

    height.mockReturnValue(size.height);
    fireEvent.scroll(ref.current);
    expect(marked()).toEqual([2]);
  });

  it("falls back to the row the list reports at the top before anything is laid out", () => {
    const { ref } = scroller();
    render(<ChatMinimap scrollRef={ref} messages={turns(3)} />);

    ref.current.dataset.chatVisibleIndex = "3";
    act(() => {
      ref.current.dispatchEvent(new Event("oleafly:chat-visible-index"));
    });

    expect(marked()).toEqual([1]);
  });

  it("widens the marked turn, then the hovered one, and narrows their neighbours step by step", () => {
    const { ref } = scroller();
    render(<ChatMinimap scrollRef={ref} messages={turns(6)} />);
    const widths = () => strips().map((strip) => (strip.firstElementChild as HTMLElement).style.width);
    expect(widths()).toEqual(["1.5rem", "1rem", "0.625rem", "0.5rem", "0.5rem", "0.5rem"]);

    fireEvent.mouseEnter(strips()[2]);

    expect(widths()).toEqual(["0.625rem", "1rem", "1.5rem", "1rem", "0.625rem", "0.5rem"]);
  });

  it("previews the prompt's first line and its reply while hovered", () => {
    const { ref } = scroller();
    render(<ChatMinimap scrollRef={ref} messages={turns(3)} />);

    fireEvent.mouseEnter(strips()[1]);
    const preview = screen.getByTestId("rail-preview");
    expect(preview).toHaveTextContent("Question 1");
    expect(preview).not.toHaveTextContent("with more detail");
    expect(preview).toHaveTextContent("Answer 1");

    fireEvent.mouseLeave(strips()[1]);
    expect(screen.queryByTestId("rail-preview")).toBeNull();
  });

  it("shows no card for an empty prompt with no reply", () => {
    const { ref } = scroller();
    const messages: ChatMessage[] = [
      { role: "user", content: "First" },
      { role: "user", content: "" },
    ];
    render(<ChatMinimap scrollRef={ref} messages={messages} />);

    fireEvent.mouseEnter(strips()[1]);

    expect(screen.queryByTestId("rail-preview")).toBeNull();
  });
});
