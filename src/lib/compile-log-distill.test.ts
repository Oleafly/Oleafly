import { describe, expect, it } from "vitest";
import { distillCompileLog } from "./compile-log-distill";

describe("distillCompileLog", () => {
  it("returns short logs untouched", () => {
    expect(distillCompileLog("short compile log")).toBe("short compile log");
    expect(distillCompileLog("   ")).toBe("");
  });

  it("extracts TeX error blocks and skips package banners, box warnings, and LaTeX help boilerplate", () => {
    const log = [
      "This is pdfTeX, Version 3.141592653-2.6-1.40.26 (TeX Live 2025)",
      ...Array.from({ length: 40 }, (_, i) => `(/usr/local/texlive/2025/pkg${i}.sty Package: pkg${i} 2025/01/01)`),
      "! LaTeX Error: Environment foo undefined.",
      "",
      "See the LaTeX manual or LaTeX Companion for explanation.",
      "Type  H <return>  for immediate help.",
      " ...",
      "",
      "l.18 \\begin{foo}",
      "! Missing } inserted.",
      "<inserted text>",
      "                }",
      "l.29   \\frac{\\partial u}{\\partial t,",
      ...Array.from({ length: 30 }, (_, i) => `Overfull \\hbox (12pt too wide) in paragraph at lines ${i + 1}--${i + 2}`),
      "Output written on main.pdf (1 page, 23456 bytes).",
    ].join("\n");

    const distilled = distillCompileLog(log);
    expect(distilled).toContain("! LaTeX Error: Environment foo undefined.\nl.18 \\begin{foo}");
    expect(distilled).toContain("! Missing } inserted.\n<inserted text>\n                }\nl.29   \\frac{\\partial u}{\\partial t,");
    expect(distilled).not.toContain("See the LaTeX manual");
    expect(distilled).not.toContain("Type  H <return>");
    expect(distilled).not.toContain("pkg0.sty");
    expect(distilled).not.toContain("Overfull \\hbox");
    expect(distilled.length).toBeLessThan(400);
  });

  it("preserves Typst annotated error blocks and deduplicates identical errors", () => {
    const block = [
      "error: unknown variable: foo",
      "  ┌─ main.typ:3:8",
      "  │",
      "3 │ Hello #foo world.",
      "  │        ^^^",
      "  = hint: check spelling",
    ].join("\n");
    const log = `${"Package: noise\n".repeat(60)}${block}\n\n${block}`;
    const distilled = distillCompileLog(log);
    expect(distilled).toBe(block);
  });

  it("falls back to a noise-filtered tail when no explicit error markers appear", () => {
    const log = [
      "This is XeTeX, Version 3.141592653",
      ...Array.from({ length: 40 }, (_, i) => `Overfull \\hbox (5pt too wide) at line ${i}`),
      "Custom engine note: missing bibliography driver",
      "Output written on main.pdf (1 page).",
    ].join("\n");
    const distilled = distillCompileLog(log);
    expect(distilled).toContain("Custom engine note: missing bibliography driver");
    expect(distilled).not.toContain("Overfull \\hbox");
    const withWarnings = distillCompileLog(log, 2_400, { keepBoxWarnings: true });
    expect(withWarnings).toContain("Overfull \\hbox");
  });

  it("enforces maxChars strictly on huge error streams", () => {
    const log = Array.from({ length: 80 }, (_, i) => `! Undefined control sequence ${i}.\nl.${i + 1} \\cmd${i}`).join("\n\n");
    const distilled = distillCompileLog(log, 500);
    expect(distilled.length).toBeLessThanOrEqual(500);
    expect(distilled).toContain("omitted");
  });

  it("captures l.N continuation lines, stops on consecutive bangs, and clips tail fallbacks", () => {
    const consecutive = [
      "Package: noise\n".repeat(45),
      "! First error.",
      "! Second error.",
      "l.42 \\badcmd",
      "            remainder",
    ].join("\n");
    const extracted = distillCompileLog(consecutive);
    expect(extracted).toContain("! First error.");
    expect(extracted).toContain("! Second error.\nl.42 \\badcmd\n            remainder");

    const longUnstructured = Array.from({ length: 120 }, (_, i) => `Custom engine warning ${i}: details here`).join("\n");
    const clippedTail = distillCompileLog(longUnstructured, 300);
    expect(clippedTail.length).toBeLessThanOrEqual(300);
    expect(clippedTail).toContain("earlier log omitted");
    expect(clippedTail).toContain("Custom engine warning 119");

    const pureNoise = Array.from({ length: 80 }, (_, i) => `Package: pkg${i} 2026/01/01`).join("\n");
    const noiseTail = distillCompileLog(pureNoise, 200);
    expect(noiseTail.length).toBeLessThanOrEqual(200);
    expect(noiseTail).toContain("pkg79");
  });
});
