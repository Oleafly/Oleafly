import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { activeViews, FIRST_GROUP, groupHolding, groupsOf } from "./groups";
import { group, split } from "./layout";

const tree = split("s1", "row", [group(FIRST_GROUP, ["a", "b"], "b"), split("s2", "column", [group("g2", ["c"]), group("g3", [], null)])]);

describe("group queries", () => {
  it("lists the groups in reading order", () => {
    expect(groupsOf(tree).map((node) => node.id)).toEqual(["g1", "g2", "g3"]);
  });

  it("names the tab each group shows and skips an empty group", () => {
    expect(activeViews(tree)).toEqual(["b", "c"]);
  });

  it("finds the group that holds a view", () => {
    expect(groupHolding(tree, "a")).toBe(FIRST_GROUP);
    expect(groupHolding(tree, "c")).toBe("g2");
    expect(groupHolding(tree, "missing")).toBeNull();
  });

  it("keeps the modules startup code loads free of value imports from layout.ts, so the layout code stays lazy", () => {
    for (const file of ["groups.ts", "tree.ts", "geometry.ts", "drag.ts", "retention.ts"]) {
      const source = readFileSync(new URL(`./${file}`, import.meta.url), "utf8");
      expect(source, file).not.toMatch(/^import (?!type )[^;]*from "\.\/layout";/mu);
    }
  });
});
