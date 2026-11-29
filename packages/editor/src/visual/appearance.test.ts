import { describe, expect, it } from "vitest";
import { OUTLINE_RAIL_CLASS, VISUAL_MIN_SIDE_PADDING, visualContentPadding, visualTextWidthRules } from "./appearance";

describe("Visual mode side margins", () => {
  it("stay as they were in an editor without the outline rail", () => {
    expect(visualContentPadding("full")).toBe("0.75em 1.5em");
    expect(visualContentPadding("standard")).toBe("0.75em max(calc((100% - 95ch) / 2), 6%)");
  });

  it("keep the outline rail's room on both sides for every text width", () => {
    const rules = Object.entries(visualTextWidthRules(".cm-content"));
    const rail = rules.filter(([selector]) => selector.includes(`&.${OUTLINE_RAIL_CLASS} `));
    const plain = rules.filter(([selector]) => !selector.includes(OUTLINE_RAIL_CLASS));
    expect(rail.map(([selector]) => selector)).toEqual([
      `&.${OUTLINE_RAIL_CLASS} .cm-content`,
      `:root[data-visual-text-width="narrow"] &.${OUTLINE_RAIL_CLASS} .cm-content`,
      `:root[data-visual-text-width="wide"] &.${OUTLINE_RAIL_CLASS} .cm-content`,
      `:root[data-visual-text-width="full"] &.${OUTLINE_RAIL_CLASS} .cm-content`,
    ]);
    for (const [, { padding }] of rail) expect(padding).toMatch(new RegExp(`^0\\.75em max\\(.*, ${VISUAL_MIN_SIDE_PADDING}\\)$`));
    for (const [, { padding }] of plain) expect(padding).not.toContain(VISUAL_MIN_SIDE_PADDING);
  });
});
