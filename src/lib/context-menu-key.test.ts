// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { installContextMenuKey } from "./context-menu-key";

let uninstall: (() => void) | null = null;

afterEach(() => {
  uninstall?.();
  uninstall = null;
  document.body.replaceChildren();
});

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) };
}

function listen(element: HTMLElement): MouseEvent[] {
  const opened: MouseEvent[] = [];
  element.addEventListener("contextmenu", (event) => opened.push(event));
  return opened;
}

function focusedButton() {
  uninstall = installContextMenuKey(window);
  const button = document.createElement("button");
  button.getBoundingClientRect = () => rect(10, 20, 41, 12.4);
  document.body.append(button);
  button.focus();
  return { button, opened: listen(button) };
}

function press(target: Element, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

describe("opening a context menu from the keyboard", () => {
  it.each([{ key: "ContextMenu" }, { key: "F10", shiftKey: true }])("opens below the middle of the focused control on %o", (init) => {
    const { button, opened } = focusedButton();
    expect(press(button, init).defaultPrevented).toBe(true);
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ clientX: 31, clientY: 32, bubbles: true, cancelable: true });
  });

  it.each([{ key: "F10" }, { key: "Enter" }, { key: "Escape", shiftKey: true }])("leaves %o alone", (init) => {
    const { button, opened } = focusedButton();
    expect(press(button, init).defaultPrevented).toBe(false);
    expect(opened).toHaveLength(0);
  });

  it("leaves the key to a control that used it first, such as a terminal", () => {
    const { button, opened } = focusedButton();
    button.addEventListener("keydown", (event) => event.preventDefault());
    press(button, { key: "F10", shiftKey: true });
    expect(opened).toHaveLength(0);
  });

  it("opens at the text cursor in an editable area", () => {
    uninstall = installContextMenuKey(window);
    const editor = document.createElement("div");
    editor.contentEditable = "true";
    editor.tabIndex = 0;
    Object.defineProperty(editor, "isContentEditable", { value: true });
    editor.textContent = "Hello";
    editor.getBoundingClientRect = () => rect(0, 0, 600, 400);
    document.body.append(editor);
    editor.focus();
    const range = document.createRange();
    range.setStart(editor.firstChild as Text, 2);
    range.collapse(true);
    range.getClientRects = () => [rect(70, 100, 0, 16)] as unknown as DOMRectList;
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    const opened = listen(editor);
    press(editor, { key: "ContextMenu" });
    expect(opened[0]).toMatchObject({ clientX: 70, clientY: 108 });
  });

  it("stops listening once removed", () => {
    const { button, opened } = focusedButton();
    uninstall?.();
    uninstall = null;
    press(button, { key: "ContextMenu" });
    expect(opened).toHaveLength(0);
  });
});
