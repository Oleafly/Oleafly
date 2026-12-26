import { describe, expect, it } from "vitest";
import { markdownSpellcheckRanges, markdownToProse, maskMarkdown } from "./markdown-mask";

describe("Markdown prose masking", () => {
  it("masks fenced code, inline code, URLs, link destinations, and math", () => {
    const source = "Keep 50% prose `codeword` [label](https://example.test/path) $x_value$\n```ts\nfencedword\n```\nAfter";
    const masked = maskMarkdown(source);
    expect(masked).toContain("Keep 50% prose");
    expect(masked).not.toContain("codeword");
    expect(masked).not.toContain("example");
    expect(masked).not.toContain("x_value");
    expect(masked).not.toContain("fencedword");
    expect(masked).toContain("After");
  });

  it("keeps prose offsets while excluding masked words", () => {
    const source = "Alpha `hidden` Beta at 50% completion.";
    const ranges = markdownSpellcheckRanges(source);
    expect(ranges.map((range) => range.word)).toEqual(["Alpha", "Beta", "at", "completion"]);
    const { prose, map } = markdownToProse(source);
    expect(prose).toBe("Alpha Beta at 50% completion.");
    expect(source.slice(map[6], map[9] + 1)).toBe("Beta");
  });

  it("masks Pandoc citations without hiding neighboring prose", () => {
    const source =
      "Prior work [see @vaswani2017, pp. 4-5; @doe2020] supports @smith2024 today.";
    const ranges = markdownSpellcheckRanges(source);
    const words = ranges.map((range) => range.word);
    expect(words).toContain("Prior");
    expect(words).toContain("supports");
    expect(words).toContain("today");
    expect(words).not.toContain("vaswani");
    expect(words).not.toContain("doe");
    expect(words).not.toContain("smith");
    for (const range of ranges) {
      expect(source.slice(range.from, range.to)).toBe(range.word);
    }
  });

  it("masks a bracketed cite whose first at-sign starts no citation key", () => {
    const source = "Ask [contact @ desk, see @smith2024] before filing.";
    const masked = maskMarkdown(source);
    expect(masked).toContain("Ask");
    expect(masked).toContain("before filing.");
    expect(masked).not.toContain("contact");
    expect(masked).not.toContain("desk");
    expect(masked).not.toContain("smith2024");
    expect(masked).toHaveLength(source.length);
  });

  it("leaves a bracketed span with no citation key alone", () => {
    const source = "Ask [the front desk @ noon] before filing.";
    const masked = maskMarkdown(source);
    expect(masked).toContain("front desk");
    expect(masked).toContain("noon");
  });
});

describe("Pandoc language attributes", () => {
  it("leaves text marked in another language out and keeps text in the document's language", () => {
    const source = [
      "---",
      "lang: en-GB",
      "---",
      "",
      "Open [cinq minutes d'air frais]{lang=fr} every break.",
      "",
      '::: {lang=fr custom-style="Quote"}',
      "Ouvrez les fenêtres du haut.",
      "",
      "::: note",
      "Encore une fois.",
      ":::",
      ":::",
      "",
      "::: {.note lang=en-US}",
      "Close the windows.",
      ":::",
      "",
      "# Résumé {lang=fr}",
      "",
      "Done.",
    ].join("\n");
    expect(markdownSpellcheckRanges(source).map((range) => range.word)).toEqual([
      "Open",
      "every",
      "break",
      "Close",
      "the",
      "windows",
      "Done",
    ]);
  });

  it("reads a div fence with a very long run of colons in one pass", () => {
    const fence = `::: {lang=fr} ${":".repeat(200_000)}x`;
    const source = ["---", "lang: en-GB", "---", "", fence, "Ouvrez les fenêtres.", ":::", "", "Done."].join("\n");
    expect(markdownSpellcheckRanges(source).map((range) => range.word)).toEqual(["Done"]);
  });

  it("takes the document's language from the front matter", () => {
    const source = ["---", "lang: fr-FR", "---", "", "Bonjour [hello there]{lang=en} et [merci]{lang=fr}."].join("\n");
    expect(markdownSpellcheckRanges(source).map((range) => range.word)).toEqual(["Bonjour", "et", "merci"]);
  });
});

describe("raw LaTeX in Markdown", () => {
  it("skips command names, maths environments, labels and macro definitions but keeps the prose", () => {
    const source = [
      String.raw`\newcommand{\fc}{f_{\mathrm{c}}}`,
      String.raw`\newcommand{\horton}[1]{\fc + (\fz - \fc)\,e^{-k #1}}`,
      "",
      "Horton wrote the rate as",
      "",
      String.raw`\begin{equation}`,
      String.raw`f(t) = \horton{t} \label{eq:horton}`,
      String.raw`\end{equation}`,
      "",
      String.raw`Integrating \eqref{eq:horton} gives the total, with \emph{infiltration} at 50% of the gauges.`,
    ].join("\n");
    expect(markdownSpellcheckRanges(source).map((range) => range.word)).toEqual([
      "Horton",
      "wrote",
      "the",
      "rate",
      "as",
      "Integrating",
      "gives",
      "the",
      "total",
      "with",
      "infiltration",
      "at",
      "of",
      "the",
      "gauges",
    ]);
    expect(markdownToProse("Rain at 50% of the gauges.").prose).toBe("Rain at 50% of the gauges.");
  });
});

describe("Pandoc attributes", () => {
  it("masks the toolbar underline and highlight syntax but keeps the text", () => {
    const source =
      "Toto je [důležité]{.underline} a [zvýrazněné]{.mark} slovo.";
    const words = markdownSpellcheckRanges(source).map((range) => range.word);
    expect(words).toEqual(["Toto", "je", "důležité", "a", "zvýrazněné", "slovo"]);
    expect(markdownToProse(source).prose).toBe(
      "Toto je důležité a zvýrazněné slovo.",
    );
    expect(maskMarkdown(source)).toHaveLength(source.length);
  });

  it("masks heading ids, image attributes, inline code attributes and div fences", () => {
    const source = [
      "# Výsledky měření {#sec:vysledky-mereni}",
      "",
      "Setext nadpis {.unnumbered}",
      "---------------------------",
      "",
      "![Graf průběhu](graf.png){width=80%}",
      "",
      "Kód `print()`{.python} tady.",
      "",
      "::: {.note}",
      "Poznámka.",
      ":::",
      "::: warning",
      "Pozor.",
      ":::",
    ].join("\n");
    const words = markdownSpellcheckRanges(source).map((range) => range.word);
    expect(words).toEqual([
      "Výsledky",
      "měření",
      "Setext",
      "nadpis",
      "Graf",
      "průběhu",
      "Kód",
      "tady",
      "Poznámka",
      "Pozor",
    ]);
    expect(maskMarkdown(source).split("\n")).toHaveLength(
      source.split("\n").length,
    );
  });

  it("leaves braces in ordinary prose alone", () => {
    const source = "The set {apples, pears} is small.";
    expect(markdownSpellcheckRanges(source).map((range) => range.word)).toEqual([
      "The",
      "set",
      "apples",
      "pears",
      "is",
      "small",
    ]);
  });
});

describe("Markdown email addresses", () => {
  it("masks addresses with non-ASCII local parts and domains", () => {
    const source = "Napište na пример@почта.рф nebo ředitel@firma.cz a jan@firma.рф dnes.";
    expect(markdownSpellcheckRanges(source).map((range) => range.word)).toEqual([
      "Napište",
      "na",
      "nebo",
      "a",
      "dnes",
    ]);
  });
});

describe("Markdown masking of block and reference constructs", () => {
  function visible(source: string): string[] {
    return markdownSpellcheckRanges(source).map((range) => range.word);
  }

  it("masks a footnote label but keeps its body and indented continuation", () => {
    const words = visible("Text.\n\n[^qqnote]: Body words\n    more words\nAfter\n");
    expect(words).toContain("Body");
    expect(words).toContain("more");
    expect(words).toContain("After");
    expect(words).not.toContain("qqnote");
  });

  it("masks inline footnote references but keeps inline note text", () => {
    expect(visible("Text[^qqnote]. More[^qqother] words.\n")).toEqual(["Text", "More", "words"]);
    expect(visible("Claim.^[An qqinline note.]\n")).toContain("qqinline");
  });

  it("keeps an unclosed footnote opener before a footnote reference as prose", () => {
    expect(visible("Text[^qqa[^qqb] words.\n")).toEqual(["Text", "qqa", "words"]);
  });

  it("masks indented code and reference definitions", () => {
    const words = visible("Intro\n\n    qqcode here\n[qqref]: https://example.test\nOutro\n");
    expect(words).toEqual(["Intro", "Outro"]);
  });

  it("masks the reference label of links and images but keeps their text", () => {
    const words = visible("See [the qqtext][qqlabel] and ![qqimage][qqother] or [open [bracket text.\n");
    expect(words).not.toContain("qqlabel");
    expect(words).not.toContain("qqother");
    expect(words).toContain("qqtext");
    expect(words).toContain("See");
    expect(words).toContain("bracket");
  });

  it("keeps unmatched inline code and masks link destinations with escaped parentheses", () => {
    expect(visible("A `qqopen code span\n")).toContain("qqopen");
    expect(visible("A ``x`` and [l](https://x.test/a\\)qqdest) end")).not.toContain("qqdest");
    expect(visible("A [l](https://x.test/(qqnested)) end")).toEqual(["A", "l", "end"]);
  });

  it("masks frontmatter, comments, raw HTML blocks and tags", () => {
    const source = "---\ntitle: qqmeta\n---\nBody <!-- qqcomment --> <span class=\"qqclass\">kept</span>\n<script>qqscript()</script>\n";
    const words = visible(source);
    expect(words).toEqual(["Body", "kept"]);
  });

  it("masks autolinks and e-mail addresses", () => {
    const words = visible("Mail <me@qqhost.org> or <https://qqsite.test> and www.qqweb.test now\n");
    expect(words).toEqual(["Mail", "or", "and", "now"]);
  });

  it("maps prose without a leading gap back to the source", () => {
    const { prose, map } = markdownToProse("  Hello ,  world");
    expect(prose).toBe("Hello, world");
    expect(map[0]).toBe(2);
  });
});
