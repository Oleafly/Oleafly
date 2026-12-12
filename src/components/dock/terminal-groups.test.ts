// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import enWorkspace from "@/i18n/locales/en/workspace.json" with { type: "json" };
import { TERMINAL_LIMIT, terminalLimitMessage, useTerminalsStore } from "@/store/terminals";

const announce = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/announcer", () => ({ announce }));

import {
  TERMINALS_PER_GROUP,
  currentTerminalGroups,
  cycleTerminal,
  cycleTerminals,
  groupOf,
  listOrder,
  nextActiveAfterClose,
  normalizeGroups,
  splitGroups,
  splitLimitMessage,
  splitRefusal,
  splitTerminal,
  terminalPaneId,
  useTerminalGroupsStore,
  withoutTerminals,
  type TerminalGroup,
} from "./terminal-groups";

function group(id: string, terminalIds: string[], direction: TerminalGroup["direction"] = "sideBySide"): TerminalGroup {
  return { id, terminalIds, direction };
}

function ids(): string[] {
  return useTerminalsStore.getState().tabs.map((tab) => tab.id);
}

function activeId(): string | null {
  return useTerminalsStore.getState().activeId;
}

describe("terminal group model", () => {
  it("puts every terminal in a group, drops unknown and repeated ids, and sorts groups by their first terminal", () => {
    const groups = normalizeGroups(
      [group("c", ["c", "missing"]), group("a", ["a", "b", "a"]), group("gone", ["gone"])],
      ["a", "b", "c", "d"],
    );
    expect(groups).toEqual([group("a", ["a", "b"]), group("c", ["c"]), group("d", ["d"])]);
    const kept = [group("a", ["a"])];
    expect(normalizeGroups(kept, ["a"])[0]).toBe(kept[0]);
  });

  it("inserts a split right after the active terminal and gives the whole group the new direction", () => {
    const groups = [group("a", ["a", "b"]), group("c", ["c"])];
    expect(splitGroups(groups, "a", "n", "stacked")).toEqual([group("a", ["a", "n", "b"], "stacked"), group("c", ["c"])]);
    expect(splitGroups([...groups, group("n", ["n"])], "c", "n", "sideBySide")).toEqual([
      group("a", ["a", "b"]),
      group("c", ["c", "n"]),
    ]);
  });

  it("picks the next terminal in the group, then the previous one, then the list neighbour, then the first", () => {
    const groups = [group("a", ["a"]), group("b", ["b", "c", "d"]), group("e", ["e"]), group("f", ["f"])];
    expect(nextActiveAfterClose(groups, new Set(["c"]), "c")).toBe("d");
    expect(nextActiveAfterClose(groups, new Set(["d"]), "d")).toBe("c");
    expect(nextActiveAfterClose(groups, new Set(["c", "d"]), "d")).toBe("b");
    expect(nextActiveAfterClose(groups, new Set(["b", "c", "d"]), "c")).toBe("e");
    expect(nextActiveAfterClose(groups, new Set(["f"]), "f")).toBe("a");
    expect(nextActiveAfterClose(groups, new Set(["a"]), "e")).toBe("e");
    expect(nextActiveAfterClose(groups, new Set(["e"]), "e", "b")).toBe("b");
    expect(nextActiveAfterClose(groups, new Set(["a", "b", "c", "d", "e", "f"]), "a")).toBeNull();
  });

  it("falls back to the first remaining terminal when the active one is in no group", () => {
    const groups = [group("a", ["a"]), group("b", ["b", "c"])];
    expect(nextActiveAfterClose(groups, new Set(["a"]), "gone")).toBe("b");
    expect(nextActiveAfterClose(groups, new Set(["a"]), null)).toBe("b");
  });

  it("removes closed terminals and empty groups", () => {
    const groups = [group("a", ["a"]), group("b", ["b", "c"])];
    expect(withoutTerminals(groups, new Set(["a", "c"]))).toEqual([group("b", ["b"])]);
    expect(withoutTerminals(groups, new Set(["x"]))[1]).toBe(groups[1]);
    expect(withoutTerminals(groups, new Set(["a", "b", "c"]))).toEqual([]);
  });

  it("cycles through groups in list order and wraps", () => {
    const groups = [group("a", ["a", "c"]), group("b", ["b"])];
    expect(listOrder(groups)).toEqual(["a", "c", "b"]);
    expect(cycleTerminals(groups, "a", 1)).toBe("c");
    expect(cycleTerminals(groups, "c", 1)).toBe("b");
    expect(cycleTerminals(groups, "b", 1)).toBe("a");
    expect(cycleTerminals(groups, "a", -1)).toBe("b");
    expect(cycleTerminals([group("a", ["a"])], "a", 1)).toBeNull();
  });

  it("cycles from the first terminal while none is active", () => {
    const groups = [group("a", ["a", "c"]), group("b", ["b"])];
    expect(cycleTerminals(groups, null, 1)).toBe("c");
    expect(cycleTerminals(groups, null, -1)).toBe("b");
  });

  it("refuses a split in a full group and anything at the terminal cap", () => {
    const full = group("a", ["a", "b", "c", "d"]);
    expect(TERMINALS_PER_GROUP).toBe(4);
    expect(splitRefusal(full, 4)).toBe(splitLimitMessage());
    expect(splitLimitMessage()).toBe(enWorkspace.terminal.splitLimit.replace("{{limit}}", "4"));
    expect(splitRefusal(group("a", ["a"]), TERMINAL_LIMIT)).toBe(terminalLimitMessage());
    expect(splitRefusal(group("a", ["a", "b"]), 2)).toBeNull();
    expect(groupOf([full], "c")).toBe(full);
    expect(groupOf([full], null)).toBeUndefined();
    expect(terminalPaneId("terminal-3")).toBe("terminal-pane-terminal-3");
  });
});

describe("terminal group commands", () => {
  beforeEach(() => {
    localStorage.clear();
    announce.mockClear();
    useTerminalGroupsStore.setState({ groups: [] });
    useTerminalsStore.setState({ projectId: null, tabs: [], activeId: null, counters: {} });
    useTerminalsStore.getState().setProject("project-1");
  });

  it("splits after the active terminal, activates the new one and keeps other groups apart", () => {
    const [first] = ids();
    useTerminalsStore.getState().addTerminal();
    const [, second] = ids();
    useTerminalsStore.getState().activateTerminal(first);

    expect(splitTerminal("sideBySide")).toBe(true);

    const [, , split] = ids();
    expect(activeId()).toBe(split);
    expect(currentTerminalGroups()).toEqual([group(first, [first, split]), group(second, [second])]);
    expect(announce).not.toHaveBeenCalled();
  });

  it("re-lays a split group in the other direction and says so", () => {
    splitTerminal("sideBySide");
    splitTerminal("stacked");
    expect(currentTerminalGroups()[0]).toMatchObject({ direction: "stacked" });
    expect(currentTerminalGroups()[0].terminalIds).toHaveLength(3);
    expect(announce).toHaveBeenCalledWith(enWorkspace.terminal.relaid.stacked);
  });

  it("gives a single terminal the direction of its first split without an announcement", () => {
    splitTerminal("stacked");
    expect(currentTerminalGroups()[0]).toMatchObject({ direction: "stacked" });
    expect(announce).not.toHaveBeenCalled();
  });

  it("stops at four terminals in a group and announces the limit", () => {
    for (let count = 1; count < TERMINALS_PER_GROUP; count += 1) expect(splitTerminal("sideBySide")).toBe(true);
    expect(splitTerminal("sideBySide")).toBe(false);
    expect(ids()).toHaveLength(TERMINALS_PER_GROUP);
    expect(announce).toHaveBeenLastCalledWith(splitLimitMessage());
  });

  it("stops at the total cap of ten terminals", () => {
    for (let count = 1; count < TERMINAL_LIMIT; count += 1) useTerminalsStore.getState().addTerminal();
    expect(splitTerminal("stacked")).toBe(false);
    expect(ids()).toHaveLength(TERMINAL_LIMIT);
    expect(announce).toHaveBeenLastCalledWith(terminalLimitMessage());
  });

  it("adds a new terminal as its own group at the end", () => {
    splitTerminal("sideBySide");
    useTerminalsStore.getState().addTerminal();
    const groups = currentTerminalGroups();
    expect(groups).toHaveLength(2);
    expect(groups[1].terminalIds).toEqual([activeId()]);
  });

  it("cycles through every terminal across groups from the shortcut", () => {
    const [first] = ids();
    splitTerminal("sideBySide");
    const [, split] = ids();
    useTerminalsStore.getState().addTerminal();
    const [, , last] = ids();

    cycleTerminal(1);
    expect(activeId()).toBe(first);
    cycleTerminal(1);
    expect(activeId()).toBe(split);
    cycleTerminal(-1);
    cycleTerminal(-1);
    expect(activeId()).toBe(last);
  });

  it("does nothing without a project", () => {
    useTerminalsStore.getState().setProject(null);
    expect(splitTerminal("sideBySide")).toBe(false);
    cycleTerminal(1);
    expect(activeId()).toBeNull();
  });
});
