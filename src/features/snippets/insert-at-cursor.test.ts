import { buildLibrary, parseSnippetFile } from "@oleafly/snippets";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getEditorView: vi.fn(),
  isWysiwygActive: vi.fn(() => false),
  insertSnippet: vi.fn((..._args: unknown[]) => true),
  readClipboardText: vi.fn(async () => "copied"),
  editor: { isEditable: true, view: {} },
  takeSelection: vi.fn(() => ""),
  insertMarkdown: vi.fn(),
}));

vi.mock("@/components/editor/cm/controller", () => ({ getEditorView: mocks.getEditorView }));
vi.mock("@/components/editor/wysiwyg/controller", () => ({
  isWysiwygActive: mocks.isWysiwygActive,
  getWysiwygEditor: () => mocks.editor,
  getWysiwygInsertions: () => ({ takeSelection: mocks.takeSelection, insertMarkdown: mocks.insertMarkdown }),
}));
vi.mock("@/lib/clipboard", () => ({ readClipboardText: mocks.readClipboardText }));
vi.mock("@oleafly/editor/snippets/runtime", () => ({ insertSnippet: mocks.insertSnippet, snippetFitsAt: () => true }));

import { useFilesStore } from "@/store/files";
import { fitsAtCursor, insertSnippetAtCursor } from "./insert-at-cursor";
import { useSnippetStore } from "./store";

const FILES = [
  parseSnippetFile(
    JSON.stringify({
      "user.frac": { name: "Fraction", prefix: "//", body: `\\frac{\${1:a}}{\${2:b}}$0` },
      "user.mark": { name: "Highlight", body: "==$SELECTION==" },
      "user.quote": { name: "Quote", body: "> $CLIPBOARD" },
      "user.latex": { name: "Only LaTeX", body: { latex: "\\hl{$SELECTION}" } },
    }),
    "mine",
    "user",
  ),
];

const inserted = () => mocks.insertMarkdown.mock.calls.map(([, source, select]) => [source, select]);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isWysiwygActive.mockReturnValue(false);
  mocks.takeSelection.mockReturnValue("");
  mocks.editor.isEditable = true;
  useFilesStore.setState({ activePath: "main.md" });
  useSnippetStore.setState({ library: buildLibrary({ files: FILES, disabledCollections: new Set(), overrides: [], disabledRegex: new Set() }) });
});

describe("fitsAtCursor", () => {
  it("leaves out snippets for an environment in the Visual editor, which has none", () => {
    const mark = useSnippetStore.getState().library.byId("user.mark") ?? expect.fail("no snippet");
    mocks.isWysiwygActive.mockReturnValue(true);
    expect(fitsAtCursor(mark, "markdown")).toBe(true);
    expect(fitsAtCursor({ ...mark, inEnvironments: ["align"] }, "markdown")).toBe(false);
    expect(fitsAtCursor({ ...mark, notInEnvironments: ["align"] }, "markdown")).toBe(true);
  });
});

describe("insertSnippetAtCursor", () => {
  it("inserts a snippet with its fields in the source editor", () => {
    const record = useSnippetStore.getState().library.byId("user.frac");
    expect(insertSnippetAtCursor("missing")).toBe(false);
    mocks.getEditorView.mockReturnValue(null);
    expect(insertSnippetAtCursor("user.frac")).toBe(false);
    const view = { state: { selection: { main: { from: 2, to: 4 } } }, focus: vi.fn() };
    mocks.getEditorView.mockReturnValue(view);
    mocks.insertSnippet.mockReturnValueOnce(false);
    expect(insertSnippetAtCursor("user.frac")).toBe(false);
    expect(view.focus).not.toHaveBeenCalled();
    expect(insertSnippetAtCursor("user.frac")).toBe(true);
    expect(mocks.insertSnippet).toHaveBeenLastCalledWith(view, record, 2, 4, "palette");
    expect(view.focus).toHaveBeenCalledOnce();
    insertSnippetAtCursor("user.frac", "key");
    expect(mocks.insertSnippet).toHaveBeenLastCalledWith(view, record, 2, 4, "key");
  });

  it("wraps the selection in Visual mode, and unwraps it the second time", () => {
    mocks.isWysiwygActive.mockReturnValue(true);
    mocks.takeSelection.mockReturnValue("word");
    expect(insertSnippetAtCursor("user.mark")).toBe(true);
    mocks.takeSelection.mockReturnValue("==word==");
    insertSnippetAtCursor("user.mark");
    expect(inserted()).toEqual([
      ["==word==", { from: 2, to: 6 }],
      ["word", { from: 0, to: 4 }],
    ]);
    expect(mocks.insertSnippet).not.toHaveBeenCalled();
  });

  it("puts the cursor in the first field in Visual mode", () => {
    mocks.isWysiwygActive.mockReturnValue(true);
    insertSnippetAtCursor("user.mark");
    insertSnippetAtCursor("user.frac");
    expect(inserted()).toEqual([
      ["====", { from: 2, to: 2 }],
      ["\\frac{a}{b}", { from: 6, to: 7 }],
    ]);
  });

  it("reads the clipboard in Visual mode and leaves a read-only document alone", async () => {
    mocks.isWysiwygActive.mockReturnValue(true);
    insertSnippetAtCursor("user.quote");
    await vi.waitFor(() => expect(inserted()).toEqual([["> copied", { from: 8, to: 8 }]]));
    mocks.editor.isEditable = false;
    expect(insertSnippetAtCursor("user.mark")).toBe(false);
  });
});
