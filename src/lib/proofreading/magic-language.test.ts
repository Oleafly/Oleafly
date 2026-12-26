import { describe, expect, it } from "vitest";
import { spellcheckComment } from "./magic-language";

describe("the spelling comment", () => {
  it.each([
    ["% !TeX spellcheck = de_DE\n\\documentclass{article}", "de_DE"],
    ["%!TEX spellcheck=en-GB", "en_GB"],
    ["\\documentclass{article}\n% !TeX spellcheck = fr", "fr_FR"],
    ["// !TeX spellcheck = es", "es_ES"],
    ["<!-- !TeX spellcheck = no -->", "nb_NO"],
  ])("%s", (text, locale) => {
    expect(spellcheckComment(text)).toBe(locale);
  });

  it("ignores other comments, unusable names and comments far down", () => {
    expect(spellcheckComment("% !TeX program = xelatex")).toBeNull();
    expect(spellcheckComment("% spellcheck = de_DE")).toBeNull();
    expect(spellcheckComment(`${"x\n".repeat(4000)}% !TeX spellcheck = de_DE`)).toBeNull();
    expect(spellcheckComment(null)).toBeNull();
  });
});
