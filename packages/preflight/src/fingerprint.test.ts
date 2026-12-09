import { describe, expect, it } from "vitest";
import { findingFingerprint, withoutIgnored, withSourceFingerprint } from "./fingerprint";
import type { Finding } from "./types";

const finding = (overrides: Partial<Finding> = {}): Finding => ({
  id: "color-only",
  lens: "a11y",
  severity: "info",
  title: { key: "rules.color-only.title" },
  detail: { key: "rules.color-only.detail" },
  ...overrides,
});

describe("findingFingerprint", () => {
  it("joins the rule and the matched text with its spacing collapsed and length capped", () => {
    expect(findingFingerprint("link-text", "  click\n\t here ")).toBe("link-text:click here");
    expect(findingFingerprint("rule", "x".repeat(200))).toBe(`rule:${"x".repeat(120)}`);
  });
});

describe("withSourceFingerprint", () => {
  it("fingerprints the source text a finding covers", () => {
    const text = "See \\textcolor{red}{this}.";
    const from = text.indexOf("\\textcolor");
    expect(withSourceFingerprint(finding({ from, to: from + 11 }), text).fingerprint).toBe("color-only:\\textcolor{");
  });

  it("fingerprints a finding without a range by its rule alone", () => {
    expect(withSourceFingerprint(finding({ id: "no-lang" }), "anything").fingerprint).toBe("no-lang:");
  });
});

describe("withoutIgnored", () => {
  it("drops only the findings whose fingerprint was ignored", () => {
    const ignored = finding({ fingerprint: "color-only:\\textcolor{" });
    const kept = finding({ id: "link-text", fingerprint: "link-text:click here" });
    const unmarked = finding({ id: "compile-failed", lens: "compile" });
    expect(withoutIgnored([ignored, kept, unmarked], ["color-only:\\textcolor{"])).toEqual([kept, unmarked]);
    expect(withoutIgnored([ignored, kept], [])).toEqual([ignored, kept]);
  });
});
