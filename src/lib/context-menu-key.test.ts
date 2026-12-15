// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { installContextMenuKey, installWebViewMenuGuard } from "./context-menu-key";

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

describe("keeping WebKit's own menu out of the app", () => {
  function rightClick(target: Element): MouseEvent {
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  }

  function mount(html: string): HTMLElement {
    uninstall = installWebViewMenuGuard(window);
    const root = document.createElement("div");
    root.innerHTML = html;
    document.body.append(root);
    return root;
  }

  it("hides the built-in menu, with its Reload item, where the app has no menu of its own", () => {
    const root = mount('<div class="pdf-page"><canvas></canvas></div><button>Compile</button>');
    expect(rightClick(root.querySelector("canvas") as Element).defaultPrevented).toBe(true);
    expect(rightClick(root.querySelector("button") as Element).defaultPrevented).toBe(true);
  });

  it("keeps the native menu for text fields, the editor, images and links, but not other controls", () => {
    const root = mount(
      '<input value="x"><input type="search"><textarea></textarea><input type="checkbox"><input type="range"><select><option>a</option></select><div contenteditable="true"><span>typed</span></div><img alt="figure"><a href="https://example.com">link</a>',
    );
    for (const selector of ["input", "input[type=search]", "textarea", "[contenteditable=true] span", "img", "a"]) {
      expect(rightClick(root.querySelector(selector) as Element).defaultPrevented).toBe(false);
    }
    for (const selector of ["input[type=checkbox]", "input[type=range]", "select"]) {
      expect(rightClick(root.querySelector(selector) as Element).defaultPrevented).toBe(true);
    }
  });

  it("keeps the native menu on selected text only when the click lands inside the selection", () => {
    const root = mount('<p><span id="picked">selected words</span> <span id="other">other words</span></p><div id="margin"></div>');
    const picked = root.querySelector("#picked") as HTMLElement;
    const other = root.querySelector("#other") as HTMLElement;
    document.getSelection()?.selectAllChildren(picked);
    const at = (node: Node) => {
      const range = document.createRange();
      const text = node.firstChild;
      if (text) range.setStart(text, 2);
      else range.setStart(node, 0);
      return range;
    };
    const points: Record<string, Node> = { "1": picked, "2": other, "3": root.querySelector("#margin") as Node };
    Object.defineProperty(document, "caretRangeFromPoint", {
      configurable: true,
      value: (x: number) => at(points[String(x)]),
    });
    const clickAt = (target: Element, x: number) => {
      const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: 1 });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(clickAt(picked, 1)).toBe(false);
    expect(clickAt(other, 2)).toBe(true);
    expect(clickAt(root.querySelector("#margin") as Element, 3)).toBe(true);
    Reflect.deleteProperty(document, "caretRangeFromPoint");
    expect(clickAt(picked, 1)).toBe(true);
    document.getSelection()?.removeAllRanges();
  });

  it("leaves menus the app already opened alone, and stops once uninstalled", () => {
    const root = mount("<div><span>row</span></div>");
    const row = root.querySelector("span") as HTMLElement;
    let seen: boolean | null = null;
    row.addEventListener("contextmenu", (event) => event.preventDefault());
    window.addEventListener("contextmenu", (event) => (seen = event.defaultPrevented), { once: true });
    expect(rightClick(row).defaultPrevented).toBe(true);
    expect(seen).toBe(true);
    uninstall?.();
    uninstall = null;
    const plain = document.createElement("div");
    document.body.append(plain);
    expect(rightClick(plain).defaultPrevented).toBe(false);
  });
});
