// @vitest-environment jsdom
import type { Editor } from "@tiptap/core";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { loadNamespace } from "@/i18n";
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import enEditor from "@/i18n/locales/en/editor.json" with { type: "json" };
import enNotes from "@/i18n/locales/en/notes.json" with { type: "json" };
import { NoteReview } from "./NoteReview";
import "./tests/setup";

const suggestions = vi.hoisted(() => ({
  acceptActive: vi.fn(),
  acceptAll: vi.fn(),
  moveReview: vi.fn(),
  rejectActive: vi.fn(),
  rejectAll: vi.fn(),
  undoReject: vi.fn(),
}));

vi.mock("./note-suggestions", () => suggestions);

beforeAll(async () => {
  await loadNamespace("editor");
});

afterEach(() => {
  vi.clearAllMocks();
});

function editorStub(dom: HTMLElement = document.createElement("div")): Editor {
  return { isDestroyed: false, view: { dom, focus: vi.fn() }, on: vi.fn(), off: vi.fn() } as unknown as Editor;
}

function scrollRefTo(element: HTMLElement | null) {
  const ref = createRef<HTMLElement>();
  Object.assign(ref, { current: element });
  return ref;
}

function at(element: Element, top: number, bottom: number) {
  (element as HTMLElement).getBoundingClientRect = () => ({ top, bottom, left: 0, right: 600, width: 600, height: bottom - top, x: 0, y: top, toJSON: () => ({}) });
}

describe("NoteReview", () => {
  it("sits in the layout as a bar with text on every button instead of floating over the note", () => {
    const { container } = render(<NoteReview editor={editorStub()} review={{ count: 2, index: 0, activeId: "change-1" }} scrollRef={scrollRefTo(null)} />);
    const bar = container.querySelector<HTMLElement>("[data-note-review]");
    expect(bar?.className).not.toMatch(/\b(fixed|absolute|sticky)\b/);
    expect(bar?.style.top).toBe("");
    for (const button of screen.getAllByRole("button")) expect(button.textContent?.trim()).not.toBe("");
    expect(bar?.querySelector("[class*='ring-'],[class*='outline-']")).toBeNull();
  });

  it("settles and steps through changes from the bar", () => {
    const editor = editorStub();
    const beforeAcceptAll = vi.fn();
    render(
      <NoteReview
        editor={editor}
        review={{ count: 2, index: 0, activeId: "change-1" }}
        scrollRef={scrollRefTo(null)}
        canUndo
        beforeAcceptAll={beforeAcceptAll}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: enEditor.inlineAi.accept }));
    fireEvent.click(screen.getByRole("button", { name: enEditor.inlineAi.reject }));
    fireEvent.click(screen.getByRole("button", { name: enNotes.review.acceptAll }));
    fireEvent.click(screen.getByRole("button", { name: enNotes.review.rejectAll }));
    fireEvent.click(screen.getByRole("button", { name: enCommon.actions.next }));
    fireEvent.click(screen.getByRole("button", { name: enEditor.diff.previous }));
    fireEvent.click(screen.getByRole("button", { name: enNotes.review.undo }));
    expect(suggestions.acceptActive).toHaveBeenCalledWith(editor);
    expect(suggestions.rejectActive).toHaveBeenCalledWith(editor);
    expect(beforeAcceptAll).toHaveBeenCalledOnce();
    expect(suggestions.acceptAll).toHaveBeenCalledWith(editor);
    expect(suggestions.rejectAll).toHaveBeenCalledWith(editor);
    expect(suggestions.moveReview).toHaveBeenCalledWith(editor, 1);
    expect(suggestions.moveReview).toHaveBeenCalledWith(editor, -1);
    expect(suggestions.undoReject).toHaveBeenCalledWith(editor);
    expect(editor.view.focus).toHaveBeenCalledTimes(5);
  });

  it("scrolls the active change back into view when the docked panels grow over the space it had", () => {
    const callbacks: (() => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          callbacks.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
    const scroller = document.createElement("div");
    const dom = document.createElement("div");
    const active = document.createElement("span");
    active.className = "note-diff-active";
    active.scrollIntoView = vi.fn();
    dom.append(active);
    scroller.append(dom);
    let height = 500;
    Object.defineProperty(scroller, "clientHeight", { get: () => height });
    at(scroller, 0, 500);
    at(active, 300, 320);
    try {
      render(<NoteReview editor={editorStub(dom)} review={{ count: 1, index: 0, activeId: "change-1" }} scrollRef={scrollRefTo(scroller)} />);
      height = 250;
      at(scroller, 0, 250);
      act(() => {
        for (const callback of callbacks) callback();
      });
      expect(active.scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
      vi.mocked(active.scrollIntoView).mockClear();
      height = 600;
      at(scroller, 0, 600);
      act(() => {
        for (const callback of callbacks) callback();
      });
      expect(active.scrollIntoView).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
