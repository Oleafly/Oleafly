import { describe, expect, it } from "vitest";
import { type MarkupSyntax, markupSpans, proseDirection } from "./markup-spans";

function read(line: string, syntax: MarkupSyntax) {
  const spans = markupSpans(line, syntax);
  return { markup: spans.map((span) => line.slice(span.from, span.to)), direction: proseDirection(line, spans) };
}

describe("markupSpans and proseDirection", () => {
  it.each<[MarkupSyntax, string, string[], string | null]>([
    ["latex", String.raw`\section{مقدمه}`, [String.raw`\section`], "rtl"],
    ["latex", String.raw`\section{Introduction}`, [String.raw`\section{Introduction}`], null],
    ["latex", String.raw`\textbf{API} یک رابط`, [String.raw`\textbf{API}`], "rtl"],
    ["latex", String.raw`متن \cite[p.~3]{knuth} و $E = mc^2$`, [String.raw`\cite[p.~3]{knuth}`, "$E = mc^2$"], "rtl"],
    ["latex", String.raw`This has سلام in it`, [], "ltr"],
    ["latex", "\u200fAPI متن", [], "rtl"],
    ["latex", "\u200eسلام API", [], "ltr"],
    ["latex", String.raw`۵۰\% و \(x\) و \[y\]`, [String.raw`\%`, String.raw`\(x\)`, String.raw`\[y\]`], "rtl"],
    ["latex", String.raw`\[`, [String.raw`\[`], null],
    ["latex", "\\", ["\\"], null],
    ["latex", String.raw`کد \verb|a\b| تمام`, [String.raw`\verb|a\b|`], "rtl"],
    ["latex", "$$", ["$$"], null],
    ["latex", "قیمت $5 و $6 است", [], "rtl"],
    ["latex", String.raw`$x$ اگر $y = \text{اگر}$`, ["$x$", String.raw`$y = \text{اگر}$`], "rtl"],
    ["latex", String.raw`هزینه \$5 و $x \$ y$`, [String.raw`\$`, String.raw`$x \$ y$`], "rtl"],
    ["latex", String.raw`\foo{bar`, [String.raw`\foo`], "ltr"],
    ["typst", `#text(size: 12pt)[متن]`, ["#text(size: 12pt)"], "rtl"],
    ["typst", `متن #calc.max(1, 2).foo. پایان`, ["#calc.max(1, 2).foo"], "rtl"],
    ["typst", `#عنوان و # تنها`, [], "rtl"],
    ["typst", "متن `code()` و @knuth و <fig:one> و \\#", ["`code()`", "@knuth", "<fig:one>", "\\#"], "rtl"],
    ["typst", "@منبع", [], "rtl"],
    ["typst", "متن https://a.org/x پایان", ["https://a.org/x"], "rtl"],
    ["markdown", "# مقدمه {#sec:intro}", ["{#sec:intro}"], "rtl"],
    ["markdown", "[پیوند](https://a.org/x) و [@knuth1984; @b]", ["(https://a.org/x)", "[@knuth1984; @b]"], "rtl"],
    ["markdown", "متن ``a`b`` <br> (توضیح) [یک] @key.", ["``a`b``", "<br>", "@key"], "rtl"],
    ["markdown", "یک ` باز", [], "rtl"],
    ["markdown", "12. --", [], null],
  ])("reads %s %s", (syntax, line, markup, direction) => {
    expect(read(line, syntax)).toEqual({ markup, direction });
  });

  it("joins commands that touch", () => {
    expect(read(String.raw`\hline\hline متن`, "latex").markup).toEqual([String.raw`\hline\hline`]);
  });
});
