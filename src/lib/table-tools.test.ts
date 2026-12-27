// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const clipboard = vi.hoisted(() => ({ text: "", readClipboardText: vi.fn(), writeClipboardText: vi.fn() }));
vi.mock("@/lib/clipboard", () => ({ readClipboardText: clipboard.readClipboardText, writeClipboardText: clipboard.writeClipboardText }));

import { setEditorView } from "@/components/editor/cm/controller";
import { useToastStore } from "@/store/toast";
import { cursorInTable, runTableAction, TABLE_ACTION_GROUPS } from "./table-tools";

const TABLE = "\\begin{tabular}{ll}\nName & Age \\\\\nAnna & 3 \\\\\n\\end{tabular}\n";
let view: EditorView | null = null;

function open(doc: string, at: number, readOnly = false): EditorView {
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc, selection: { anchor: at }, extensions: EditorState.readOnly.of(readOnly) }),
  });
  setEditorView(view);
  return view;
}

const cells = () => (view?.state.doc.toString() ?? "").replace(/[ \t]+/gu, " ");
const toasts = () => useToastStore.getState().toasts;

beforeEach(() => {
  clipboard.text = "";
  clipboard.readClipboardText.mockReset().mockImplementation(async () => clipboard.text);
  clipboard.writeClipboardText.mockReset().mockImplementation(async (text: string) => {
    clipboard.text = text;
  });
  useToastStore.setState({ toasts: [] });
});

afterEach(() => {
  view?.destroy();
  view = null;
  setEditorView(null);
});

describe("table tools in the source", () => {
  it("lists every action once", () => {
    const actions = TABLE_ACTION_GROUPS.flat();
    expect(new Set(actions).size).toBe(actions.length);
  });

  it("knows when the cursor is in a table that can be edited", () => {
    expect(cursorInTable()).toBe(false);
    open(TABLE, TABLE.indexOf("Anna"));
    expect(cursorInTable()).toBe(true);
    view?.destroy();
    open(TABLE, TABLE.indexOf("Anna"), true);
    expect(cursorInTable()).toBe(false);
  });

  it("adds a row under the one with the cursor", async () => {
    open(TABLE, TABLE.indexOf("Name"));
    await runTableAction("rowBelow");
    expect(cells()).toMatch(/Name & Age \\\\\n\s*& \\\\\nAnna & 3/u);
    expect(toasts()).toEqual([]);
  });

  it("moves a column through the clipboard", async () => {
    open(TABLE, TABLE.indexOf("Age"));
    await runTableAction("copyColumn");
    expect(clipboard.text.trim().split("\n")).toEqual(["Age", "3"]);
    expect(cells()).toContain("Name & Age");
    await runTableAction("cutColumn");
    expect(cells()).not.toContain("Age");
    await runTableAction("pasteColumn");
    expect(cells()).toMatch(/Age/u);
    expect(cells()).toMatch(/Anna/u);
  });

  it("explains an empty clipboard and a cursor outside a table", async () => {
    open(`${TABLE}after`, TABLE.length + 1);
    await runTableAction("pasteColumn");
    await runTableAction("rowBelow");
    expect(toasts()).toHaveLength(2);
    expect(cells()).toContain("Anna & 3");
  });

  it("leaves a read-only file alone and reports a clipboard that fails", async () => {
    open(TABLE, TABLE.indexOf("Anna"), true);
    await runTableAction("deleteRow");
    expect(view?.state.doc.toString()).toBe(TABLE);
    view?.destroy();
    open(TABLE, TABLE.indexOf("Anna"));
    clipboard.readClipboardText.mockRejectedValueOnce(new Error("denied"));
    await runTableAction("pasteColumn");
    expect(toasts()).toHaveLength(1);
  });
});
