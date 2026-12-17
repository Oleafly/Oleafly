// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import { parseMarkdownBody } from "./markdown/parse";
import { WYSIWYG_EXTENSIONS } from "./schema";

let editor: Editor | null = null;

function open(markdown: string): Editor {
  editor = new Editor({
    element: document.createElement("div"),
    extensions: WYSIWYG_EXTENSIONS,
    content: parseMarkdownBody(markdown).doc,
    enableCoreExtensions: { delete: false },
  });
  return editor;
}

function directed(instance: Editor): string[] {
  return [...instance.view.dom.querySelectorAll<HTMLElement>("[dir]")].map((element) => `${element.localName}:${element.dir}`);
}

afterEach(() => {
  editor?.destroy();
  editor = null;
});

describe("BlockDirection", () => {
  it("directs blocks, lists and quotes by their own text", () => {
    const instance = open("# مقدمه\n\nEnglish سلام.\n\n- مورد\n- English\n\n> نقل `code`\n");
    expect(directed(instance)).toEqual(["h1:rtl", "ul:rtl", "li:ltr", "blockquote:rtl", "p:rtl"]);
  });

  it("skips code when it reads a paragraph", () => {
    const instance = open("`npm` متن\n\n> نقل\n>\n> ```\n> سلام\n> ```\n");
    expect(directed(instance)).toEqual(["p:rtl", "blockquote:rtl", "p:rtl"]);
  });

  it("directs table cells but leaves the grid alone", () => {
    const instance = open("| نام | Age |\n|---|---|\n| علی | 23 |\n");
    expect(directed(instance)).toEqual(["p:rtl", "p:rtl"]);
  });

  it("follows edits without saving a direction", () => {
    const instance = open("Plain\n");
    expect(directed(instance)).toEqual([]);
    instance.commands.setContent({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "سلام" }] }, { type: "paragraph" }],
    });
    expect(directed(instance)).toEqual(["p:rtl", "p:rtl"]);
    instance.commands.setTextSelection(1);
    expect(JSON.stringify(instance.getJSON())).not.toContain('"dir"');
  });
});
