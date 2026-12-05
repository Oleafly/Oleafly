// @vitest-environment jsdom

import { defaultKeymap, history, undo } from "@codemirror/commands";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { pasteOrder } from "./paste-order";

const views: EditorView[] = [];

afterEach(() => {
  while (views.length > 0) views.pop()?.destroy();
});

function editor(doc: string): EditorView {
  const view = new EditorView({
    parent: document.body.appendChild(document.createElement("div")),
    state: EditorState.create({
      doc,
      selection: EditorSelection.cursor(doc.length),
      extensions: [history(), pasteOrder(), keymap.of(defaultKeymap)],
    }),
  });
  views.push(view);
  return view;
}

function stamp<T extends Event>(event: T, timeStamp: number): T {
  Object.defineProperty(event, "timeStamp", { value: timeStamp });
  return event;
}

function paste(view: EditorView, text: string, timeStamp: number): void {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: { getData: (type: string) => (type === "text/plain" ? text : ""), files: { length: 0 } },
  });
  view.contentDOM.dispatchEvent(stamp(event, timeStamp));
}

function key(view: EditorView, type: "keydown" | "keyup", name: string, timeStamp: number, code = name): void {
  view.contentDOM.dispatchEvent(stamp(new KeyboardEvent(type, { key: name, code, bubbles: true, cancelable: true }), timeStamp));
}

describe("pasteOrder", () => {
  it("applies the Backspaces a text expander sent before its paste even when the paste arrives first", async () => {
    const view = editor("Hello msas");
    paste(view, "MS-AS", 1000);
    expect(view.state.doc.toString()).toBe("Hello msasMS-AS");
    await Promise.resolve();
    for (let index = 0; index < 4; index += 1) {
      key(view, "keydown", "Backspace", 950);
      key(view, "keyup", "Backspace", 950);
    }
    key(view, "keyup", "v", 990, "KeyV");
    expect(view.state.doc.toString()).toBe("Hello MS-AS");
    expect(view.state.selection.main.head).toBe(11);
  });

  it("undoes the expansion in the steps the user took, with no empty step", async () => {
    const view = editor("Hello msas");
    paste(view, "MS-AS", 1000);
    await Promise.resolve();
    key(view, "keydown", "Backspace", 950);
    key(view, "keyup", "v", 990, "KeyV");
    expect(view.state.doc.toString()).toBe("Hello msaMS-AS");
    undo(view);
    expect(view.state.doc.toString()).toBe("Hello msa");
    undo(view);
    expect(view.state.doc.toString()).toBe("Hello msas");
  });

  it("leaves an ordinary paste and the typing after it alone", async () => {
    const view = editor("Hello ");
    paste(view, "world", 1000);
    await Promise.resolve();
    key(view, "keyup", "v", 990, "KeyV");
    key(view, "keydown", "Backspace", 1500);
    expect(view.state.doc.toString()).toBe("Hello worl");
  });

  it("keeps the paste where it is when the text changed before a late key came", async () => {
    const view = editor("Hello msas");
    paste(view, "MS-AS", 1000);
    await Promise.resolve();
    view.dispatch({ changes: { from: 0, insert: ">" } });
    key(view, "keydown", "Backspace", 950);
    key(view, "keyup", "v", 990, "KeyV");
    expect(view.state.doc.toString()).toBe(">Hello msasMS-A");
  });
});
