// @vitest-environment jsdom
import { autocompletion } from "@codemirror/autocomplete";
import { json } from "@codemirror/lang-json";
import { forceParsing } from "@codemirror/language";
import { getSearchQuery, search, searchPanelOpen } from "@codemirror/search";
import { EditorSelection, EditorState, type Extension } from "@codemirror/state";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { vscodeKeymap } from "./vscode-keymap";

const originalSave = useFilesStore.getState().saveActive;
const originalWrap = useSettingsStore.getState().setEditorLineWrap;
const saveActive = vi.fn(async () => {});
const setEditorLineWrap = vi.fn();
let view: EditorView;

function mount(doc: string, selection: EditorSelection = EditorSelection.single(0), extra: Extension = []) {
  view = new EditorView({
    state: EditorState.create({
      doc,
      selection,
      extensions: [vscodeKeymap, search(), autocompletion(), EditorState.allowMultipleSelections.of(true), extra],
    }),
    parent: document.body,
  });
}

function press(key: string, init: KeyboardEventInit = {}) {
  return runScopeHandlers(view, new KeyboardEvent("keydown", { key, ...init }), "editor");
}

function selected() {
  return view.state.selection.ranges.map((range) => [range.from, range.to]);
}

beforeEach(() => {
  useFilesStore.setState({ saveActive });
  useSettingsStore.setState({ editorLineWrap: false, setEditorLineWrap });
});

afterEach(() => {
  view.destroy();
  useFilesStore.setState({ saveActive: originalSave });
  useSettingsStore.setState({ setEditorLineWrap: originalWrap });
  vi.clearAllMocks();
});

describe("VS Code editor keys", () => {
  it("finds the next and previous match of the selected word with Ctrl+F3 and Ctrl+Shift+F3", () => {
    mount("alpha beta alpha beta alpha", EditorSelection.single(0, 5));
    expect(press("F3", { ctrlKey: true })).toBe(true);
    expect(selected()).toEqual([[11, 16]]);
    expect(press("F3", { ctrlKey: true })).toBe(true);
    expect(selected()).toEqual([[22, 27]]);
    expect(press("F3", { ctrlKey: true, shiftKey: true })).toBe(true);
    expect(selected()).toEqual([[11, 16]]);
  });

  it("leaves the selection and the search alone without a selection or with one that spans lines", () => {
    mount("alpha\nalpha");
    press("F3", { ctrlKey: true });
    expect(selected()).toEqual([[0, 0]]);
    view.dispatch({ selection: EditorSelection.single(0, 8) });
    press("F3", { ctrlKey: true });
    expect(selected()).toEqual([[0, 8]]);
    expect(getSearchQuery(view.state).search).toBe("");
  });

  it("selects every occurrence of the selection with Ctrl+F2", () => {
    mount("x y x y x", EditorSelection.single(0, 1));
    expect(press("F2", { ctrlKey: true })).toBe(true);
    expect(selected()).toEqual([
      [0, 1],
      [4, 5],
      [8, 9],
    ]);
  });

  it("copies the line with the Linux keys, Ctrl+Shift+Alt+Down and Up", () => {
    mount("one\ntwo");
    expect(press("ArrowDown", { ctrlKey: true, shiftKey: true, altKey: true })).toBe(true);
    expect(view.state.doc.toString()).toBe("one\none\ntwo");
    expect(press("ArrowUp", { ctrlKey: true, shiftKey: true, altKey: true })).toBe(true);
    expect(view.state.doc.toString()).toBe("one\none\none\ntwo");
  });

  it("expands the selection to the enclosing syntax with Shift+Alt+Right", () => {
    mount('{"a": [10, 20]}', EditorSelection.single(8), json());
    forceParsing(view, view.state.doc.length, 5000);
    expect(press("ArrowRight", { shiftKey: true, altKey: true })).toBe(true);
    expect(selected()).toEqual([[7, 9]]);
    expect(press("ArrowRight", { shiftKey: true, altKey: true })).toBe(true);
    expect(selected()).toEqual([[6, 14]]);
  });

  it("opens find with the replace field from Ctrl+H", () => {
    mount("alpha");
    expect(press("h", { ctrlKey: true })).toBe(true);
    expect(searchPanelOpen(view.state)).toBe(true);
  });

  it("starts completion with Ctrl+Space", () => {
    mount("alpha");
    expect(press(" ", { ctrlKey: true })).toBe(true);
  });

  it("toggles word wrap with Alt+Z and saves with Ctrl+S", () => {
    mount("alpha");
    expect(press("z", { altKey: true })).toBe(true);
    expect(setEditorLineWrap).toHaveBeenCalledWith(true);
    expect(press("s", { ctrlKey: true })).toBe(true);
    expect(saveActive).toHaveBeenCalledTimes(1);
  });
});
