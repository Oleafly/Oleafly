import { describe, expect, it } from "vitest";
import { visualContentPadding, visualTextWidthRules } from "./appearance";

describe("Visual mode side margins", () => {
  it("keep the text column and leave no extra room for the outline rail", () => {
    expect(visualContentPadding("full")).toBe("0.75em 1.5em");
    expect(visualContentPadding("standard")).toBe("0.75em max(calc((100% - 95ch) / 2), 6%)");
  });

  it("set the padding for every text width but the default one", () => {
    expect(visualTextWidthRules(".cm-content")).toEqual({
      ':root[data-visual-text-width="narrow"] & .cm-content': { padding: visualContentPadding("narrow") },
      ':root[data-visual-text-width="wide"] & .cm-content': { padding: visualContentPadding("wide") },
      ':root[data-visual-text-width="full"] & .cm-content': { padding: "0.75em 1.5em" },
    });
  });
});
