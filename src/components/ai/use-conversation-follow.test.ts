// @vitest-environment jsdom

import { act, fireEvent, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  attachConversationFollow,
  rememberReadingPosition,
  restoredPosition,
  TIMELINE_ANCHOR_SPACE,
} from "./chat-scroll";
import { COMPOSER_GROWTH_EVENT } from "./composer/contract";
import { useConversationFollow } from "./use-conversation-follow";

interface Geometry {
  top: number;
  height: number;
  scrollHeight: number;
}

let frames: FrameRequestCallback[] = [];
let resizeCallbacks: ResizeObserverCallback[] = [];

function flushFrames() {
  for (let round = 0; round < 20 && frames.length; round++) {
    const pending = frames;
    frames = [];
    for (const callback of pending) callback(0);
  }
}

function scroller(values: Geometry): HTMLDivElement {
  const element = document.createElement("div");
  const space = () => Number.parseFloat(element.style.getPropertyValue(TIMELINE_ANCHOR_SPACE)) || 0;
  const height = () => values.scrollHeight + space();
  Object.defineProperties(element, {
    scrollTop: {
      configurable: true,
      get: () => values.top,
      set: (value: number) => {
        values.top = Math.max(0, Math.min(value, height() - values.height));
      },
    },
    clientHeight: { configurable: true, get: () => values.height },
    scrollHeight: { configurable: true, get: height },
    scrollTo: {
      configurable: true,
      value: ({ top }: ScrollToOptions) => {
        element.scrollTop = top ?? values.top;
      },
    },
  });
  document.body.append(element);
  return element;
}

function userRow(element: HTMLElement, key: string, offsetTop: number): HTMLDivElement {
  const row = document.createElement("div");
  row.dataset.chatMessageRow = "";
  row.dataset.messageRole = "user";
  row.dataset.messageKey = key;
  Object.defineProperty(row, "offsetTop", { configurable: true, value: offsetTop });
  element.append(row);
  return row;
}

function composerGrows(element: HTMLElement, values: Geometry, by: number) {
  act(() => {
    element.dispatchEvent(new CustomEvent(COMPOSER_GROWTH_EVENT, { detail: by }));
  });
  values.scrollHeight += by;
  resized();
}

function resized() {
  act(() => {
    for (const callback of resizeCallbacks) callback([], {} as ResizeObserver);
  });
}

function setup(values: Geometry, options: { working?: boolean; resetKey?: string } = {}) {
  const element = scroller(values);
  const ref = { current: element };
  const view = renderHook(
    ({ working, resetKey }) => useConversationFollow(ref, { working, resetKey }),
    { initialProps: { working: options.working ?? false, resetKey: options.resetKey ?? crypto.randomUUID() } },
  );
  let detach = () => {};
  act(() => {
    detach = attachConversationFollow(element, view.result.current.control);
  });
  return { element, view, detach: () => detach() };
}

beforeEach(() => {
  frames = [];
  resizeCallbacks = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.push(callback);
    return frames.length;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: ResizeObserverCallback) {
        resizeCallbacks.push(callback);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("useConversationFollow", () => {
  it("starts out following a thread at its end", () => {
    const { view } = setup({ top: 1_000, height: 500, scrollHeight: 1_500 });

    expect(view.result.current.following).toBe(true);
    expect(view.result.current.released).toBe(false);
    expect(view.result.current.atEnd).toBe(true);
  });

  it("releases on a wheel up only when the content can scroll up", () => {
    const values = { top: 0, height: 500, scrollHeight: 500 };
    const { element, view } = setup(values);

    act(() => {
      fireEvent.wheel(element, { deltaY: -100 });
    });
    expect(view.result.current.following).toBe(true);

    values.scrollHeight = 2_000;
    values.top = 1_500;
    act(() => {
      fireEvent.wheel(element, { deltaY: -100 });
    });
    expect(view.result.current.released).toBe(true);
  });

  it("ignores a zoom wheel and a wheel an inner scroller takes", () => {
    const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
    const { element, view } = setup(values);
    const inner = document.createElement("pre");
    inner.style.overflowY = "auto";
    Object.defineProperties(inner, {
      scrollTop: { configurable: true, value: 40 },
      scrollHeight: { configurable: true, value: 400 },
      clientHeight: { configurable: true, value: 100 },
    });
    element.append(inner);

    act(() => {
      fireEvent.wheel(element, { deltaY: -100, ctrlKey: true });
      fireEvent.wheel(inner, { deltaY: -100 });
    });

    expect(view.result.current.following).toBe(true);
  });

  it("stays released at the end and re-arms only after leaving and coming back", () => {
    const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
    const { element, view } = setup(values);

    act(() => {
      fireEvent.keyDown(element, { key: "PageUp" });
    });
    expect(view.result.current.released).toBe(true);
    act(() => {
      fireEvent.scroll(element);
    });
    expect(view.result.current.released).toBe(true);

    values.top = 900;
    act(() => {
      fireEvent.scroll(element);
    });
    expect(view.result.current.atEnd).toBe(false);

    values.top = 1_480;
    act(() => {
      fireEvent.scroll(element);
    });
    expect(view.result.current.following).toBe(true);
  });

  it("keeps following through the end-band flicker of streamed text", () => {
    const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
    const { element, view } = setup(values);

    values.scrollHeight = 2_300;
    act(() => {
      fireEvent.scroll(element);
    });

    expect(view.result.current.following).toBe(true);
    resized();
    expect(values.top).toBe(1_800);
  });

  it("scrolls to the end when a footer or a notice grows while following", () => {
    const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
    setup(values);

    values.scrollHeight = 2_160;
    resized();

    expect(values.top).toBe(1_660);
  });

  it("holds the conversation still while the composer grows over it, then follows the next message", () => {
    const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
    const { element, view } = setup(values);
    resized();

    composerGrows(element, values, 80);
    expect(values.top).toBe(1_500);
    expect(view.result.current.following).toBe(true);
    act(() => {
      fireEvent.pointerDown(element, { button: 0 });
    });
    expect(view.result.current.following).toBe(true);

    composerGrows(element, values, -80);
    expect(values.top).toBe(1_500);
    expect(element.style.getPropertyValue(TIMELINE_ANCHOR_SPACE)).toBe("");

    composerGrows(element, values, 80);
    values.scrollHeight += 100;
    resized();
    expect(values.top).toBe(1_680);
  });

  it("stays still when the composer shrinks back at the very end, and uses up the room left first", () => {
    const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
    const { element } = setup(values);
    resized();
    composerGrows(element, values, 80);
    values.scrollHeight += 100;
    resized();

    composerGrows(element, values, -80);
    expect(values.top).toBe(1_680);
    expect(element.style.getPropertyValue(TIMELINE_ANCHOR_SPACE)).toBe("80px");
    composerGrows(element, values, 30);
    expect(values.top).toBe(1_680);
    expect(element.style.getPropertyValue(TIMELINE_ANCHOR_SPACE)).toBe("50px");

    values.scrollHeight += 20;
    resized();
    expect(values.top).toBe(1_680);
    values.scrollHeight += 100;
    resized();
    expect(element.style.getPropertyValue(TIMELINE_ANCHOR_SPACE)).toBe("");
    expect(values.top).toBe(values.scrollHeight - values.height);
  });

  it("does not follow growth once the reader has scrolled away", () => {
    const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
    const { element, view } = setup(values);
    act(() => {
      fireEvent.keyDown(element, { key: "Home" });
    });
    values.top = 200;

    values.scrollHeight = 2_400;
    resized();

    expect(values.top).toBe(200);
    expect(view.result.current.atEnd).toBe(false);
  });

  it("re-arms on Scroll to end and on a new turn", () => {
    const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
    const { element, view } = setup(values);
    act(() => {
      fireEvent.wheel(element, { deltaY: -100 });
    });
    values.top = 300;

    act(() => view.result.current.scrollToEnd());
    act(() => flushFrames());
    expect(view.result.current.following).toBe(true);
    expect(values.top).toBe(1_500);

    act(() => {
      fireEvent.wheel(element, { deltaY: -100 });
    });
    expect(view.result.current.released).toBe(true);
    act(() => view.result.current.followNewTurn());
    expect(view.result.current.following).toBe(true);
  });

  it("animates Scroll to end on the next frame, and jumps under reduced motion", () => {
    const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
    const { element, view } = setup(values);
    const behaviors: (ScrollBehavior | undefined)[] = [];
    Object.defineProperty(element, "scrollTo", {
      configurable: true,
      value: ({ top, behavior }: ScrollToOptions) => {
        behaviors.push(behavior);
        element.scrollTop = top ?? values.top;
      },
    });
    act(() => {
      fireEvent.wheel(element, { deltaY: -100 });
    });
    values.top = 200;

    act(() => view.result.current.scrollToEnd());
    expect(values.top).toBe(200);
    act(() => flushFrames());
    expect(behaviors).toEqual(["smooth"]);
    expect(values.top).toBe(1_500);

    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    act(() => {
      fireEvent.wheel(element, { deltaY: -100 });
    });
    values.top = 200;
    act(() => view.result.current.scrollToEnd());
    act(() => flushFrames());
    expect(behaviors.at(-1)).toBeUndefined();
  });

  it("releases on keys and clicks away from the end, but not at it", () => {
    const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
    const { element, view } = setup(values);

    act(() => {
      fireEvent.keyDown(element, { key: "End" });
      fireEvent.pointerDown(element, { button: 0, clientX: 10 });
    });
    expect(view.result.current.following).toBe(true);

    values.top = 1_000;
    act(() => {
      fireEvent.pointerDown(element, { button: 0, clientX: 10 });
    });
    expect(view.result.current.released).toBe(true);
  });

  it("counts a press on the scrollbar but not on the scroller's padding", () => {
    const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
    const { element, view } = setup(values);
    element.getBoundingClientRect = () => ({ left: 0, right: 400, width: 400, top: 0, bottom: 500, height: 500 }) as DOMRect;

    act(() => {
      fireEvent.pointerDown(element, { button: 0, clientX: 100 });
    });
    expect(view.result.current.following).toBe(true);

    act(() => {
      fireEvent.pointerDown(element, { button: 0, clientX: 395 });
    });
    expect(view.result.current.released).toBe(true);
  });

  it("leaves typing in a field inside the timeline alone", () => {
    const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
    const { element, view } = setup(values);
    const field = document.createElement("input");
    element.append(field);

    act(() => {
      fireEvent.keyDown(field, { key: "ArrowUp" });
    });

    expect(view.result.current.following).toBe(true);
  });

  it("anchors a new prompt near the top and follows on the first tool activity without moving the view", () => {
    const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
    const { element, view } = setup(values);
    userRow(element, "u1", 200);

    act(() => view.result.current.followNewTurn());
    userRow(element, "u2", 1_900);
    act(() => flushFrames());

    expect(view.result.current.anchored).toBe(true);
    expect(element.style.getPropertyValue(TIMELINE_ANCHOR_SPACE)).toBe("380px");
    expect(view.result.current.atEnd).toBe(true);
    expect(values.top).toBe(1_880);

    const reply = document.createElement("div");
    const tool = document.createElement("div");
    tool.dataset.toolName = "read_file";
    reply.append(tool);
    element.append(reply);
    values.scrollHeight = 2_040;
    resized();

    expect(view.result.current.following).toBe(true);
    expect(element.style.getPropertyValue(TIMELINE_ANCHOR_SPACE)).toBe("340px");
    expect(values.top).toBe(1_880);
  });

  it("follows the bottom once the new turn outgrows the room under its prompt", () => {
    const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
    const { element, view } = setup(values);
    act(() => view.result.current.followNewTurn());
    userRow(element, "u2", 1_900);
    act(() => flushFrames());
    expect(view.result.current.anchored).toBe(true);

    values.scrollHeight = 2_300;
    resized();
    expect(view.result.current.anchored).toBe(true);
    expect(element.style.getPropertyValue(TIMELINE_ANCHOR_SPACE)).toBe("80px");
    expect(values.top).toBe(1_880);

    values.scrollHeight = 2_500;
    resized();
    expect(view.result.current.following).toBe(true);
    expect(element.style.getPropertyValue(TIMELINE_ANCHOR_SPACE)).toBe("");
    expect(values.top).toBe(2_000);

    values.scrollHeight = 2_600;
    resized();
    expect(values.top).toBe(2_100);
  });

  it("keeps an anchored turn where it is while the composer grows over it", () => {
    const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
    const { element, view } = setup(values);
    act(() => view.result.current.followNewTurn());
    userRow(element, "u2", 1_900);
    act(() => flushFrames());
    resized();

    for (const by of [80, 400, -400, -80]) {
      composerGrows(element, values, by);
      expect(values.top).toBe(1_880);
      expect(view.result.current.anchored).toBe(true);
    }
    expect(element.style.getPropertyValue(TIMELINE_ANCHOR_SPACE)).toBe("380px");
  });

  it("follows the bottom when a notice grows over an anchored turn", () => {
    const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
    const { element, view } = setup(values);
    act(() => view.result.current.followNewTurn());
    userRow(element, "u2", 1_900);
    act(() => flushFrames());

    values.scrollHeight = 2_420;
    resized();

    expect(view.result.current.following).toBe(true);
    expect(values.top).toBe(1_920);
    expect(values.top).toBe(element.scrollHeight - values.height);
  });

  it("keeps an anchored turn still when the reader scrolls down past its end", () => {
    const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
    const { element, view } = setup(values);
    act(() => view.result.current.followNewTurn());
    userRow(element, "u2", 1_900);
    act(() => flushFrames());

    act(() => {
      fireEvent.wheel(element, { deltaY: 200 });
    });

    expect(view.result.current.following).toBe(true);
    expect(element.style.getPropertyValue(TIMELINE_ANCHOR_SPACE)).toBe("380px");
    expect(values.top).toBe(1_880);
  });

  it("follows as usual when no new prompt shows up", () => {
    const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
    const { element, view } = setup(values);
    userRow(element, "u1", 200);

    act(() => view.result.current.followNewTurn());
    values.scrollHeight = 2_100;
    act(() => flushFrames());

    expect(view.result.current.following).toBe(true);
    expect(values.top).toBe(1_600);
  });

  it("drops the anchor when the reader scrolls and keeps no blank space past what they see", () => {
    const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
    const { element, view } = setup(values);
    act(() => view.result.current.followNewTurn());
    userRow(element, "u2", 1_900);
    act(() => flushFrames());

    act(() => {
      fireEvent.wheel(element, { deltaY: -100 });
    });
    values.top = 1_000;
    act(() => {
      fireEvent.scroll(element);
    });

    expect(view.result.current.released).toBe(true);
    expect(element.style.getPropertyValue(TIMELINE_ANCHOR_SPACE)).toBe("");
  });

  it("holds a toggled disclosure unless a working turn is followed at its end", () => {
    const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
    const { view } = setup(values, { working: true });
    const fold = document.createElement("button");
    fold.dataset.testid = "worked-steps-toggle";
    const entry = document.createElement("button");

    expect(view.result.current.control.engine?.holdAnchor(fold)).toBe(false);
    expect(view.result.current.following).toBe(true);
    let held = false;
    act(() => {
      held = view.result.current.control.engine?.holdAnchor(entry) ?? false;
    });
    expect(held).toBe(true);
    expect(view.result.current.released).toBe(true);
  });

  it("scrolls the timeline from the prompt with Page Up and Page Down", () => {
    const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
    const surface = document.createElement("section");
    const element = scroller(values);
    surface.append(element);
    const shell = document.createElement("div");
    shell.setAttribute("data-composer-shell", "");
    const prompt = document.createElement("textarea");
    shell.append(prompt);
    surface.append(shell);
    document.body.append(surface);
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const view = renderHook(() => useConversationFollow({ current: element }, { working: false, resetKey: "page" }));
    act(() => {
      attachConversationFollow(element, view.result.current.control);
    });

    act(() => {
      fireEvent.keyDown(prompt, { key: "PageUp" });
    });
    expect(values.top).toBe(1_040);
    expect(view.result.current.released).toBe(true);

    act(() => {
      fireEvent.keyDown(prompt, { key: "PageDown" });
    });
    expect(values.top).toBe(1_500);
  });

  it("remembers where the reader left a thread and starts every new thread following", () => {
    let thread = "thread-a";
    const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
    const element = scroller(values);
    const view = renderHook(
      ({ resetKey }) => useConversationFollow({ current: element }, { working: false, resetKey }),
      { initialProps: { resetKey: "thread-a" } },
    );
    act(() => {
      attachConversationFollow(element, view.result.current.control, () => thread);
    });

    act(() => {
      fireEvent.wheel(element, { deltaY: -100 });
    });
    values.top = 400;
    act(() => {
      fireEvent.scroll(element);
    });
    rememberReadingPosition("thread-a", "m-3", 12);
    expect(restoredPosition("thread-a")).toEqual({ key: "m-3", offset: 12 });

    thread = "thread-b";
    view.rerender({ resetKey: "thread-b" });
    expect(view.result.current.following).toBe(true);
    expect(restoredPosition("thread-b")).toBeNull();

    thread = "thread-a";
    values.top = 1_490;
    act(() => {
      fireEvent.scroll(element);
    });
    expect(restoredPosition("thread-a")).toBeNull();
  });

  describe("while the panel is closed", () => {
    function hide(element: HTMLElement, values: Geometry) {
      const home = element.parentElement as HTMLElement;
      const shown = { ...values };
      element.remove();
      Object.assign(values, { top: 0, height: 0, scrollHeight: 0 });
      resized();
      act(() => {
        fireEvent.scroll(element);
      });
      return (next: Partial<Geometry> = {}) => {
        home.append(element);
        Object.assign(values, shown, next);
        act(() => {
          fireEvent.scroll(element);
        });
        resized();
      };
    }

    function readingAt(top: number) {
      const thread = crypto.randomUUID();
      const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
      const element = scroller(values);
      const view = renderHook(() => useConversationFollow({ current: element }, { working: false, resetKey: thread }));
      act(() => {
        attachConversationFollow(element, view.result.current.control, () => thread);
      });
      act(() => {
        fireEvent.wheel(element, { deltaY: -100 });
      });
      values.top = top;
      act(() => {
        fireEvent.scroll(element);
      });
      rememberReadingPosition(thread, "m-3", 12);
      return { element, view, values, thread };
    }

    it("keeps the place the reader left", () => {
      const { element, view, values, thread } = readingAt(400);

      const show = hide(element, values);
      expect(view.result.current.released).toBe(true);
      expect(view.result.current.atEnd).toBe(false);
      expect(restoredPosition(thread)).toEqual({ key: "m-3", offset: 12 });

      show();
      expect(values.top).toBe(400);
      expect(view.result.current.released).toBe(true);
      expect(view.result.current.atEnd).toBe(false);
      expect(restoredPosition(thread)).toEqual({ key: "m-3", offset: 12 });
    });

    it("goes on following, and shows the end of what arrived meanwhile", () => {
      const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
      const { element, view } = setup(values);

      const show = hide(element, values);
      expect(view.result.current.following).toBe(true);

      show({ scrollHeight: 5_000 });
      expect(view.result.current.following).toBe(true);
      expect(values.top).toBe(4_500);
    });

    it("keeps a new prompt where it was anchored", () => {
      const values = { top: 1_500, height: 500, scrollHeight: 2_000 };
      const { element, view } = setup(values);
      act(() => view.result.current.followNewTurn());
      userRow(element, "u2", 1_900);
      act(() => flushFrames());
      expect(view.result.current.anchored).toBe(true);

      const show = hide(element, values);
      expect(view.result.current.anchored).toBe(true);

      show();
      expect(view.result.current.anchored).toBe(true);
      expect(values.top).toBe(1_880);
    });
  });

  it("scrolls to the end itself before a list attaches", () => {
    const values = { top: 0, height: 500, scrollHeight: 2_000 };
    const element = scroller(values);
    const view = renderHook(() => useConversationFollow({ current: element }, { working: false, resetKey: "early" }));

    act(() => view.result.current.scrollToEnd());

    expect(values.top).toBe(1_500);
  });
});
