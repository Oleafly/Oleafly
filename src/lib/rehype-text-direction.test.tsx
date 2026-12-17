// @vitest-environment jsdom
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { renderMarkdownDocument } from "@/components/ui/markdown-renderer";

function directed(markdown: string): string[] {
  const { container } = render(renderMarkdownDocument(markdown, false) as ReactElement);
  return [...container.querySelectorAll<HTMLElement>("[dir]")].map((element) => `${element.localName}:${element.dir}`);
}

describe("rehypeTextDirection", () => {
  it("directs rendered blocks by their own text", () => {
    expect(directed("# مقدمه\n\nEnglish سلام.\n\n- مورد\n- English\n\n> نقل\n>\n> ```\n> سلام\n> ```\n")).toEqual([
      "h1:rtl",
      "ul:rtl",
      "li:ltr",
      "blockquote:rtl",
    ]);
  });

  it("skips code and math when it reads a paragraph", () => {
    expect(directed("`npm` و $x$ متن\n\n| نام |\n|---|\n| 23 |\n")).toEqual(["p:rtl", "th:rtl"]);
  });

  it("leaves left-to-right text alone", () => {
    expect(directed("# Title\n\n- one\n")).toEqual([]);
  });
});
