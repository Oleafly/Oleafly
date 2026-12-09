import { describe, expect, it } from "vitest";
import { tabsReserveRem } from "./agent-tab-fit";

describe("tabsReserveRem", () => {
  it("keeps the room one tab at its minimum width, the new tab button and the gaps need", () => {
    expect(tabsReserveRem(false)).toBe(10.25);
  });

  it("adds the sidebar toggle and its gap when the toggle shows", () => {
    expect(tabsReserveRem(true)).toBe(12.25);
  });
});
