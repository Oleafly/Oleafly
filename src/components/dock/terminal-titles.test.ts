// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import { terminalTitlesKey, useTerminalsStore, type TerminalTab } from "@/store/terminals";
import {
  renameTerminal,
  setTerminalColor,
  terminalExitMessage,
  terminalLabel,
  terminalTooltip,
} from "./terminal-titles";

describe("terminal titles and colors", () => {
  beforeEach(() => {
    localStorage.clear();
    useTerminalsStore.setState({ projectId: null, tabs: [], activeId: null, counters: {} });
  });

  it("persists renamed titles per project and restores them for the same slot", () => {
    const store = useTerminalsStore.getState();
    store.setProject("project-1");
    const [first] = useTerminalsStore.getState().tabs;
    renameTerminal(first.id, "  Build  ");
    expect(useTerminalsStore.getState().tabs[0].title).toBe("Build");
    expect(JSON.parse(localStorage.getItem(terminalTitlesKey("project-1")) ?? "{}")).toEqual({
      "1": "Build",
    });

    store.setProject("project-2");
    expect(useTerminalsStore.getState().tabs[0].title).toBe("Terminal 1");
    expect(localStorage.getItem(terminalTitlesKey("project-2"))).toBeNull();

    useTerminalsStore.setState({ projectId: null, tabs: [], activeId: null, counters: {} });
    store.setProject("project-1");
    expect(useTerminalsStore.getState().tabs[0].title).toBe("Build");
  });

  it("falls back to the default title for blank names and drops the stored entry", () => {
    const store = useTerminalsStore.getState();
    store.setProject("project-1");
    const [first] = useTerminalsStore.getState().tabs;
    renameTerminal(first.id, "Build");
    renameTerminal(first.id, "   ");
    expect(useTerminalsStore.getState().tabs[0].title).toBe("Terminal 1");
    expect(localStorage.getItem(terminalTitlesKey("project-1"))).toBeNull();
  });

  it("persists a tab color beside the title and restores both for the same slot", () => {
    const store = useTerminalsStore.getState();
    store.setProject("project-1");
    const [first] = useTerminalsStore.getState().tabs;

    setTerminalColor(first.id, "mint");
    expect(useTerminalsStore.getState().tabs[0].color).toBe("mint");
    expect(JSON.parse(localStorage.getItem(terminalTitlesKey("project-1")) ?? "{}")).toEqual({
      "1": { color: "mint" },
    });

    renameTerminal(first.id, "Build");
    expect(JSON.parse(localStorage.getItem(terminalTitlesKey("project-1")) ?? "{}")).toEqual({
      "1": { title: "Build", color: "mint" },
    });

    useTerminalsStore.setState({ projectId: null, tabs: [], activeId: null, counters: {} });
    store.setProject("project-1");
    expect(useTerminalsStore.getState().tabs[0]).toMatchObject({
      title: "Build",
      color: "mint",
    });
  });

  it("keeps a custom hex color across a reload and refuses anything that is not a color", () => {
    const store = useTerminalsStore.getState();
    store.setProject("project-1");
    const [first] = useTerminalsStore.getState().tabs;

    setTerminalColor(first.id, "#12abef");
    expect(useTerminalsStore.getState().tabs[0].color).toBe("#12abef");
    useTerminalsStore.setState({ projectId: null, tabs: [], activeId: null, counters: {} });
    store.setProject("project-1");
    expect(useTerminalsStore.getState().tabs[0].color).toBe("#12abef");

    setTerminalColor(useTerminalsStore.getState().tabs[0].id, "#12ab" as never);
    expect(useTerminalsStore.getState().tabs[0].color).toBeNull();
  });

  it("drops the color from storage when it is cleared and keeps the plain title shape", () => {
    const store = useTerminalsStore.getState();
    store.setProject("project-1");
    const [first] = useTerminalsStore.getState().tabs;
    renameTerminal(first.id, "Build");
    setTerminalColor(first.id, "rose");

    setTerminalColor(first.id, null);
    expect(useTerminalsStore.getState().tabs[0].color).toBeNull();
    expect(JSON.parse(localStorage.getItem(terminalTitlesKey("project-1")) ?? "{}")).toEqual({
      "1": "Build",
    });

    renameTerminal(first.id, "   ");
    expect(localStorage.getItem(terminalTitlesKey("project-1"))).toBeNull();
  });

  it("keeps a new name and color for the session when the browser refuses to store them", () => {
    useTerminalsStore.getState().setProject("project-1");
    const [first] = useTerminalsStore.getState().tabs;
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    });
    try {
      expect(() => renameTerminal(first.id, "Build")).not.toThrow();
      expect(() => setTerminalColor(first.id, "mint")).not.toThrow();
    } finally {
      setItem.mockRestore();
    }
    expect(useTerminalsStore.getState().tabs[0]).toMatchObject({ title: "Build", color: "mint" });
    expect(localStorage.getItem(terminalTitlesKey("project-1"))).toBeNull();
  });

  it("ignores a color for an unknown terminal and leaves storage alone", () => {
    const store = useTerminalsStore.getState();
    store.setProject("project-1");
    setTerminalColor("missing", "sky");
    expect(localStorage.getItem(terminalTitlesKey("project-1"))).toBeNull();
    expect(useTerminalsStore.getState().tabs[0].color).toBeNull();
  });

  it("keeps the same title without touching the tabs", () => {
    const store = useTerminalsStore.getState();
    store.setProject("project-1");
    const id = useTerminalsStore.getState().tabs[0].id;
    renameTerminal(id, "Build");
    const renamed = useTerminalsStore.getState().tabs;

    renameTerminal(id, "Build");

    expect(useTerminalsStore.getState().tabs).toBe(renamed);
    expect(JSON.parse(localStorage.getItem(terminalTitlesKey("project-1")) ?? "{}")).toEqual({ 1: "Build" });
  });

  it("ignores a rename for an unknown terminal", () => {
    useTerminalsStore.getState().setProject("project-1");
    const before = useTerminalsStore.getState();
    renameTerminal("missing", "Name");
    expect(useTerminalsStore.getState()).toBe(before);
    expect(localStorage.getItem(terminalTitlesKey("project-1"))).toBeNull();
  });

  it("labels a terminal with its own name, else the program it runs, else its number", () => {
    const tab: TerminalTab = {
      id: "t",
      index: 2,
      title: "Terminal 2",
      color: null,
      autoStart: false,
      bell: false,
      oscTitle: null,
      busy: false,
      program: null,
    };
    expect(terminalLabel(tab)).toBe("Terminal 2");
    expect(terminalTooltip(tab)).toBe("Terminal 2");
    const busy = { ...tab, busy: true, program: "claude" };
    expect(terminalLabel(busy)).toBe("claude");
    expect(terminalTooltip(busy)).toBe("claude");
    expect(terminalTooltip({ ...busy, oscTitle: "~/thesis" })).toBe("~/thesis");
    expect(terminalLabel({ ...busy, title: "Server" })).toBe("Server");
    expect(terminalLabel({ ...tab, program: "stale" })).toBe("Terminal 2");
  });

  it("describes how a shell ended only when there is something to say", () => {
    expect(terminalExitMessage("Build", { code: 2, signal: null })).toBe("Build exited with code 2");
    expect(terminalExitMessage("Build", { code: null, signal: "SIGTERM" })).toBe("Build was stopped by SIGTERM");
    expect(terminalExitMessage("Build", { code: 0, signal: null })).toBeNull();
    expect(terminalExitMessage("Build", undefined)).toBeNull();
  });
});
