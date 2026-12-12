// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TerminalSessionInfo } from "@/lib/terminal-ipc";
import type { TerminalTab } from "@/store/terminals";
import {
  adoptionOrder,
  closeProjectTerminals,
  readTerminalLayout,
  restoredGroups,
  writeTerminalLayout,
} from "./terminal-layout";

const ipc = vi.hoisted(() => ({
  termList: vi.fn(async (_projectId: string) => [] as Array<{ id: string }>),
  termKill: vi.fn(async (_projectId: string, _id: string) => {}),
}));
vi.mock("@/lib/terminal-ipc", () => ipc);

function tab(id: string, index: number): TerminalTab {
  return {
    id,
    index,
    title: `Terminal ${index}`,
    color: null,
    autoStart: false,
    bell: false,
    oscTitle: null,
    busy: false,
    program: null,
  };
}

function session(id: string, slot: number): TerminalSessionInfo {
  return {
    id,
    slot,
    shell: "posix",
    shellId: "auto",
    shellName: "zsh",
    cols: 80,
    rows: 24,
    busy: false,
    program: null,
    attached: false,
    exited: false,
  };
}

describe("terminal layout", () => {
  beforeEach(() => {
    sessionStorage.clear();
    ipc.termList.mockReset().mockResolvedValue([]);
    ipc.termKill.mockClear();
  });

  it("remembers groups and the active terminal by slot and forgets them when no terminal is left", () => {
    const tabs = [tab("a", 1), tab("b", 2), tab("c", 4)];
    writeTerminalLayout(
      "p",
      tabs,
      [
        { id: "a", terminalIds: ["a", "c"], direction: "stacked" },
        { id: "b", terminalIds: ["b"], direction: "sideBySide" },
      ],
      "c",
    );
    expect(readTerminalLayout("p")).toEqual({
      groups: [
        { direction: "stacked", slots: [1, 4] },
        { direction: "sideBySide", slots: [2] },
      ],
      active: 4,
    });
    expect(readTerminalLayout("other")).toBeNull();

    writeTerminalLayout("p", [], [], null);
    expect(readTerminalLayout("p")).toBeNull();
  });

  it("reads past damaged records", () => {
    sessionStorage.setItem("oleafly.terminal.layout.p", "{not json");
    expect(readTerminalLayout("p")).toBeNull();
    sessionStorage.setItem(
      "oleafly.terminal.layout.p",
      JSON.stringify({ groups: [{ direction: "diagonal", slots: [1] }, { direction: "stacked", slots: [0, "2", 3] }, 7], active: -1 }),
    );
    expect(readTerminalLayout("p")).toEqual({ groups: [{ direction: "stacked", slots: [3] }], active: null });
    sessionStorage.setItem(
      "oleafly.terminal.layout.p",
      JSON.stringify({ groups: [{ direction: "stacked", slots: "1,2" }, { direction: "sideBySide", slots: [0, -2] }], active: 2 }),
    );
    expect(readTerminalLayout("p")).toEqual({ groups: [], active: 2 });
    sessionStorage.setItem("oleafly.terminal.layout.p", JSON.stringify({ groups: "stacked", active: 1 }));
    expect(readTerminalLayout("p")).toEqual({ groups: [], active: 1 });
    sessionStorage.setItem("oleafly.terminal.layout.p", "7");
    expect(readTerminalLayout("p")).toBeNull();
  });

  it("leaves out of the layout a grouped terminal it has no tab for", () => {
    writeTerminalLayout("p", [tab("a", 1), tab("b", 2)], [{ id: "a", terminalIds: ["a", "ghost", "b"], direction: "stacked" }], "ghost");
    expect(readTerminalLayout("p")).toEqual({ groups: [{ direction: "stacked", slots: [1, 2] }], active: null });
  });

  it("goes on without a layout when the browser refuses session storage", async () => {
    const refuse = () => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    };
    const spies = [
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse),
      vi.spyOn(Storage.prototype, "removeItem").mockImplementation(refuse),
    ];
    try {
      expect(() => writeTerminalLayout("p", [tab("a", 1)], [], "a")).not.toThrow();
      expect(() => writeTerminalLayout("p", [], [], null)).not.toThrow();
      ipc.termList.mockResolvedValue([{ id: "term-1" }]);
      await closeProjectTerminals("p");
      expect(ipc.termKill).toHaveBeenCalledWith("p", "term-1");
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it("orders adopted shells by the remembered layout, then by slot", () => {
    const layout = { groups: [{ direction: "stacked" as const, slots: [3, 1] }], active: 1 };
    const sessions = [session("one", 1), session("five", 5), session("two", 2), session("three", 3)];
    expect(adoptionOrder(sessions, layout).map((item) => item.id)).toEqual(["three", "one", "two", "five"]);
    expect(adoptionOrder(sessions, null).map((item) => item.id)).toEqual(["one", "two", "three", "five"]);
    const repeated = { groups: [{ direction: "stacked" as const, slots: [3] }, { direction: "sideBySide" as const, slots: [5, 3] }], active: 3 };
    expect(adoptionOrder(sessions, repeated).map((item) => item.id)).toEqual(["three", "five", "one", "two"]);
  });

  it("rebuilds groups from slots and drops slots with no shell", () => {
    const tabs = [tab("x", 3), tab("y", 1)];
    const layout = {
      groups: [
        { direction: "sideBySide" as const, slots: [3, 9, 1] },
        { direction: "stacked" as const, slots: [8] },
      ],
      active: 3,
    };
    expect(restoredGroups(tabs, layout)).toEqual([{ id: "x", terminalIds: ["x", "y"], direction: "sideBySide" }]);
    expect(restoredGroups(tabs, null)).toEqual([]);
  });

  it("stops every shell of a closed project and forgets its layout", async () => {
    writeTerminalLayout("p", [tab("a", 1)], [], "a");
    ipc.termList.mockResolvedValue([{ id: "term-1" }, { id: "term-2" }]);
    ipc.termKill.mockRejectedValueOnce(new Error("gone"));
    await closeProjectTerminals("p");
    expect(readTerminalLayout("p")).toBeNull();
    expect(ipc.termKill.mock.calls).toEqual([
      ["p", "term-1"],
      ["p", "term-2"],
    ]);

    ipc.termList.mockRejectedValue(new Error("no window"));
    await expect(closeProjectTerminals("p")).resolves.toBeUndefined();
  });
});
