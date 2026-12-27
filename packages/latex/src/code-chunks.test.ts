import { describe, expect, it } from "vitest";
import { isCodeChunkEnd, isCodeChunkHeader, maskCodeChunks } from "./code-chunks";

describe("code chunks in LaTeX", () => {
  it("knows the lines that open and close a chunk", () => {
    expect(isCodeChunkHeader("<<>>=")).toBe(true);
    expect(isCodeChunkHeader('  <<plot, fig.cap="a > b">>=')).toBe(true);
    expect(isCodeChunkHeader("<<again>>")).toBe(false);
    expect(isCodeChunkHeader("so <<a>>=")).toBe(false);
    expect(isCodeChunkEnd("@")).toBe(true);
    expect(isCodeChunkEnd("@ % done")).toBe(true);
    expect(isCodeChunkEnd("@field")).toBe(false);
  });

  it("blanks the code and keeps every offset", () => {
    const text = "\\section{A}\n<<a>>=\nx <- df$y % 2\n@\n$z$\n";
    const masked = maskCodeChunks(text);
    expect(masked).toHaveLength(text.length);
    expect(masked.split("\n").map((line) => line.trim())).toEqual(["\\section{A}", "", "", "", "$z$", ""]);
  });

  it("blanks code inside a sentence and keeps its command", () => {
    const text = "is \\Sexpr{f(x$a, \"{%d}\")} of $z$";
    const masked = maskCodeChunks(text);
    expect(masked).toHaveLength(text.length);
    expect(masked).toMatch(/^is \\Sexpr\{ +\} of \$z\$$/u);
    expect(maskCodeChunks("\\Sexpr{open $x")).toBe("\\Sexpr{open $x");
  });

  it("leaves ordinary LaTeX alone and masks an open chunk to the end", () => {
    const plain = "a << b >> c\n@\n";
    expect(maskCodeChunks(plain)).toBe(plain);
    expect(maskCodeChunks("<<a>>=\n$x").trim()).toBe("");
  });
});
