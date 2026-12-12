// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, type ReactNode, type RefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComposerHandleContract } from "@/components/ai/composer/contract";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import enNotes from "@/i18n/locales/en/notes.json" with { type: "json" };
import { CollapsePromptButton, GlowFrame, PromptDock, type PromptDockHandle } from "./AgentPrompt";
import { useShortcutStore } from "@/store/shortcuts";
import "./tests/setup";
import { useNotesPrefsStore } from "@/store/notes-prefs";

interface FakeAnimation {
  element: Element;
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
  cancel: ReturnType<typeof vi.fn>;
  finished: Promise<void>;
  finish: () => void;
  fail: () => void;
}

let animations: FakeAnimation[] = [];
let scope: HTMLDivElement;

interface Overrides {
  working?: boolean;
  onStop?: () => void;
  shortcutScope?: RefObject<HTMLElement | null>;
  keepMounted?: boolean;
  logo?: ReactNode;
}

const BOX = "Box";

function Panel({ dock }: Readonly<{ dock: RefObject<PromptDockHandle | null> }>) {
  return (
    <div data-chat-composer>
      <div data-composer-shell data-testid="shell">
        <textarea aria-label={BOX} />
        <CollapsePromptButton onCollapse={() => dock.current?.collapse()} />
      </div>
      <div data-testid="strip" />
    </div>
  );
}

function fakeHandle(): ComposerHandleContract & { focus: ReturnType<typeof vi.fn>; isEmpty: ReturnType<typeof vi.fn> } {
  return {
    focus: vi.fn(() => box().focus()),
    setCaret: vi.fn(),
    insertText: vi.fn(),
    openFilePicker: vi.fn(),
    isEmpty: vi.fn(() => box().value.trim() === ""),
    shellElement: () => screen.queryByTestId("shell"),
  };
}

function setup(overrides: Overrides = {}, handle: ComposerHandleContract | null = fakeHandle()) {
  const dock = createRef<PromptDockHandle>();
  const composer = { current: handle };
  const tree = (next: Overrides) => (
    <PromptDock
      handle={dock}
      detail="Built-in"
      logo={next.logo}
      working={next.working ?? false}
      onStop={next.onStop}
      shortcutScope={next.shortcutScope}
      composer={composer}
      keepMounted={next.keepMounted}
    >
      <Panel dock={dock} />
    </PromptDock>
  );
  const view = render(tree(overrides));
  return {
    dock,
    composer,
    rerender: (next: Overrides) => view.rerender(tree({ ...overrides, ...next })),
    unmount: view.unmount,
  };
}

function box(): HTMLTextAreaElement {
  return screen.getByLabelText(BOX) as HTMLTextAreaElement;
}

function root() {
  return document.querySelector("[data-prompt-state]") as HTMLElement;
}

function parts() {
  const [morph, panel, pill] = Array.from(root().children) as HTMLElement[];
  const shell = screen.getByTestId("shell");
  return { morph, panel, pill, shell };
}

function pill() {
  return screen.getByRole("button", { name: `${enNotes.assistant.label} Built-in` });
}

function collapseButton() {
  return screen.getByRole("button", { name: enNotes.prompt.collapse });
}

function press(init: KeyboardEventInit, target: HTMLElement = scope) {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

function withAnimations() {
  Element.prototype.animate = function animate(keyframes, options) {
    let finish = () => {};
    let fail = () => {};
    const finished = new Promise<void>((resolve, reject) => {
      finish = resolve;
      fail = () => reject(new Error("cancelled"));
    });
    const entry: FakeAnimation = {
      element: this,
      keyframes: keyframes as Keyframe[],
      options: options as KeyframeAnimationOptions,
      cancel: vi.fn(),
      finished,
      finish,
      fail,
    };
    animations.push(entry);
    return entry as unknown as Animation;
  };
}

function rect(element: Element, x: number, y: number, width: number, height: number) {
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue(new DOMRect(x, y, width, height));
}

const initialPrefs = useNotesPrefsStore.getState();

beforeEach(() => {
  useNotesPrefsStore.setState(initialPrefs, true);
  localStorage.clear();
  animations = [];
  scope = document.createElement("div");
  document.body.append(scope);
});

afterEach(() => {
  scope.remove();
  Reflect.deleteProperty(Element.prototype, "animate");
  Reflect.deleteProperty(window, "matchMedia");
  vi.restoreAllMocks();
});

describe("the assistant dock", () => {
  it("starts open, collapses to a pill naming the assistant and remembers it", async () => {
    const user = userEvent.setup();
    setup();
    expect(root()).toHaveAttribute("data-prompt-state", "expanded");
    expect(collapseButton()).toHaveAttribute("aria-expanded", "true");
    await user.click(collapseButton());
    expect(root()).toHaveAttribute("data-prompt-state", "collapsed");
    expect(useNotesPrefsStore.getState().promptCollapsed).toBe(true);
    expect(pill()).toHaveAttribute("aria-expanded", "false");
    const { panel } = parts();
    expect(panel).toHaveAttribute("inert");
    expect(screen.queryByRole("button", { name: enAi.composer.stop })).toBeNull();
  });

  it("opens again from the pill and focuses the composer through its handle", async () => {
    const user = userEvent.setup();
    useNotesPrefsStore.getState().set("promptCollapsed", true);
    const handle = fakeHandle();
    setup({}, handle);
    expect(root()).toHaveAttribute("data-prompt-state", "collapsed");
    await user.click(pill());
    expect(root()).toHaveAttribute("data-prompt-state", "expanded");
    expect(useNotesPrefsStore.getState().promptCollapsed).toBe(false);
    expect(handle.focus).toHaveBeenCalled();
    expect(box()).toHaveFocus();
    expect(parts().pill).toHaveAttribute("inert");
  });

  it("focuses a composer that mounts after the dock opens through its marker, unless the person has moved on", async () => {
    useNotesPrefsStore.getState().set("promptCollapsed", true);
    const dock = createRef<PromptDockHandle>();
    const tree = (ready: boolean) => (
      <PromptDock handle={dock} detail="Built-in" working={false} composer={{ current: null }}>
        {ready && (
          <div data-composer-shell>
            <textarea aria-label={BOX} />
          </div>
        )}
      </PromptDock>
    );
    const view = render(tree(false));
    act(() => dock.current?.expand(true));
    expect(screen.queryByLabelText(BOX)).toBeNull();
    view.rerender(tree(true));
    await act(async () => {});
    expect(box()).toHaveFocus();

    act(() => dock.current?.collapse());
    view.rerender(tree(false));
    const elsewhere = document.body.appendChild(document.createElement("input"));
    act(() => dock.current?.expand(true));
    elsewhere.focus();
    view.rerender(tree(true));
    await act(async () => {});
    expect(elsewhere).toHaveFocus();
    elsewhere.remove();
  });

  it("mounts what it holds only once opened, or while asked to keep it", () => {
    useNotesPrefsStore.getState().set("promptCollapsed", true);
    const { dock, rerender } = setup();
    expect(screen.queryByLabelText(BOX)).toBeNull();
    rerender({ keepMounted: true });
    expect(box()).toBeInTheDocument();
    rerender({ keepMounted: false });
    expect(screen.queryByLabelText(BOX)).toBeNull();
    act(() => dock.current?.expand(false));
    act(() => dock.current?.collapse());
    expect(box()).toBeInTheDocument();
  });

  it("opens and focuses through its handle, or only opens", () => {
    useNotesPrefsStore.getState().set("promptCollapsed", true);
    const handle = fakeHandle();
    const { dock } = setup({}, handle);
    act(() => dock.current?.expand(false));
    expect(root()).toHaveAttribute("data-prompt-state", "expanded");
    expect(handle.focus).not.toHaveBeenCalled();
    act(() => dock.current?.expand(true));
    expect(handle.focus).toHaveBeenCalledOnce();
    act(() => dock.current?.collapse());
    expect(root()).toHaveAttribute("data-prompt-state", "collapsed");
    act(() => dock.current?.expand(true));
    expect(box()).toHaveFocus();
  });

  it("toggles with Mod+J, collapsing only while the composer is empty", () => {
    const handle = fakeHandle();
    setup({ shortcutScope: { current: scope } }, handle);
    fireEvent.change(box(), { target: { value: "Draft" } });
    const blocked = press({ key: "j", ctrlKey: true });
    expect(blocked.defaultPrevented).toBe(true);
    expect(root()).toHaveAttribute("data-prompt-state", "expanded");
    expect(box()).toHaveFocus();
    expect(handle.isEmpty).toHaveBeenCalled();

    fireEvent.change(box(), { target: { value: "   " } });
    press({ key: "J", ctrlKey: true });
    expect(root()).toHaveAttribute("data-prompt-state", "collapsed");

    press({ key: "j", ctrlKey: true });
    expect(root()).toHaveAttribute("data-prompt-state", "expanded");
    expect(box()).toHaveFocus();
  });

  it("folds with Mod+J pressed in its own composer, which sits outside the note's scroll area", () => {
    setup({ shortcutScope: { current: scope } });
    expect(scope.contains(box())).toBe(false);
    box().focus();
    const folded = press({ key: "j", ctrlKey: true }, box());
    expect(folded.defaultPrevented).toBe(true);
    expect(root()).toHaveAttribute("data-prompt-state", "collapsed");
    press({ key: "j", ctrlKey: true });
    expect(root()).toHaveAttribute("data-prompt-state", "expanded");
  });

  it("toggles once for one press when the note's scroll area holds the prompt", () => {
    setup({ shortcutScope: { current: document.body } });
    press({ key: "j", ctrlKey: true }, box());
    expect(root()).toHaveAttribute("data-prompt-state", "collapsed");
  });

  it("asks the composer whether it is empty rather than reading its text", () => {
    const handle = fakeHandle();
    handle.isEmpty.mockReturnValue(false);
    setup({ shortcutScope: { current: scope } }, handle);
    press({ key: "j", ctrlKey: true });
    expect(root()).toHaveAttribute("data-prompt-state", "expanded");
    handle.isEmpty.mockReturnValue(true);
    fireEvent.change(box(), { target: { value: "Text the handle says is not there" } });
    press({ key: "j", ctrlKey: true });
    expect(root()).toHaveAttribute("data-prompt-state", "collapsed");
  });

  it("reads the composer behind its marker when there is no handle", () => {
    setup({ shortcutScope: { current: scope } }, null);
    fireEvent.change(box(), { target: { value: "Draft" } });
    press({ key: "j", ctrlKey: true });
    expect(root()).toHaveAttribute("data-prompt-state", "expanded");
    expect(box()).toHaveFocus();
    fireEvent.change(box(), { target: { value: "" } });
    press({ key: "j", ctrlKey: true });
    expect(root()).toHaveAttribute("data-prompt-state", "collapsed");
    press({ key: "j", ctrlKey: true });
    expect(box()).toHaveFocus();
  });

  it("ignores J without the modifier or with another one", () => {
    setup({ shortcutScope: { current: scope } });
    for (const init of [
      { key: "j" },
      { key: "j", metaKey: true },
      { key: "j", ctrlKey: true, shiftKey: true },
      { key: "j", ctrlKey: true, altKey: true },
      { key: "k", ctrlKey: true },
    ]) {
      expect(press(init).defaultPrevented).toBe(false);
    }
    expect(root()).toHaveAttribute("data-prompt-state", "expanded");
  });

  it("uses Command on a Mac and names the shortcut the way the shortcut store does", () => {
    const { unmount } = render(<CollapsePromptButton onCollapse={vi.fn()} />);
    expect(screen.getByRole("button", { name: enNotes.prompt.collapse })).toHaveAttribute("aria-keyshortcuts", "Control+J");
    unmount();
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    const mac = render(<CollapsePromptButton onCollapse={vi.fn()} />);
    expect(screen.getByRole("button", { name: enNotes.prompt.collapse })).toHaveAttribute("aria-keyshortcuts", "Meta+J");
    mac.unmount();
    setup({ shortcutScope: { current: scope } });
    expect(press({ key: "j", ctrlKey: true }).defaultPrevented).toBe(false);
    expect(root()).toHaveAttribute("data-prompt-state", "expanded");
    press({ key: "j", metaKey: true });
    expect(root()).toHaveAttribute("data-prompt-state", "collapsed");
  });

  it("follows the Ask agent shortcut set in Settings", () => {
    useShortcutStore.getState().setBinding("notesAskAgent", { key: "k", mod: true, shift: true });
    try {
      const label = render(<CollapsePromptButton onCollapse={vi.fn()} />);
      expect(screen.getByRole("button", { name: enNotes.prompt.collapse })).toHaveAttribute(
        "aria-keyshortcuts",
        "Control+Shift+K",
      );
      label.unmount();
      setup({ shortcutScope: { current: scope } });
      expect(press({ key: "j", ctrlKey: true }).defaultPrevented).toBe(false);
      expect(root()).toHaveAttribute("data-prompt-state", "expanded");
      press({ key: "K", ctrlKey: true, shiftKey: true });
      expect(root()).toHaveAttribute("data-prompt-state", "collapsed");
    } finally {
      useShortcutStore.getState().resetAll();
    }
  });

  it("listens for Mod+J only inside its own note and stops when it closes", () => {
    const { rerender } = setup({ shortcutScope: { current: null } });
    press({ key: "j", ctrlKey: true });
    expect(root()).toHaveAttribute("data-prompt-state", "expanded");
    rerender({ shortcutScope: { current: scope } });
    press({ key: "j", ctrlKey: true });
    expect(root()).toHaveAttribute("data-prompt-state", "collapsed");
    rerender({ shortcutScope: undefined });
    press({ key: "j", ctrlKey: true });
    expect(root()).toHaveAttribute("data-prompt-state", "collapsed");
  });

  it("hands focus back to where it was when Mod+J closes it", () => {
    const editor = document.createElement("button");
    document.body.append(editor);
    useNotesPrefsStore.getState().set("promptCollapsed", true);
    setup({ shortcutScope: { current: document.body } });
    act(() => editor.focus());
    press({ key: "j", ctrlKey: true }, editor);
    expect(box()).toHaveFocus();
    press({ key: "j", ctrlKey: true }, box());
    expect(root()).toHaveAttribute("data-prompt-state", "collapsed");
    expect(editor).toHaveFocus();
    editor.remove();
  });

  it("moves focus to the pill when the place it came from is gone", () => {
    const editor = document.createElement("button");
    document.body.append(editor);
    useNotesPrefsStore.getState().set("promptCollapsed", true);
    setup({ shortcutScope: { current: document.body } });
    act(() => editor.focus());
    press({ key: "j", ctrlKey: true }, editor);
    editor.remove();
    press({ key: "j", ctrlKey: true }, box());
    expect(pill()).toHaveFocus();
  });

  it("lands on the pill after the collapse button, which goes away", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(collapseButton());
    expect(pill()).toHaveFocus();
  });

  it("leaves focus alone when it was outside the dock", () => {
    const editor = document.createElement("button");
    document.body.append(editor);
    setup({ shortcutScope: { current: document.body } });
    act(() => editor.focus());
    press({ key: "j", ctrlKey: true }, editor);
    expect(root()).toHaveAttribute("data-prompt-state", "collapsed");
    expect(editor).toHaveFocus();
    editor.remove();
  });

  it("shows the agent's logo in the pill when there is one", () => {
    useNotesPrefsStore.getState().set("promptCollapsed", true);
    setup({ logo: <svg data-testid="agent-logo" /> });
    expect(pill()).toContainElement(screen.getByTestId("agent-logo"));
    expect(pill().querySelector(".lucide-sparkles")).toBeNull();
  });

  it("marks itself working so the glow turns on", () => {
    const { rerender } = setup();
    expect(root()).not.toHaveAttribute("data-working");
    rerender({ working: true });
    expect(root()).toHaveAttribute("data-working", "true");
    expect(root()).not.toHaveAttribute("data-offscreen");
  });

  it("marks itself off screen while it works out of view, and drops the mark once it stops", () => {
    let report: IntersectionObserverCallback = () => {};
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
        constructor(callback: IntersectionObserverCallback) {
          report = callback;
        }
      },
    );
    const { rerender } = setup({ working: true });
    act(() => report([{ target: root(), isIntersecting: false } as unknown as IntersectionObserverEntry], {} as IntersectionObserver));
    expect(root()).toHaveAttribute("data-offscreen", "true");
    act(() => report([{ target: root(), isIntersecting: true } as unknown as IntersectionObserverEntry], {} as IntersectionObserver));
    expect(root()).not.toHaveAttribute("data-offscreen");
    act(() => report([{ target: root(), isIntersecting: false } as unknown as IntersectionObserverEntry], {} as IntersectionObserver));
    rerender({ working: false });
    expect(root()).not.toHaveAttribute("data-offscreen");
    vi.unstubAllGlobals();
  });

  it("shows a spinner and Stop in the pill while the assistant works", async () => {
    const user = userEvent.setup();
    useNotesPrefsStore.getState().set("promptCollapsed", true);
    const onStop = vi.fn();
    const { rerender } = setup({ onStop });
    expect(screen.queryByRole("button", { name: enAi.composer.stop })).toBeNull();
    expect(pill().querySelector(".lucide-sparkles")).not.toBeNull();
    rerender({ working: true });
    expect(pill().querySelector(".animate-spin")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: enAi.composer.stop }));
    expect(onStop).toHaveBeenCalledOnce();
    expect(root()).toHaveAttribute("data-prompt-state", "collapsed");
    rerender({ working: true, onStop: undefined });
    expect(screen.queryByRole("button", { name: enAi.composer.stop })).toBeNull();
  });

  it("morphs the composer into the pill: content out, shell resized, pill in, then clean up", async () => {
    withAnimations();
    const user = userEvent.setup();
    setup();
    const { morph, panel, pill: pillElement, shell } = parts();
    rect(root(), 100, 500, 800, 120);
    rect(shell, 164, 520, 672, 100);
    rect(pillElement, 660, 584, 240, 36);
    shell.style.borderTopLeftRadius = "22px";
    pillElement.style.borderTopLeftRadius = "9999px";
    await user.click(collapseButton());

    expect(animations.map((animation) => animation.element)).toEqual([panel, morph, pillElement]);
    const [out, shellMotion, arrive] = animations;
    expect(out.keyframes.map((frame) => frame.opacity)).toEqual([1, 0]);
    expect(out.options).toMatchObject({ duration: 90 });
    expect(shellMotion.keyframes).toEqual([
      { opacity: 1, transform: "translate(64px, 20px)", width: "672px", height: "100px", borderRadius: "22px" },
      { opacity: 1, transform: "translate(560px, 84px)", width: "240px", height: "36px", borderRadius: "18px" },
    ]);
    expect(shellMotion.options).toEqual({
      duration: 260,
      delay: 50,
      easing: "cubic-bezier(0.32, 0.72, 0, 1)",
      fill: "both",
    });
    expect(arrive.keyframes.map((frame) => frame.opacity)).toEqual([0, 1]);
    expect(arrive.options).toMatchObject({ delay: 230, fill: "backwards" });

    await act(async () => {
      for (const animation of animations) animation.finish();
    });
    for (const animation of animations) expect(animation.cancel).toHaveBeenCalledOnce();
  });

  it("measures the card behind the handle even when it is not the composer's last child", async () => {
    withAnimations();
    const user = userEvent.setup();
    setup();
    const { morph, shell } = parts();
    rect(root(), 0, 0, 800, 200);
    rect(shell, 40, 20, 600, 120);
    rect(screen.getByTestId("strip"), 40, 140, 600, 30);
    await user.click(collapseButton());
    const motion = animations.find((animation) => animation.element === morph);
    expect(motion?.keyframes[0]).toMatchObject({ transform: "translate(40px, 20px)", width: "600px", height: "120px" });
  });

  it("falls back to the marked card when the handle has no shell", async () => {
    withAnimations();
    const user = userEvent.setup();
    setup({}, { ...fakeHandle(), shellElement: () => null });
    const { morph, shell } = parts();
    rect(root(), 0, 0, 800, 200);
    rect(shell, 10, 10, 500, 90);
    await user.click(collapseButton());
    const motion = animations.find((animation) => animation.element === morph);
    expect(motion?.keyframes[0]).toMatchObject({ transform: "translate(10px, 10px)", width: "500px", height: "90px" });
  });

  it("grows from where the shell is when the person reverses mid-way", async () => {
    withAnimations();
    const user = userEvent.setup();
    setup();
    const { morph, panel, pill: pillElement } = parts();
    rect(root(), 0, 0, 800, 120);
    rect(morph, 300, 40, 400, 60);
    await user.click(collapseButton());
    const first = [...animations];
    await user.click(pill());
    for (const animation of first) expect(animation.cancel).toHaveBeenCalledOnce();
    const second = animations.slice(3);
    expect(second.map((animation) => animation.element)).toEqual([pillElement, morph, panel]);
    expect(second[1].keyframes[0]).toMatchObject({ transform: "translate(300px, 40px)", width: "400px", height: "60px" });

    await act(async () => {
      for (const animation of first) animation.finish();
    });
    for (const animation of second) expect(animation.cancel).not.toHaveBeenCalled();
    await act(async () => {
      second[0].fail();
    });
    for (const animation of second) expect(animation.cancel).not.toHaveBeenCalled();
  });

  it("snaps without motion when the person prefers reduced motion", async () => {
    withAnimations();
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as unknown as typeof window.matchMedia;
    const user = userEvent.setup();
    setup();
    await user.click(collapseButton());
    expect(root()).toHaveAttribute("data-prompt-state", "collapsed");
    expect(animations).toEqual([]);
    expect(window.matchMedia).toHaveBeenCalledWith("(prefers-reduced-motion: reduce)");
  });

  it("stops a running morph when it closes", async () => {
    withAnimations();
    const user = userEvent.setup();
    const view = setup();
    await user.click(collapseButton());
    view.unmount();
    for (const animation of animations) expect(animation.cancel).toHaveBeenCalledOnce();
  });
});

describe("the working glow", () => {
  it("frames only what it wraps, with the ring as a hidden layer", () => {
    render(
      <GlowFrame>
        <div data-testid="card" />
      </GlowFrame>,
    );
    const frame = screen.getByTestId("card").parentElement;
    expect(frame).toHaveClass("note-prompt-glow");
    expect(frame?.querySelector("[data-glow-ring]")).toHaveAttribute("aria-hidden", "true");
  });

  it("pauses the spin in the pill and off screen, because the spin leaves its play state to those rules", () => {
    const css = readFileSync(resolve(__dirname, "notes.css"), "utf8").replaceAll("\r\n", "\n");
    const spins = [...css.matchAll(/[^{}]+\{([^{}]*)\}/gu)].map((rule) => rule[1]).filter((body) => body.includes("note-glow-spin"));
    expect(spins).toHaveLength(1);
    expect(spins[0]).not.toMatch(/(?:^|[\s;])animation(?:-play-state)?\s*:/u);
    expect(css).toContain(
      '[data-prompt-state="collapsed"] .note-prompt-glow-ring::before,\n[data-prompt-state][data-offscreen] .note-prompt-glow-ring::before {\n  animation-play-state: paused;\n}',
    );
  });
});
