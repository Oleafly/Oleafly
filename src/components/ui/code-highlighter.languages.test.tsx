// @vitest-environment jsdom

import { render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  clearHighlightCache,
  HighlightedCode,
  isHighlightCached,
  loadHighlightLanguage,
  tokenSpans,
} from "./code-highlighter";

const SAMPLES: Array<[string, string]> = [
  ["c", "int main(void) { return 0; }"],
  ["cpp", "int main() { return 0; }"],
  ["csharp", "class A { int x = 1; }"],
  ["css", "a { color: red; }"],
  ["diff", "+added line"],
  ["go", "func main() { return }"],
  ["html", "<div class=\"x\">text</div>"],
  ["java", "class A { int x = 1; }"],
  ["json", "{\"key\": 1}"],
  ["kotlin", "fun main() { val x = 1 }"],
  ["python", "def f():\n    return 1"],
  ["ruby", "def f\n  1\nend"],
  ["rust", "fn main() { let x = 1; }"],
  ["sass", "$color: red"],
  ["shell", "echo \"hello\""],
  ["sql", "SELECT 1 FROM t"],
  ["toml", "key = \"value\""],
  ["xml", "<a href=\"x\">y</a>"],
  ["yaml", "key: value"],
  ["bash", "if true; then echo 1; fi"],
  ["bibtex", "@article{vaswani2017attention,\n  title = {Attention Is All You Need},\n  year = 2017\n}"],
  ["bib", "@misc{a, eprint = {1706.03762}}"],
];

beforeEach(() => {
  clearHighlightCache();
});

describe("code highlighting languages", () => {
  it.each(SAMPLES)("colors %s code and keeps its text", async (language, source) => {
    const { container } = render(<HighlightedCode language={language} source={source} />);

    await waitFor(() => expect(container.querySelector("code span[class*='tok-']")).not.toBeNull());

    expect(container.querySelector("code")?.textContent).toBe(source);
    expect(container.querySelector("code")?.getAttribute("data-language")).toBe(language);
    expect(isHighlightCached(language, source)).toBe(true);
  });

  it("tags legacy token names inside a combined style, like a JSON key", async () => {
    const { container } = render(<HighlightedCode language="json" source={"{\"key\": \"value\"}"} />);

    await waitFor(() => expect(container.querySelector("span.tok-propertyName")).not.toBeNull());

    const key = container.querySelector("span.tok-propertyName");
    expect(key?.textContent).toBe("\"key\"");
    const value = Array.from(container.querySelectorAll("span.tok-string")).find(
      (span) => span.textContent === "\"value\"",
    );
    expect(value?.className).not.toContain("tok-propertyName");
  });

  it("marks trailing whitespace in a diff as an error", async () => {
    const { container } = render(<HighlightedCode language="diff" source={"+added  "} />);

    await waitFor(() => expect(container.querySelector("span.tok-invalid")).not.toBeNull());
  });

  it("shows unknown languages and unlabelled code as plain text", async () => {
    const { container, rerender } = render(<HighlightedCode language="brainfuck" source="+++." />);
    rerender(<HighlightedCode source="plain text" />);

    expect(container.querySelector("code")?.textContent).toBe("plain text");
    expect(container.querySelector("code span")).toBeNull();
    expect(isHighlightCached(undefined, "plain text")).toBe(false);
  });

  it("reuses highlighted tokens from the cache on the next render", async () => {
    const first = render(<HighlightedCode language="py" source="x = 1" />);
    await waitFor(() => expect(first.container.querySelector("span[class*='tok-']")).not.toBeNull());
    first.unmount();

    const second = render(<HighlightedCode language="py" source="x = 1" />);

    expect(second.container.querySelector("span[class*='tok-']")).not.toBeNull();
  });

  it("gives token spans by offset once the language has loaded, for editors that decorate text themselves", async () => {
    const source = "def f():\n    return None";
    expect(tokenSpans("lua", "local x = 1")).toBeNull();
    await loadHighlightLanguage("py");
    const spans = tokenSpans("python", source) ?? [];
    const words = spans.map((span) => [source.slice(span.from, span.to), span.classes]);
    expect(words).toContainEqual(["def", "tok-keyword"]);
    expect(words).toContainEqual(["return", "tok-keyword"]);
    expect(tokenSpans("py", "x".repeat(50_001))).toEqual([]);
    expect(tokenSpans("brainfuck", "+++.")).toBeNull();
  });
});
