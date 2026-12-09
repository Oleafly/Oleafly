// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  COMPOSER_CONTROL,
  COMPOSER_ICON_WIDTH,
  composerControlWidth,
  composerLabelWidth,
  focusComposerPrompt,
  usePromptFocusReturn,
} from "./composer-control";

afterEach(() => {
  document.body.innerHTML = "";
});

function composer(text: string): { prompt: HTMLTextAreaElement; trigger: HTMLButtonElement } {
  const shell = document.createElement("div");
  shell.setAttribute("data-composer-shell", "");
  const prompt = document.createElement("textarea");
  prompt.value = text;
  const trigger = document.createElement("button");
  shell.append(prompt, trigger);
  document.body.append(shell);
  return { prompt, trigger };
}

describe("composer control look", () => {
  it("is 1.75rem tall, rounded, with rem text and no outline or ring", () => {
    const classes = COMPOSER_CONTROL.split(" ");
    expect(classes).toEqual(expect.arrayContaining(["h-7", "rounded-lg", "px-2", "gap-1.5", "text-sm", "font-medium"]));
    expect(classes).toContain("focus-visible:bg-focus");
    expect(classes.some((name) => /(?:^|:)(?:ring|outline)/u.test(name))).toBe(false);
  });
});

describe("composerControlWidth", () => {
  it("adds padding, the icon, the label and the chevron with the gaps between them", () => {
    const label = composerLabelWidth("Medium");
    expect(composerControlWidth({ label: "Medium" })).toBe(16 + label + 6 + 14);
    expect(composerControlWidth({ label: "Medium", icon: true })).toBe(16 + 16 + 6 + label + 6 + 14);
    expect(composerControlWidth({ label: "Medium", chevron: false })).toBe(16 + label);
  });

  it("caps a long label and falls back to an icon button when there is nothing to show", () => {
    expect(composerControlWidth({ label: "x".repeat(200), maxLabel: 100 })).toBe(16 + 100 + 6 + 14);
    expect(composerControlWidth({ chevron: false })).toBe(COMPOSER_ICON_WIDTH);
  });

  it("counts wide characters wider than Latin ones", () => {
    expect(composerLabelWidth("中文")).toBeGreaterThan(composerLabelWidth("ab"));
  });
});

describe("focusComposerPrompt", () => {
  it("focuses the prompt of the composer around the control, with the caret at the end", () => {
    const { prompt, trigger } = composer("Hello there");
    expect(focusComposerPrompt(trigger)).toBe(true);
    expect(document.activeElement).toBe(prompt);
    expect(prompt.selectionStart).toBe(11);
    expect(prompt.selectionEnd).toBe(11);
  });

  it("leaves focus alone outside a composer", () => {
    const outside = document.createElement("button");
    document.body.append(outside);
    expect(focusComposerPrompt(outside)).toBe(false);
    expect(focusComposerPrompt(null)).toBe(false);
  });
});

describe("usePromptFocusReturn", () => {
  it("returns focus to the prompt after a close, but not after a click elsewhere", () => {
    const { prompt, trigger } = composer("Draft");
    const { result } = renderHook(() => usePromptFocusReturn({ current: trigger }));

    const closed = new Event("focus", { cancelable: true });
    result.current.onCloseAutoFocus(closed);
    expect(closed.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(prompt);

    prompt.blur();
    result.current.onInteractOutside({ target: document.body });
    const outside = new Event("focus", { cancelable: true });
    result.current.onCloseAutoFocus(outside);
    expect(outside.defaultPrevented).toBe(false);
    expect(document.activeElement).not.toBe(prompt);

    result.current.onInteractOutside({ target: document.body });
    result.current.arm();
    const again = new Event("focus", { cancelable: true });
    result.current.onCloseAutoFocus(again);
    expect(again.defaultPrevented).toBe(true);
  });

  it("still returns focus to the prompt when the control's own trigger closes it", () => {
    const { prompt, trigger } = composer("Draft");
    const icon = document.createElement("span");
    trigger.append(icon);
    const { result } = renderHook(() => usePromptFocusReturn({ current: trigger }));

    result.current.onInteractOutside({ target: icon });
    const closed = new Event("focus", { cancelable: true });
    result.current.onCloseAutoFocus(closed);
    expect(closed.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(prompt);
  });
});
