// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cyclePaneFocus, focusFallbackPane } from "./pane-focus";

function pane(name: string, inner: string, parent: HTMLElement = document.body) {
  const element = document.createElement("section");
  element.dataset.pane = name;
  element.innerHTML = inner;
  parent.appendChild(element);
  return element;
}

function layout() {
  const sidebar = pane("sidebar", '<div role="tree"><div tabindex="0">main.tex</div></div>');
  const editor = pane("editor", '<button type="button">Bold</button><div class="cm-content" tabindex="0"></div>');
  const preview = pane("preview", '<button type="button">Zoom in</button>');
  return {
    tree: sidebar.querySelector<HTMLElement>('[tabindex="0"]'),
    content: editor.querySelector<HTMLElement>(".cm-content"),
    zoom: preview.querySelector<HTMLElement>("button"),
    preview,
  };
}

beforeEach(() => {
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (this: Element) {
    return (this instanceof HTMLElement && this.hidden ? [] : [{ width: 10, height: 10 }]) as unknown as DOMRectList;
  });
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("cyclePaneFocus", () => {
  it("moves through the shown panes in order and wraps around", () => {
    const { tree, content, zoom } = layout();
    expect(cyclePaneFocus(false)).toBe(true);
    expect(document.activeElement).toBe(tree);
    cyclePaneFocus(false);
    expect(document.activeElement).toBe(content);
    cyclePaneFocus(false);
    expect(document.activeElement).toBe(zoom);
    cyclePaneFocus(false);
    expect(document.activeElement).toBe(tree);
  });

  it("goes backwards, starting from the last pane when nothing has focus", () => {
    const { tree, content, zoom } = layout();
    cyclePaneFocus(true);
    expect(document.activeElement).toBe(zoom);
    cyclePaneFocus(true);
    expect(document.activeElement).toBe(content);
    cyclePaneFocus(true);
    expect(document.activeElement).toBe(tree);
  });

  it("skips hidden panes and panes inside an inert region", () => {
    const { tree, content, preview } = layout();
    preview.hidden = true;
    const blocked = document.createElement("div");
    blocked.setAttribute("inert", "");
    document.body.appendChild(blocked);
    pane("dialog-behind", '<button type="button">Behind</button>', blocked);
    content?.focus();
    cyclePaneFocus(false);
    expect(document.activeElement).toBe(tree);
  });

  it("skips a hidden tab's controls inside a pane", () => {
    const assistant = pane(
      "assistant",
      '<div inert><textarea data-pane-focus></textarea></div><div><button type="button">Send</button><textarea data-pane-focus></textarea></div>',
    );
    cyclePaneFocus(false);
    expect(document.activeElement).toBe(assistant.querySelectorAll("textarea")[1]);
  });

  it("focuses the pane itself when nothing inside it can take focus", () => {
    const empty = pane("outline", "<p>No headings</p>");
    expect(cyclePaneFocus(false)).toBe(true);
    expect(document.activeElement).toBe(empty);
    expect(empty.getAttribute("tabindex")).toBe("-1");
  });

  it("reports that there is nowhere to go without panes", () => {
    expect(cyclePaneFocus(false)).toBe(false);
  });
});

describe("focusFallbackPane", () => {
  it("prefers the editor pane", () => {
    const { content } = layout();
    focusFallbackPane();
    expect(document.activeElement).toBe(content);
  });

  it("falls back to the first shown pane without an editor", () => {
    const sidebar = pane("sidebar", '<button type="button">New file</button>');
    pane("preview", '<button type="button">Zoom in</button>');
    focusFallbackPane();
    expect(document.activeElement).toBe(sidebar.querySelector("button"));
  });

  it("does nothing when no pane is shown", () => {
    const before = document.activeElement;
    focusFallbackPane();
    expect(document.activeElement).toBe(before);
  });
});
