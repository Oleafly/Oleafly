// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { createWysiwygExtensions } from "@oleafly/wysiwyg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PasteOrder } from "./paste-order";

let editors: Editor[] = [];

beforeEach(() => {
  if (typeof ClipboardEvent === "undefined") vi.stubGlobal("ClipboardEvent", class extends Event {});
});

afterEach(() => {
  for (const editor of editors) editor.destroy();
  editors = [];
  vi.unstubAllGlobals();
});

function mount(html: string): Editor {
  const element = document.createElement("div");
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: [...createWysiwygExtensions(), PasteOrder],
    content: html,
    editorProps: { handleScrollToSelection: () => true },
  });
  editor.commands.setTextSelection(editor.state.doc.content.size - 1);
  editors.push(editor);
  return editor;
}

function stamp<T extends Event>(event: T, timeStamp: number): T {
  Object.defineProperty(event, "timeStamp", { value: timeStamp });
  return event;
}

function paste(editor: Editor, text: string, timeStamp: number): void {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: { getData: (type: string) => (type === "text/plain" ? text : ""), files: { length: 0 } },
  });
  editor.view.dom.dispatchEvent(stamp(event, timeStamp));
}

function key(editor: Editor, type: "keydown" | "keyup", name: string, timeStamp: number, code = name): void {
  editor.view.dom.dispatchEvent(stamp(new KeyboardEvent(type, { key: name, code, bubbles: true, cancelable: true }), timeStamp));
}

function deleteBackward(editor: Editor): void {
  const head = editor.state.selection.head;
  editor.view.dispatch(editor.state.tr.delete(head - 1, head));
}

describe("PasteOrder", () => {
  it("takes a paste back for the keys pressed before it and pastes again after them", async () => {
    const editor = mount("<p>Hello msas</p>");
    paste(editor, "MS-AS", 1000);
    expect(editor.getText()).toBe("Hello msasMS-AS");
    await Promise.resolve();
    key(editor, "keydown", "Backspace", 950);
    expect(editor.getText()).toBe("Hello msas");
    for (let index = 0; index < 4; index += 1) deleteBackward(editor);
    key(editor, "keyup", "v", 990, "KeyV");
    expect(editor.getText()).toBe("Hello MS-AS");
  });

  it("leaves a paste alone when nothing was pressed before it", async () => {
    const editor = mount("<p>Hello,</p>");
    paste(editor, "world", 1000);
    await Promise.resolve();
    key(editor, "keyup", "v", 990, "KeyV");
    key(editor, "keydown", "Backspace", 1500);
    expect(editor.getText()).toBe("Hello,world");
  });

  it("keeps the paste when the document changed after it", async () => {
    const editor = mount("<p>Hello msas</p>");
    paste(editor, "MS-AS", 1000);
    await Promise.resolve();
    editor.view.dispatch(editor.state.tr.insertText(">", 1));
    key(editor, "keydown", "Backspace", 950);
    expect(editor.getText()).toBe(">Hello msasMS-AS");
  });
});
