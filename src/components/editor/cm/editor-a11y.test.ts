// @vitest-environment jsdom
import { setDiagnostics } from "@codemirror/lint";
import { EditorState } from "@codemirror/state";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en/editor.json" with { type: "json" };

const spoken = vi.hoisted(() => ({ announce: vi.fn() }));
vi.mock("@/components/ui/announcer", () => spoken);

import { editorAccessibility, editorAccessibleName } from "./editor-a11y";

const a11y = en.a11y;
const DOC = "first line\nsecond line\nthird line";
const views: EditorView[] = [];

function mount(path: string | null, doc = DOC) {
  const view = new EditorView({
    state: EditorState.create({ doc, extensions: [editorAccessibility, editorAccessibleName(path)] }),
    parent: document.body,
  });
  views.push(view);
  return view;
}

function press(view: EditorView, key: string, init: KeyboardEventInit = {}) {
  return runScopeHandlers(view, new KeyboardEvent("keydown", { key, ...init }), "editor");
}

function hintOf(view: EditorView) {
  return document.getElementById(view.contentDOM.getAttribute("aria-describedby") ?? "");
}

afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
  vi.clearAllMocks();
});

describe("editor accessibility", () => {
  it("names the editor after its file and describes how to leave it with Tab", () => {
    const view = mount("chapters/intro.tex");
    expect(view.contentDOM.getAttribute("aria-label")).toBe(a11y.editorLabel.replace("{{file}}", "intro.tex"));
    const hint = hintOf(view);
    expect(hint?.textContent).toBe(a11y.tabExit.replace("{{keys}}", "Ctrl+M"));
    expect(view.dom.contains(hint)).toBe(true);
  });

  it("calls an editor without a file just Editor", () => {
    expect(mount(null).contentDOM.getAttribute("aria-label")).toBe(a11y.editor);
  });

  it("gives every editor its own hint and removes it with the editor", () => {
    const first = mount("a.tex");
    const second = mount("b.tex");
    const secondHint = hintOf(second);
    expect(secondHint).not.toBeNull();
    expect(secondHint).not.toBe(hintOf(first));
    views.splice(views.indexOf(second), 1);
    second.destroy();
    expect(secondHint?.isConnected).toBe(false);
    expect(hintOf(first)?.isConnected).toBe(true);
  });

  it("turns Tab focus mode on and off with Ctrl+M and says which one is on", () => {
    const view = mount("a.tex");
    expect(press(view, "m", { ctrlKey: true })).toBe(true);
    expect(spoken.announce).toHaveBeenLastCalledWith(a11y.tabFocusOn);
    expect(press(view, "m", { ctrlKey: true })).toBe(true);
    expect(spoken.announce).toHaveBeenLastCalledWith(a11y.tabFocusOff);
  });

  it("moves between problems with F8 and Shift+F8 and reads each one out", () => {
    const view = mount("a.tex");
    view.dispatch(
      setDiagnostics(view.state, [
        { from: 11, to: 17, severity: "error", message: "Undefined control sequence" },
        { from: 11, to: 17, severity: "info", message: "Defined in another file" },
        { from: 23, to: 28, severity: "warning", message: "Overfull hbox" },
      ]),
    );
    expect(press(view, "F8")).toBe(true);
    expect(view.state.selection.main.from).toBe(11);
    expect(spoken.announce).toHaveBeenLastCalledWith(
      a11y.problem.error.replace("{{message}}", "Undefined control sequence"),
    );
    expect(press(view, "F8", { altKey: true })).toBe(true);
    expect(view.state.selection.main.from).toBe(23);
    expect(spoken.announce).toHaveBeenLastCalledWith(a11y.problem.warning.replace("{{message}}", "Overfull hbox"));
    expect(press(view, "F8", { shiftKey: true })).toBe(true);
    expect(view.state.selection.main.from).toBe(11);
    expect(spoken.announce).toHaveBeenCalledTimes(3);
  });

  it("stays quiet when there is no problem to move to", () => {
    const view = mount("a.tex");
    expect(press(view, "F8")).toBe(false);
    expect(press(view, "F8", { shiftKey: true })).toBe(false);
    expect(spoken.announce).not.toHaveBeenCalled();
  });
});
