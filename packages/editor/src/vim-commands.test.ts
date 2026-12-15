// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { getCM, Vim, vim } from "@replit/codemirror-vim";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type HostActions, registerHostActions, unregisterHostActions } from "./host-save";
import "./vim-commands";

const views: EditorView[] = [];

function editor(actions: HostActions) {
  const view = new EditorView({
    state: EditorState.create({ doc: "text", extensions: [vim()] }),
    parent: document.body,
  });
  registerHostActions(view, actions);
  views.push(view);
  const cm = getCM(view);
  if (!cm?.state.vim) throw new Error("vim did not attach");
  return { view, cm: cm as Parameters<typeof Vim.handleEx>[0] };
}

afterEach(() => {
  for (const view of views.splice(0)) {
    unregisterHostActions(view);
    view.destroy();
  }
});

describe("vim ex commands", () => {
  it("saves on :w, closes on :q, and does both on :wq and :x", () => {
    const save = vi.fn();
    const close = vi.fn();
    const { cm } = editor({ save, close });

    Vim.handleEx(cm, "w");
    expect([save.mock.calls.length, close.mock.calls.length]).toEqual([1, 0]);
    Vim.handleEx(cm, "q");
    expect([save.mock.calls.length, close.mock.calls.length]).toEqual([1, 1]);
    Vim.handleEx(cm, "wq");
    expect([save.mock.calls.length, close.mock.calls.length]).toEqual([2, 2]);
    Vim.handleEx(cm, "x");
    expect([save.mock.calls.length, close.mock.calls.length]).toEqual([3, 3]);
  });

  it("does nothing for a host that cannot save or close", () => {
    const { cm } = editor({});
    expect(() => {
      Vim.handleEx(cm, "wq");
      Vim.handleEx(cm, "q");
    }).not.toThrow();
  });
});
