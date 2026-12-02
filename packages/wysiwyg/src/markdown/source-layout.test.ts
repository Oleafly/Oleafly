// @vitest-environment jsdom
import { Editor, type JSONContent } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import { WYSIWYG_EXTENSIONS } from "../schema";
import { parseMarkdownBody } from "./parse";
import { serializeMarkdownBody } from "./serialize";
import { createMarkdownSourceSnapshot, markdownPreservedRanges } from "./source-layout";

const SOURCE = `# Úvod {#sec:uvod}

<!-- TODO: doplnit zdroje před odevzdáním -->

Jak uvádí [@novak2020, s. 3], papír se skládá z vrcholů[^1] <!-- ověřit -->.
Viz také @dvorak_2019 a [-@svoboda2021].

Platí 1 < 2, 5 * 3 a ~přibližně~ a <!--
víceřádkový komentář
--> konec.

* první
* druhá

| A | B |
|---|---|
| 1 | 2 |

\`\`\`
<!-- ne komentář --> [@ne]
\`\`\`

Odkaz na [manuál][man] a ![Obrázek](obr.png){width=50%}

\\newpage

[man]: https://example.com/manual

[^1]: Poznámka pod čarou.
`;

const editors: Editor[] = [];

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

function load(source: string) {
  const { doc, layout } = parseMarkdownBody(source);
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: WYSIWYG_EXTENSIONS,
    content: doc,
  });
  editors.push(editor);
  const snapshot = createMarkdownSourceSnapshot(layout, editor.getJSON());
  expect(snapshot).not.toBeNull();
  return { editor, snapshot };
}

function topLevelPosition(editor: Editor, predicate: (text: string) => boolean): number {
  let found = -1;
  editor.state.doc.forEach((node, offset) => {
    if (found < 0 && predicate(node.textContent)) found = offset;
  });
  expect(found).toBeGreaterThanOrEqual(0);
  return found;
}

describe("Markdown source-preserving serialization", () => {
  it("writes an unedited document back byte for byte", () => {
    const { editor, snapshot } = load(SOURCE);
    expect(serializeMarkdownBody(editor.getJSON(), snapshot)).toBe(SOURCE);
  });

  it("rewrites only the edited heading", () => {
    const { editor, snapshot } = load(SOURCE);
    editor.commands.insertContentAt(2, "X");
    expect(serializeMarkdownBody(editor.getJSON(), snapshot)).toBe(
      SOURCE.replace("# Úvod {#sec:uvod}", "# ÚXvod {#sec:uvod}"),
    );
  });

  it("keeps citations, footnotes, comments and < in an edited paragraph", () => {
    const { editor, snapshot } = load(SOURCE);
    const at = topLevelPosition(editor, (text) => text.startsWith("Jak uvádí"));
    editor.commands.insertContentAt(at + 1, "Ano. ");
    const edited = SOURCE.replace(
      "Jak uvádí [@novak2020, s. 3], papír se skládá z vrcholů[^1] <!-- ověřit -->.\nViz",
      "Ano. Jak uvádí [@novak2020, s. 3], papír se skládá z vrcholů[^1] <!-- ověřit -->. Viz",
    );
    expect(serializeMarkdownBody(editor.getJSON(), snapshot)).toBe(edited);

    const next = topLevelPosition(editor, (text) => text.startsWith("Platí"));
    editor.commands.insertContentAt(next + 1, "Ano. ");
    const out = serializeMarkdownBody(editor.getJSON(), snapshot);
    expect(out).toContain("Ano. Platí 1 < 2");
    expect(out).toContain("<!--\nvíceřádkový komentář\n-->");
  });

  it("keeps reference definitions and separators when a block is deleted", () => {
    const { editor, snapshot } = load(SOURCE);
    const at = topLevelPosition(editor, (text) => text.startsWith("Jak uvádí"));
    const node = editor.state.doc.nodeAt(at);
    editor.commands.deleteRange({ from: at, to: at + (node?.nodeSize ?? 0) });
    const out = serializeMarkdownBody(editor.getJSON(), snapshot);
    expect(out).toBe(
      SOURCE.replace(
        "Jak uvádí [@novak2020, s. 3], papír se skládá z vrcholů[^1] <!-- ověřit -->.\nViz také @dvorak_2019 a [-@svoboda2021].\n\n",
        "",
      ),
    );
  });

  it("places a new block between the untouched ones", () => {
    const { editor, snapshot } = load("První odstavec.\n\n\n[x]: https://x.org\n\nDruhý [odkaz][x].\n");
    const json = editor.getJSON();
    const content: JSONContent[] = [...(json.content ?? [])];
    const inserted: JSONContent = { type: "paragraph", content: [{ type: "text", text: "Nový" }] };
    content.splice(1, 0, inserted);
    expect(serializeMarkdownBody({ ...json, content }, snapshot)).toBe(
      "První odstavec.\n\n\n[x]: https://x.org\n\nNový\n\nDruhý [odkaz][x].\n",
    );
  });

  it("keeps CRLF line endings when a block is edited or added", () => {
    const source = "# Úvod\r\n\r\nText <!-- c -->\r\nřádek\r\n\r\n- a\r\n- b\r\n";
    const { editor, snapshot } = load(source);
    expect(serializeMarkdownBody(editor.getJSON(), snapshot)).toBe(source);
    editor.commands.insertContentAt(2, "X");
    editor.commands.insertContentAt(editor.state.doc.content.size, {
      type: "paragraph",
      content: [{ type: "text", text: "Nový" }],
    });
    expect(serializeMarkdownBody(editor.getJSON(), snapshot)).toBe(
      "# ÚXvod\r\n\r\nText <!-- c -->\r\nřádek\r\n\r\n- a\r\n- b\r\n\r\nNový\r\n",
    );
  });

  it("keeps untouched blocks of a long document when distant blocks are edited", () => {
    const paragraphs = Array.from({ length: 1200 }, (_, index) => `Odstavec ${index} ~ přibližně.`);
    const source = `${paragraphs.join("\n\n")}\n`;
    const { editor, snapshot } = load(source);
    const json = editor.getJSON();
    const content: JSONContent[] = [...(json.content ?? [])];
    const edited = (index: number): JSONContent => ({
      type: "paragraph",
      content: [{ type: "text", text: `Nový ${index}` }],
    });
    content[0] = edited(0);
    content[1199] = edited(1199);
    content.splice(600, 1);
    content.splice(300, 0, edited(300));
    const expected = [...paragraphs];
    expected[0] = "Nový 0";
    expected[1199] = "Nový 1199";
    expected.splice(600, 1);
    expected.splice(300, 0, "Nový 300");
    expect(serializeMarkdownBody({ ...json, content }, snapshot)).toBe(`${expected.join("\n\n")}\n`);
  });

  it("rewrites a legacy figure block as a Markdown image on the next edit", () => {
    const legacy =
      '# Title\n\n<figure data-path="figures/a b.png" data-width="0.8\\linewidth" data-type="figure">\n<div class="figure-frame" contenteditable="false"><span class="figure-path">figures/a b.png</span></div><div class="figure-caption-host"><figcaption data-type="figure-caption">Popis</figcaption></div>\n</figure>\n';
    const { editor, snapshot } = load(legacy);
    editor.commands.insertContentAt(2, "X");
    expect(serializeMarkdownBody(editor.getJSON(), snapshot)).toBe(
      "# TXitle\n\n![Popis](<figures/a b.png>)\n",
    );
  });

  it("protects comments and footnote markers outside code only", () => {
    const source = "Text `<!-- a --> [^a]` a <!-- b -->[^n]\n\n```\n<!-- c --> [^x]\n```\n";
    expect(
      markdownPreservedRanges(source).map(({ from, to }) => source.slice(from, to)),
    ).toEqual(["<!-- b -->", "[^n]"]);
    const { doc } = parseMarkdownBody(source);
    const raw: string[] = [];
    const visit = (node: JSONContent) => {
      if (node.type === "rawInline") raw.push(String(node.attrs?.source));
      node.content?.forEach(visit);
    };
    visit(doc);
    expect(raw).toEqual(["<!-- b -->", "[^n]"]);
  });
});

describe("Quarto and R Markdown syntax", () => {
  const INLINE = [
    "By {{< meta author_name >}} for *emphasis*.",
    "",
    "{{< include _appendix.qmd >}}",
    "",
    "Literal {{{< var version >}}} and `{{< kbd Ctrl-C >}}` in code.",
    "",
    "See \\@ref(fig:scatter), \\@doe2020 and \\\\@doe2021.",
    "",
    "[Get it]({{< var download_url >}}) and ![Logo]({{< meta logo >}}){width=30%}",
    "",
    "Unclosed {{< meta",
    "",
  ].join("\n");

  const LINE_SENSITIVE = [
    "Term",
    ":   Definition of_term",
    "",
    "Other",
    "~ First",
    "~ Second",
    "",
    "| The verse",
    "|    keeps its indent",
    "",
    "- Item",
    "- Nested term",
    "  : Nested definition",
    "",
    "#. one",
    "#. two",
    "",
    "(@) first",
    "(@) second",
    "",
    "+---+---+",
    "| a | b |",
    "+---+---+",
    "",
    "Intro text",
    "{{< include _a.qmd >}}",
    "more text",
    "",
    "\\begin{equation}",
    "  a = b (\\#eq:one)",
    "\\end{equation}",
    "",
    "| single    line",
    "",
  ].join("\n");

  const PANDOC = [
    "A \\textbf{*b*} and \\cite[p.~5]{x_y}.",
    "",
    "Text then \\newpage and \\LaTeX here.",
    "",
    "Table: (\\#tab:foo) A caption.",
    "",
    "As @doe2020 [p. 5] and \\@{doe} say.",
    "",
    '[Get]({{< var url >}}/path), [Doc](https://x.org/{{< var v >}}) and [T]({{< var url >}} "title")',
    "",
    "Path C:\\Users\\me stays text.",
    "",
  ].join("\n");

  function rawSources(editor: Editor): string[] {
    const sources: string[] = [];
    editor.state.doc.descendants((node) => {
      if (node.type.name === "rawInline" || node.type.name === "rawBlock") sources.push(String(node.attrs.source));
    });
    return sources;
  }

  function prefixEachTextblock(editor: Editor, text: string) {
    const starts: number[] = [];
    editor.state.doc.descendants((node, position) => {
      if (node.isTextblock && node.content.size > 0) starts.push(position + 1);
      return !node.isTextblock;
    });
    for (const start of starts.reverse()) editor.view.dispatch(editor.state.tr.insertText(text, start));
  }

  it("reads shortcodes and escaped keys outside code as raw inlines", () => {
    const { editor, snapshot } = load(INLINE);
    expect(rawSources(editor)).toEqual([
      "{{< meta author_name >}}",
      "{{< include _appendix.qmd >}}",
      "{{< var version >}}",
      "\\@ref(fig:scatter)",
      "\\@doe2020",
      "[Get it]({{< var download_url >}})",
      "![Logo]({{< meta logo >}}){width=30%}",
    ]);
    expect(serializeMarkdownBody(editor.getJSON(), snapshot)).toBe(INLINE);
  });

  it("writes them back as they were when their paragraph is edited", () => {
    const { editor, snapshot } = load(INLINE);
    prefixEachTextblock(editor, "X ");
    expect(serializeMarkdownBody(editor.getJSON(), snapshot)).toBe(
      INLINE.split("\n").map((line) => (line ? `X ${line}` : line)).join("\n"),
    );
  });

  it("keeps a shortcode typed in Visual mode as written", () => {
    const { editor, snapshot } = load("Lead.\n");
    editor.commands.insertContentAt(editor.state.doc.content.size, {
      type: "paragraph",
      content: [{ type: "text", text: "{{< include _intro.qmd >}} then _x_ {{< meta a_b, see \\@ref(fig:a)" }],
    });
    expect(serializeMarkdownBody(editor.getJSON(), snapshot)).toBe(
      "Lead.\n\n{{< include _intro.qmd >}} then \\_x\\_ {{< meta a_b, see \\@ref(fig:a)\n",
    );
  });

  it("keeps definition lists and line blocks line by line", () => {
    const { editor, snapshot } = load(LINE_SENSITIVE);
    expect(rawSources(editor)).toEqual([
      "Term\n:   Definition of_term",
      "Other\n~ First\n~ Second",
      "| The verse\n|    keeps its indent",
      "Nested term\n: Nested definition",
      "#. one\n#. two",
      "(@) first\n(@) second",
      "+---+---+\n| a | b |\n+---+---+",
      "Intro text\n{{< include _a.qmd >}}\nmore text",
      "\\begin{equation}\n  a = b (\\#eq:one)\n\\end{equation}",
      "| single    line",
    ]);
    prefixEachTextblock(editor, "X ");
    expect(serializeMarkdownBody(editor.getJSON(), snapshot)).toBe(LINE_SENSITIVE.replace("- Item", "- X Item"));
  });

  it("keeps raw LaTeX, bookdown labels, citation forms and shortcode links as written", () => {
    const { editor, snapshot } = load(PANDOC);
    expect(rawSources(editor)).toEqual([
      "\\textbf{*b*}",
      "\\cite[p.~5]{x_y}",
      "\\newpage",
      "\\LaTeX",
      "\\#tab:foo",
      "\\@{doe}",
      "[Get]({{< var url >}}/path)",
      "[Doc](https://x.org/{{< var v >}})",
      '[T]({{< var url >}} "title")',
    ]);
    prefixEachTextblock(editor, "X ");
    expect(serializeMarkdownBody(editor.getJSON(), snapshot)).toBe(
      PANDOC.split("\n")
        .map((line) => (line ? `X ${line}` : line))
        .join("\n")
        .replace("C:\\Users\\me", "C:\\\\Users\\\\me"),
    );
  });

  it("reads a Pandoc escaped space as a non-breaking space", () => {
    const { editor, snapshot } = load("Fig.\\ \\@ref(fig:a) and Dr.\\ Smith, not a\\\\ b.\n");
    prefixEachTextblock(editor, "X ");
    expect(serializeMarkdownBody(editor.getJSON(), snapshot)).toBe(
      "X Fig.\u00a0\\@ref(fig:a) and Dr.\u00a0Smith, not a\\\\ b.\n",
    );
  });

  it("keeps a shortcode in an image caption when the image changes", () => {
    const { editor, snapshot } = load("![Cap {{< meta fig_cap >}}](a.png){#fig-a}\n");
    let image = -1;
    editor.state.doc.descendants((node, position) => {
      if (node.type.name === "image") image = position;
    });
    const node = editor.state.doc.nodeAt(image);
    editor.view.dispatch(editor.state.tr.setNodeMarkup(image, undefined, { ...node?.attrs, widthPercent: 40 }));
    expect(serializeMarkdownBody(editor.getJSON(), snapshot)).toBe("![Cap {{< meta fig_cap >}}](a.png){#fig-a width=40%}\n");
  });

  it("leaves one-line captions and ordinary paragraphs editable", () => {
    const { editor } = load(": Summary {#tbl-summary}\n\nPlain text\nover two lines\n");
    expect(rawSources(editor)).toEqual([]);
  });
});
