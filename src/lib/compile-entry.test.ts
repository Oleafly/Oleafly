import { describe, expect, it } from "vitest";
import { mainJobName } from "./compile-entry";

describe("mainJobName", () => {
  it("is the LaTeX main document's file name without its extension", () => {
    expect(mainJobName("main.tex")).toBe("main");
    expect(mainJobName("thesis/Thesis.LTX")).toBe("Thesis");
    expect(mainJobName("main.typ")).toBeNull();
    expect(mainJobName("")).toBeNull();
  });
});
