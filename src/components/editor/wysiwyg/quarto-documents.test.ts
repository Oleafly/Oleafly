// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { createMarkdownSourceSnapshot, parseMarkdownBody, WYSIWYG_EXTENSIONS } from "@oleafly/wysiwyg";
import { afterEach, describe, expect, it } from "vitest";
import { noteSourceOf, VISUAL_DIALECT } from "@/components/notes/note-live-doc";
import { markdownMathRanges } from "./markdown-source";

const DOCUMENTS = import.meta.glob<string>("../../../../packages/wysiwyg/src/markdown/__fixtures__/kitchen-sink.*", {
  query: "?raw",
  import: "default",
  eager: true,
});
const MARKER = "Ж";
const MARKDOWN_NORMALIZATIONS: readonly [string, string][] = [
  ["Setext heading\n--------------", "## Setext heading"],
  ['"Title").\nSecond line', '"Title"). Second line'],
  ["[Quarto][quarto]", "[Quarto](https://quarto.org)"],
];
const editors: Editor[] = [];

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

function open(raw: string) {
  const { doc, frontmatter, separator, layout } = parseMarkdownBody(raw, { preservedInlineRanges: markdownMathRanges(raw) });
  const editor = new Editor({ element: document.createElement("div"), extensions: WYSIWYG_EXTENSIONS, content: doc });
  editors.push(editor);
  const snapshot = createMarkdownSourceSnapshot(layout, editor.getJSON());
  return { editor, save: () => noteSourceOf(editor.state.doc, frontmatter, separator, snapshot, VISUAL_DIALECT) };
}

function typeIntoEveryBlock(editor: Editor): number {
  const ends: number[] = [];
  editor.state.doc.descendants((node, position) => {
    if (node.isTextblock && node.content.size > 0) ends.push(position + node.nodeSize - 1);
    return !node.isTextblock;
  });
  for (const end of ends.reverse()) editor.view.dispatch(editor.state.tr.insertText(MARKER, end));
  return ends.length;
}

describe.each(Object.entries(DOCUMENTS))("Visual mode on %s", (_name, raw) => {
  it("writes the document back unchanged when nothing is edited", () => {
    expect(open(raw).save()).toBe(raw);
  });

  it("changes only the typed text when every block is edited", () => {
    const { editor, save } = open(raw);
    const typed = typeIntoEveryBlock(editor);
    const saved = save();
    expect(typed).toBeGreaterThan(20);
    expect(saved.split(MARKER).length - 1).toBe(typed);
    expect(saved.replaceAll(MARKER, "")).toBe(
      MARKDOWN_NORMALIZATIONS.reduce((expected, [from, to]) => expected.replace(from, to), raw),
    );
  });
});
