import { describe, expect, it } from "vitest";
import { containerOf, FIRST_GROUP, groupsOf, visibleViews, type SplitNode } from "./layout";
import {
  activateTab,
  addTab,
  closeTab,
  focusedTab,
  focusGroup,
  moveTab,
  parseTabGroups,
  reconcileTabGroups,
  reorderTab,
  resizeGroups,
  soleGroup,
  tabGroups,
  tabsInOrder,
  type TabGroups,
} from "./tab-groups";

function shape(groups: TabGroups): string[][] {
  return groupsOf(groups.layout.root).map((group) => group.views);
}

function twoGroups(): TabGroups {
  return moveTab(tabGroups(["a", "b", "c"], "a"), "c", { groupId: FIRST_GROUP, zone: "right" });
}

describe("tab groups", () => {
  it("starts as one group holding the tabs in order, with the given tab active and focused", () => {
    const groups = tabGroups(["a", "b", "c"], "b");

    expect(soleGroup(groups)).toMatchObject({ id: FIRST_GROUP, views: ["a", "b", "c"], active: "b" });
    expect(groups.focused).toBe(FIRST_GROUP);
    expect(focusedTab(groups)).toBe("b");
    expect(visibleViews(groups.layout)).toEqual(["b"]);
    expect(tabsInOrder(groups)).toEqual(["a", "b", "c"]);
  });

  it("splits a group by moving a tab to an edge, and focuses the group the tab landed in", () => {
    const groups = twoGroups();

    expect(soleGroup(groups)).toBeNull();
    expect(groups.layout.root).toMatchObject({ kind: "split", direction: "row" });
    expect(shape(groups)).toEqual([["a", "b"], ["c"]]);
    expect(focusedTab(groups)).toBe("c");
    expect(visibleViews(groups.layout)).toEqual(["a", "c"]);
    expect(["a", "b", "c"].map((id) => containerOf(groups.layout, id)?.groupId)).toEqual([FIRST_GROUP, FIRST_GROUP, groups.focused]);

    const below = moveTab(groups, "b", { groupId: FIRST_GROUP, zone: "bottom" });
    expect(shape(below)).toEqual([["a"], ["b"], ["c"]]);
    expect(focusedTab(below)).toBe("b");
  });

  it("leaves the tabs alone when a move would change nothing", () => {
    const one = tabGroups(["a"], "a");
    expect(moveTab(one, "a", { groupId: FIRST_GROUP, zone: "right" })).toBe(one);
    expect(moveTab(one, "missing", { groupId: FIRST_GROUP, zone: "right" })).toBe(one);
  });

  it("moves a tab into another group at a place, and removes a group that lost its last tab", () => {
    const groups = twoGroups();
    const right = groups.focused;

    const moved = moveTab(groups, "a", { groupId: right, zone: "center", index: 0 });
    expect(shape(moved)).toEqual([["b"], ["a", "c"]]);
    expect(focusedTab(moved)).toBe("a");

    const merged = moveTab(moved, "b", { groupId: right, zone: "center" });
    expect(soleGroup(merged)).toMatchObject({ views: ["a", "c", "b"], active: "b" });
  });

  it("reorders a tab inside its group to a final place, clamped to the group", () => {
    const groups = tabGroups(["a", "b", "c"], "a");

    expect(shape(reorderTab(groups, "a", 2))).toEqual([["b", "c", "a"]]);
    expect(shape(reorderTab(groups, "c", 0))).toEqual([["c", "a", "b"]]);
    expect(shape(reorderTab(groups, "a", 9))).toEqual([["b", "c", "a"]]);
    expect(reorderTab(groups, "b", 1)).toBe(groups);
    expect(reorderTab(groups, "missing", 0)).toBe(groups);
  });

  it("opens a tab in the focused group and makes it that group's active tab", () => {
    const groups = focusGroup(twoGroups(), FIRST_GROUP);

    const opened = addTab(groups, "d");
    expect(shape(opened)).toEqual([["a", "b", "d"], ["c"]]);
    expect(focusedTab(opened)).toBe("d");
    expect(opened.focused).toBe(FIRST_GROUP);
  });

  it("activates a tab in whichever group holds it and focuses that group", () => {
    const groups = focusGroup(twoGroups(), FIRST_GROUP);

    const shown = activateTab(groups, "c");
    expect(focusedTab(shown)).toBe("c");
    expect(shown.focused).not.toBe(FIRST_GROUP);

    const back = activateTab(shown, "b");
    expect(back.focused).toBe(FIRST_GROUP);
    expect(visibleViews(back.layout)).toEqual(["b", "c"]);
    expect(activateTab(back, "b")).toBe(back);
    expect(activateTab(back, "missing")).toBe(back);
  });

  it("focuses only groups that exist", () => {
    const groups = twoGroups();
    expect(focusGroup(groups, "nope")).toBe(groups);
    expect(focusGroup(groups, groups.focused)).toBe(groups);
    expect(focusGroup(groups, FIRST_GROUP).focused).toBe(FIRST_GROUP);
  });

  it("closes a tab, removes its group when it was the last one, and focuses the group that takes the room", () => {
    const groups = twoGroups();

    const closed = closeTab(groups, "c");
    expect(soleGroup(closed)).toMatchObject({ views: ["a", "b"] });
    expect(closed.focused).toBe(FIRST_GROUP);

    const left = closeTab(focusGroup(groups, FIRST_GROUP), "a");
    expect(shape(left)).toEqual([["b"], ["c"]]);
    expect(left.focused).toBe(FIRST_GROUP);
    expect(focusedTab(left)).toBe("b");

    const three = moveTab(groups, "b", { groupId: FIRST_GROUP, zone: "right" });
    const middle = three.focused;
    const gone = closeTab(three, "b");
    expect(groupsOf(gone.layout.root).map((group) => group.id)).not.toContain(middle);
    expect(focusedTab(gone)).toBe("c");
    expect(closeTab(gone, "missing")).toBe(gone);
  });

  it("resizes a split between groups and clamps tiny shares", () => {
    const groups = twoGroups();
    const split = groups.layout.root as SplitNode;

    const resized = resizeGroups(groups, split.id, [3, 1]);
    expect((resized.layout.root as SplitNode).weights).toEqual([0.75, 0.25]);
    expect(resizeGroups(groups, "missing", [1, 1])).toBe(groups);
    expect(resizeGroups(groups, split.id, [1])).toBe(groups);
  });

  it("reconciles saved groups with the tabs that exist: drops the gone, adds the new to the focused group, shows the active one", () => {
    const groups = twoGroups();

    const kept = reconcileTabGroups(groups, ["a", "c", "d"], "a");
    expect(shape(kept)).toEqual([["a"], ["c", "d"]]);
    expect(focusedTab(kept)).toBe("a");

    const gone = reconcileTabGroups(groups, ["a", "b"], null);
    expect(soleGroup(gone)).toMatchObject({ views: ["a", "b"] });
  });

  it("parses saved groups, repairs a stale focus and rejects what is not a layout", () => {
    const groups = twoGroups();
    const saved = JSON.parse(JSON.stringify(groups)) as unknown;

    expect(parseTabGroups(saved)).toEqual(groups);
    expect(parseTabGroups({ ...(saved as object), focused: "gone" })?.focused).toBe(FIRST_GROUP);
    expect(parseTabGroups({ layout: groups.layout })?.focused).toBe(FIRST_GROUP);
    expect(parseTabGroups(null)).toBeNull();
    expect(parseTabGroups("groups")).toBeNull();
    expect(parseTabGroups({ layout: { schema: 9 }, focused: FIRST_GROUP })).toBeNull();
  });
});
