// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { mathMacrosIn } from "@oleafly/editor/math-macros";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import { projectMathMacros } from "./math-macros";

const DEFINE = String.raw`\newcommand{\E}{\mathbb{E}}`;
let view: EditorView | null = null;

function texts(next: Record<string, string>) {
  useIndexStore.setState({ texts: next } as never);
}

function mount(path: string): EditorView {
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc: String.raw`$\E$`, extensions: projectMathMacros(path) }),
  });
  return view;
}

const known = (editor: EditorView) => mathMacrosIn(editor.state).prelude(String.raw`\E`).macros.length > 0;

beforeEach(() => {
  vi.useFakeTimers();
  useFilesStore.setState({ projectId: "sync", mainDoc: "main.tex" } as never);
  useIndexStore.setState({ intelligenceState: { status: "not_run", identity: null, data: null, stale: false } } as never);
  texts({ "main.tex": "" });
});

afterEach(() => {
  view?.destroy();
  view = null;
  vi.useRealTimers();
});

describe("projectMathMacros", () => {
  it("starts with the macros the project already has", () => {
    texts({ "main.tex": DEFINE });
    expect(known(mount("one.tex"))).toBe(true);
  });

  it("follows a definition once typing pauses", () => {
    const editor = mount("one.tex");
    vi.runAllTimers();
    texts({ "main.tex": DEFINE.slice(0, -1) });
    vi.advanceTimersByTime(200);
    texts({ "main.tex": DEFINE });
    vi.advanceTimersByTime(200);
    expect(known(editor)).toBe(false);
    vi.advanceTimersByTime(100);
    expect(known(editor)).toBe(true);
  });

  it("leaves the editor alone when only other text changed", () => {
    texts({ "main.tex": DEFINE });
    const editor = mount("one.tex");
    vi.runAllTimers();
    const dispatch = vi.spyOn(editor, "dispatch");
    texts({ "main.tex": `${DEFINE} more text` });
    useIndexStore.setState({ building: true } as never);
    vi.runAllTimers();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("waits while an input method is composing", () => {
    const editor = mount("one.tex");
    vi.runAllTimers();
    const composing = vi.spyOn(editor, "composing", "get").mockReturnValue(true);
    texts({ "main.tex": DEFINE });
    vi.advanceTimersByTime(900);
    expect(known(editor)).toBe(false);
    composing.mockReturnValue(false);
    vi.advanceTimersByTime(300);
    expect(known(editor)).toBe(true);
  });

  it("stops with the editor", () => {
    const editor = mount("one.tex");
    const dispatch = vi.spyOn(editor, "dispatch");
    editor.destroy();
    view = null;
    texts({ "main.tex": DEFINE });
    vi.runAllTimers();
    expect(dispatch).not.toHaveBeenCalled();
  });
});
