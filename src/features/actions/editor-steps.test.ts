// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useFilesStore } from "@/store/files";
import { loadNamespace } from "@/i18n";
import type { EditorSpot } from "./context";
import { putText, runAssistantStep, runSnippetStep } from "./editor-steps";

const mocks = vi.hoisted(() => ({ visual: false, editor: null as object | null, view: null as unknown, insert: vi.fn(), snippet: vi.fn((_id: string) => true), provider: true, handoff: vi.fn() }));
vi.mock("@/components/editor/wysiwyg/controller", () => ({ isWysiwygActive: () => mocks.visual, getWysiwygEditor: () => mocks.editor }));
vi.mock("@/components/editor/cm/controller", () => ({ getEditorView: () => mocks.view, insertAtCursor: mocks.insert }));
vi.mock("@/features/assistant-handoff", () => ({ ensureAiProviderOrOpenSettings: async () => mocks.provider, handoffToAssistant: mocks.handoff }));
vi.mock("@/features/snippets/insert-at-cursor", () => ({ insertSnippetAtCursor: mocks.snippet }));
vi.mock("@/features/snippets/store", () => ({ snippetsReady: async () => undefined }));
vi.mock("@oleafly/editor", async (original) => ({ ...(await original<typeof import("@oleafly/editor")>()), loadSnippetRuntime: async () => undefined }));

const spot = (rest: Partial<EditorSpot> = {}): EditorSpot => ({ path: "main.tex", text: "", from: 0, to: 0, line: 1, column: 1, word: "", visual: false, ...rest });
let view: EditorView;

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(mocks, { visual: false, editor: null, provider: true });
  view = new EditorView({ state: EditorState.create({ doc: "one two one", selection: { anchor: 4, head: 7 } }), parent: document.body });
  mocks.view = view;
  useFilesStore.setState({ projectId: "p", activePath: "main.tex" });
});
afterEach(() => view.destroy());

describe("text in the code editor", () => {
  it("replaces the selected text where it is now, and selects what came in", () => {
    view.dispatch({ changes: { from: 0, insert: "before " } });
    expect(putText("2", spot({ text: "two", from: 4, to: 7 }), "replace")).toBe("placed");
    expect(view.state.doc.toString()).toBe("before one 2 one");
    expect(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)).toBe("2");
  });

  it("never guesses between two places, or without a selection", () => {
    view.dispatch({ changes: { from: 0, insert: "x" } });
    expect(putText("1", spot({ text: "one", from: 0, to: 3 }), "replace")).toBe("changed");
    expect(putText("1", spot({ text: "gone", from: 0, to: 4 }), "replace")).toBe("changed");
    expect(putText("1", spot(), "replace")).toBe("changed");
    expect(view.state.doc.toString()).toBe("xone two one");
  });

  it("goes in behind the selection, and nowhere in another file or without an editor", () => {
    expect(putText("!", spot(), "insert")).toBe("placed");
    expect(view.state.doc.toString()).toBe("one two! one");
    expect(putText("!", spot({ path: "other.tex" }), "insert")).toBe("nowhere");
    expect(putText("!", null, "insert")).toBe("nowhere");
    expect(putText("!", spot({ visual: true }), "insert")).toBe("nowhere");
    mocks.view = null;
    expect(putText("!", spot(), "insert")).toBe("nowhere");
  });
});

describe("text in Visual view", () => {
  const visual = (selected: string, rest: object = {}) => {
    const setTextSelection = vi.fn();
    mocks.visual = true;
    mocks.editor = { isEditable: true, state: { selection: { from: 2, to: 2 + selected.length }, doc: { textBetween: () => selected } }, commands: { setTextSelection }, ...rest };
    return setTextSelection;
  };

  it("replaces the selection only while it is the same", () => {
    visual("two");
    expect(putText("2", spot({ text: "two", visual: true }), "replace")).toBe("placed");
    expect(mocks.insert).toHaveBeenCalledWith("2");
    expect(putText("2", spot({ text: "other", visual: true }), "replace")).toBe("changed");
    expect(mocks.insert).toHaveBeenCalledTimes(1);
  });

  it("goes in behind the selection", () => {
    const setTextSelection = visual("two");
    expect(putText("!", spot({ visual: true }), "insert")).toBe("placed");
    expect(setTextSelection).toHaveBeenCalledWith(5);
    visual("");
    expect(putText("!", spot({ visual: true }), "insert")).toBe("placed");
  });

  it("goes nowhere when the view can't be edited or the run began in Code view", () => {
    visual("two", { isEditable: false });
    expect(putText("!", spot({ visual: true }), "insert")).toBe("nowhere");
    visual("two");
    expect(putText("!", spot(), "insert")).toBe("nowhere");
  });
});

it("a snippet step says when the snippet couldn't go in", async () => {
  await loadNamespace("automation");
  expect(await runSnippetStep("s")).toBeNull();
  mocks.snippet.mockReturnValueOnce(false);
  expect(await runSnippetStep("s")).toBe("Oleafly couldn't insert the snippet. Put the cursor in the editor first.");
});

it("an assistant step prefills the composer without auto-sending", async () => {
  await loadNamespace("automation");
  expect(await runAssistantStep("Check this paragraph")).toBeNull();
  expect(mocks.handoff).toHaveBeenCalledWith("Check this paragraph", { autoSend: false });
  mocks.provider = false;
  expect(await runAssistantStep("Check this paragraph")).toBe("The assistant isn't set up yet.");
});
