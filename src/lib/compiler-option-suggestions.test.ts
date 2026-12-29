import { describe, expect, it } from "vitest";
import { addOption, hasOption, suggestedOptions, toggleOption } from "./compiler-option-suggestions";

const optionsFor = (...args: Parameters<typeof suggestedOptions>) =>
  suggestedOptions(...args).map(({ option }) => option);

describe("suggested compiler options", () => {
  it("fit the compiler and the TeX distribution", () => {
    expect(optionsFor("tectonic", false)).toEqual(["-Zpaper-size=a4", "--reruns=3"]);
    expect(optionsFor("latexmk", false)).toEqual(["-silent", "-time", "-nobibtex"]);
    expect(optionsFor("xelatex", false)).toEqual([
      "-file-line-error",
      "-cnf-line=extra_mem_top=12000000",
      "-8bit",
    ]);
    expect(optionsFor("xelatex", true)).toEqual([
      "-file-line-error",
      "-extra-mem-top=12000000",
      "-8bit",
      "-enable-installer",
    ]);
    expect(optionsFor("lualatex", false)).toEqual(["-file-line-error"]);
    expect(optionsFor("uplatex", false)).toContain("-kanji=sjis");
    expect(optionsFor("platex", false)).not.toContain("-kanji=sjis");
  });

  it("join and leave a line without touching the rest of it", () => {
    expect(toggleOption("", "-time")).toBe("-time");
    expect(toggleOption("  -g ", "-time")).toBe("-g -time");
    expect(toggleOption("-g -time -silent", "-time")).toBe("-g -silent");
    expect(toggleOption("-time", "-time")).toBe("");
    expect(toggleOption("-times", "-time")).toBe("-times -time");
    expect(hasOption("-times", "-time")).toBe(false);
    expect(hasOption(" -g\t-time ", "-time")).toBe(true);
    expect(toggleOption("--file-line-error -enc", "-file-line-error")).toBe("-enc");
    expect(hasOption("-Z paper-size=a4", "-Zpaper-size=a4")).toBe(true);
    expect(toggleOption("--reruns=3 -Z paper-size=a4", "-Zpaper-size=a4")).toBe("--reruns=3");
    expect(addOption("-g", "-cnf-line extra_mem_top=1")).toBe("-g -cnf-line extra_mem_top=1");
    expect(addOption("-g -cnf-line  extra_mem_top=1", "-cnf-line extra_mem_top=1")).toBe("-g -cnf-line  extra_mem_top=1");
  });
});
