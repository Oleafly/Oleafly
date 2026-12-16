// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { composerGrowth } from "./contract";

function shell(inputHeight: number, extras: readonly number[]): HTMLElement {
  const element = document.createElement("div");
  const input = document.createElement("textarea");
  input.style.minHeight = "40px";
  input.getBoundingClientRect = () => ({ height: inputHeight }) as DOMRect;
  element.append(input);
  for (const height of extras) {
    const extra = document.createElement("div");
    extra.dataset.composerExtra = "";
    extra.getBoundingClientRect = () => ({ height }) as DOMRect;
    element.append(extra);
  }
  return element;
}

describe("composerGrowth", () => {
  it("adds up what is attached and the lines typed past the composer's own height", () => {
    expect(composerGrowth(shell(40, []))).toBe(0);
    expect(composerGrowth(shell(40, [28, 0, 44]))).toBe(72);
    expect(composerGrowth(shell(90, [28]))).toBe(78);
  });

  it("counts nothing for an input that is shorter than its own height or missing", () => {
    expect(composerGrowth(shell(0, []))).toBe(0);
    expect(composerGrowth(document.createElement("div"))).toBe(0);
  });

  it("counts nothing for an input whose own height is not known yet", () => {
    const unsized = shell(90, [28]);
    const input = unsized.querySelector("textarea");
    if (input) input.style.minHeight = "";
    expect(composerGrowth(unsized)).toBe(28);
  });
});
