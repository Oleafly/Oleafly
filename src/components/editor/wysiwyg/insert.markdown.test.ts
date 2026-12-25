// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { createWysiwygExtensions, parseMarkdownBody, serializeMarkdownBody } from "@oleafly/wysiwyg";
import { visualInsertions } from "./insert";

let editors: Editor[] = [];

/** Opens Markdown with the text between `«` and `»` selected, or the cursor at `|`. */
function open(marked: string): Editor {
  const element = document.createElement("div");
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: createWysiwygExtensions(),
    content: parseMarkdownBody(marked.replace(/[«»|]/gu, (mark) => ({ "«": "\uE001", "»": "\uE002", "|": "\uE001" })[mark] ?? "")).doc,
    editorProps: { handleScrollToSelection: () => true },
  });
  editors.push(editor);
  const at = (mark: string) => {
    let found = -1;
    editor.state.doc.descendants((node, pos) => {
      const index = node.isText ? (node.text ?? "").indexOf(mark) : -1;
      if (index >= 0) found = pos + index;
    });
    if (found >= 0) editor.view.dispatch(editor.state.tr.delete(found, found + 1));
    return found;
  };
  const from = at("\uE001");
  const to = at("\uE002");
  editor.commands.setTextSelection({ from, to: to < 0 ? from : to });
  return editor;
}

const source = (editor: Editor) => serializeMarkdownBody(editor.getJSON()).trimEnd();
const selected = ({ state }: Editor) => state.doc.textBetween(state.selection.from, state.selection.to);

afterEach(() => {
  for (const editor of editors) editor.destroy();
  editors = [];
  document.body.replaceChildren();
});

describe("Markdown in the Visual editor", () => {
  it.each([
    ["a «word» b", "word"],
    ["## A «title»", "title"],
    ["a **«bold»** b", "**bold**"],
    ["«one\n\ntwo»", "one\n\ntwo"],
    ["a« word »b", "word"],
    ["a «*x* »b", "*x*"],
    ["a| b", ""],
  ])("reads the selection of %s", (marked, expected) => {
    expect(visualInsertions.takeSelection(open(marked).view)).toBe(expected);
  });

  it("wraps the selected text, keeps it selected and undoes in one step", () => {
    const editor = open("a «word» b");
    visualInsertions.insertMarkdown(editor.view, "**word**", { from: 2, to: 6 });
    expect(source(editor)).toBe("a **word** b");
    expect(selected(editor)).toBe("word");
    visualInsertions.insertMarkdown(editor.view, "word", { from: 0, to: 4 });
    expect(source(editor)).toBe("a word b");
    editor.commands.undo();
    expect(source(editor)).toBe("a **word** b");
  });

  it("puts the cursor where the text goes, in its style", () => {
    const editor = open("a | b");
    visualInsertions.insertMarkdown(editor.view, "****", { from: 2, to: 2 });
    editor.commands.insertContent("x");
    expect(source(editor)).toBe("a **x** b");
  });

  it("keeps what it can't show as it was written", () => {
    const editor = open("a «word» b");
    visualInsertions.insertMarkdown(editor.view, "[word]{.mark}", { from: 1, to: 5 });
    expect(source(editor)).toBe("a [word]{.mark} b");
    const callout = open("a\n\n«word»");
    visualInsertions.insertMarkdown(callout.view, "::: {.callout-note}\nword\n:::", { from: 20, to: 24 });
    expect(source(callout)).toBe("a\n\n::: {.callout-note}\nword\n:::");
  });
});
