// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from "vitest";
import {
  TERMINAL_LIMIT,
  defaultTerminalTitle,
  normalizeTerminalTitle,
  terminalLimitMessage,
  terminalTitlesKey,
  useTerminalsStore,
} from "./terminals";
import enWorkspace from "@/i18n/locales/en/workspace.json" with { type: "json" };

describe("terminals store", () => {
  beforeEach(() => {
    localStorage.clear();
    useTerminalsStore.setState({ projectId: null, tabs: [], activeId: null, counters: {}, adopting: false });
  });

  it("opens one active first terminal per project and keeps repeat calls idempotent", () => {
    const store = useTerminalsStore.getState();
    store.setProject("project-1");
    const first = useTerminalsStore.getState();
    expect(first.tabs).toHaveLength(1);
    expect(first.tabs[0]).toMatchObject({ index: 1, title: "Terminal 1", autoStart: false });
    expect(first.activeId).toBe(first.tabs[0].id);

    store.setProject("project-1");
    expect(useTerminalsStore.getState().tabs).toBe(first.tabs);
  });

  it("numbers new terminals from the highest index used for the project this session", () => {
    const store = useTerminalsStore.getState();
    store.setProject("project-1");
    const second = store.addTerminal();
    expect(second).toMatchObject({ index: 2, title: "Terminal 2", autoStart: true });
    expect(useTerminalsStore.getState().activeId).toBe(second?.id);

    useTerminalsStore.setState((state) => ({ tabs: state.tabs.filter((tab) => tab.id !== second?.id) }));
    const third = store.addTerminal();
    expect(third?.title).toBe("Terminal 3");

    store.setProject("project-2");
    expect(useTerminalsStore.getState().tabs[0].title).toBe("Terminal 1");
    store.setProject("project-1");
    expect(useTerminalsStore.getState().tabs[0].title).toBe("Terminal 4");
  });

  it("refuses an eleventh terminal", () => {
    const store = useTerminalsStore.getState();
    store.setProject("project-1");
    for (let count = 1; count < TERMINAL_LIMIT; count += 1) {
      expect(store.addTerminal()).not.toBeNull();
    }
    expect(useTerminalsStore.getState().tabs).toHaveLength(TERMINAL_LIMIT);
    expect(store.addTerminal()).toBeNull();
    expect(useTerminalsStore.getState().tabs).toHaveLength(TERMINAL_LIMIT);
    expect(store.addTerminal()).toBeNull();
  });

  it("returns null when no project is open", () => {
    expect(useTerminalsStore.getState().addTerminal()).toBeNull();
    expect(useTerminalsStore.getState().tabs).toHaveLength(0);
  });

  it("clamps titles to forty characters", () => {
    const long = "x".repeat(60);
    expect(normalizeTerminalTitle(long, 3)).toHaveLength(40);
    expect(normalizeTerminalTitle("", 3)).toBe(defaultTerminalTitle(3));
  });

  it("ignores corrupt persisted titles", () => {
    localStorage.setItem(terminalTitlesKey("project-1"), "{not json");
    useTerminalsStore.getState().setProject("project-1");
    expect(useTerminalsStore.getState().tabs[0].title).toBe("Terminal 1");

    localStorage.setItem(terminalTitlesKey("project-3"), JSON.stringify({ "1": 7, "2": " " }));
    useTerminalsStore.getState().setProject("project-3");
    expect(useTerminalsStore.getState().tabs[0].title).toBe("Terminal 1");
  });

  it("clears the tabs when the project closes and keeps the numbering", () => {
    const store = useTerminalsStore.getState();
    store.setProject("project-1");
    store.addTerminal();
    store.setProject(null);
    expect(useTerminalsStore.getState()).toMatchObject({ projectId: null, tabs: [], activeId: null });
    store.setProject("project-1");
    expect(useTerminalsStore.getState().tabs[0].title).toBe("Terminal 3");
  });

  it("reads titles stored before colors existed and ignores unknown color names", () => {
    localStorage.setItem(
      terminalTitlesKey("project-1"),
      JSON.stringify({ "1": "Build", "2": { title: "Watch", color: "neon" }, "3": { color: 4 } }),
    );
    const store = useTerminalsStore.getState();
    store.setProject("project-1");
    expect(useTerminalsStore.getState().tabs[0]).toMatchObject({ title: "Build", color: null });
    expect(store.addTerminal()).toMatchObject({ title: "Watch", color: null });
    expect(store.addTerminal()).toMatchObject({ title: "Terminal 3", color: null });
  });

  it("explains the terminal limit and ignores activating the tab already in front", () => {
    const store = useTerminalsStore.getState();
    store.setProject("project-1");
    const tab = store.addTerminal();
    const before = useTerminalsStore.getState();

    expect(terminalLimitMessage()).toBe(enWorkspace.terminal.limitReached);
    store.activateTerminal(tab?.id ?? "");
    expect(useTerminalsStore.getState()).toBe(before);
  });

  it("renumbers a terminal added while adopting when it takes the slot of an adopted shell", () => {
    const store = useTerminalsStore.getState();
    store.setProject("project-1", true);
    const added = store.addTerminal();
    store.adoptTerminals("project-1", [{ id: "s1", slot: 1, busy: false, program: null }], null);
    const tabs = useTerminalsStore.getState().tabs;
    expect(tabs.map((tab) => [tab.index, tab.title])).toEqual([
      [1, "Terminal 1"],
      [2, "Terminal 2"],
    ]);
    expect(tabs[1].id).toBe(added?.id);
    expect(useTerminalsStore.getState().activeId).toBe(added?.id);
    expect(store.addTerminal()?.index).toBe(3);
  });

  it("queues text to type into one terminal and clears only the text that was typed", () => {
    const store = useTerminalsStore.getState();
    store.setProject("project-1");
    const tab = store.addTerminal();
    const id = tab?.id ?? "";
    store.typeInTerminal(id, "make test");
    const first = useTerminalsStore.getState().tabs.find((entry) => entry.id === id)?.typed;
    expect(first?.text).toBe("make test");
    store.typeInTerminal(id, "make lint");
    store.clearTyped(id, first?.seq ?? 0);
    expect(useTerminalsStore.getState().tabs.find((entry) => entry.id === id)?.typed?.text).toBe("make lint");
    const second = useTerminalsStore.getState().tabs.find((entry) => entry.id === id)?.typed;
    store.clearTyped(id, second?.seq ?? 0);
    expect(useTerminalsStore.getState().tabs.find((entry) => entry.id === id)?.typed).toBeUndefined();
  });

  it("adds a launched terminal with its title, folder, env and command without saving the title", () => {
    const store = useTerminalsStore.getState();
    store.setProject("project-1");
    const tab = store.addTerminal({
      title: "Install Cua Driver",
      cwd: "tools",
      env: { A: "1" },
      launch: { command: "sh", args: ["-c", "echo"] },
    });

    expect(tab).toMatchObject({
      index: 2,
      title: "Install Cua Driver",
      cwd: "tools",
      env: { A: "1" },
      launch: { command: "sh", args: ["-c", "echo"] },
      autoStart: true,
      bell: false,
      oscTitle: null,
    });
    expect(useTerminalsStore.getState().activeId).toBe(tab?.id);
    expect(localStorage.getItem(terminalTitlesKey("project-1"))).toBeNull();
    expect(store.addTerminal({ title: "   " })?.title).toBe("Terminal 3");
  });

  it("marks and clears the bell without touching state twice", () => {
    const store = useTerminalsStore.getState();
    store.setProject("project-1");
    const id = useTerminalsStore.getState().tabs[0].id;

    store.markTerminalBell(id);
    const rung = useTerminalsStore.getState();
    expect(rung.tabs[0].bell).toBe(true);
    store.markTerminalBell(id);
    expect(useTerminalsStore.getState()).toBe(rung);

    store.clearTerminalBell(id);
    const cleared = useTerminalsStore.getState();
    expect(cleared.tabs[0].bell).toBe(false);
    store.clearTerminalBell(id);
    store.markTerminalBell("missing");
    expect(useTerminalsStore.getState()).toBe(cleared);
  });

  it("keeps the program's title", () => {
    const store = useTerminalsStore.getState();
    store.setProject("project-1");
    const id = useTerminalsStore.getState().tabs[0].id;

    store.setTerminalOscTitle(id, "vim main.tex");
    const titled = useTerminalsStore.getState();
    expect(titled.tabs[0]).toMatchObject({ oscTitle: "vim main.tex", title: "Terminal 1" });
    store.setTerminalOscTitle(id, "vim main.tex");
    expect(useTerminalsStore.getState()).toBe(titled);
    expect(localStorage.getItem(terminalTitlesKey("project-1"))).toBeNull();
  });

  it("forgets the program's title when it sets a blank one", () => {
    const store = useTerminalsStore.getState();
    store.setProject("project-1");
    const id = useTerminalsStore.getState().tabs[0].id;

    store.setTerminalOscTitle(id, "vim main.tex");
    store.setTerminalOscTitle(id, "");
    expect(useTerminalsStore.getState().tabs[0].oscTitle).toBeNull();
    store.setTerminalOscTitle(id, "vim main.tex");
    store.setTerminalOscTitle(id, "   ");
    expect(useTerminalsStore.getState().tabs[0].oscTitle).toBeNull();
  });

  it("ignores stored titles that are not a map of slots", () => {
    localStorage.setItem(terminalTitlesKey("project-1"), JSON.stringify(["Build"]));

    useTerminalsStore.getState().setProject("project-1");

    expect(useTerminalsStore.getState().tabs[0].title).toBe(defaultTerminalTitle(1));
  });

  it("waits to adopt the shells a reload left running and numbers new terminals after them", () => {
    localStorage.setItem(terminalTitlesKey("project-1"), JSON.stringify({ "5": "Server" }));
    const store = useTerminalsStore.getState();
    store.setProject("project-1", true);
    expect(useTerminalsStore.getState()).toMatchObject({ projectId: "project-1", tabs: [], adopting: true });

    store.adoptTerminals(
      "project-1",
      [
        { id: "term-a", slot: 2, busy: false, program: null },
        { id: "term-b", slot: 5, busy: true, program: "vim" },
      ],
      5,
    );
    const state = useTerminalsStore.getState();
    expect(state.adopting).toBe(false);
    expect(state.tabs).toMatchObject([
      { index: 2, title: "Terminal 2", sessionId: "term-a", autoStart: true, busy: false },
      { index: 5, title: "Server", sessionId: "term-b", busy: true, program: "vim" },
    ]);
    expect(state.activeId).toBe(state.tabs[1].id);
    expect(store.addTerminal()?.index).toBe(6);
  });

  it("starts one terminal when nothing is left to adopt and ignores a stale adoption", () => {
    const store = useTerminalsStore.getState();
    store.setProject("project-1", true);
    store.adoptTerminals("project-2", [{ id: "term-x", slot: 1, busy: false, program: null }], 1);
    expect(useTerminalsStore.getState().tabs).toEqual([]);

    store.adoptTerminals("project-1", [], null);
    const state = useTerminalsStore.getState();
    expect(state.tabs).toMatchObject([{ index: 1, title: "Terminal 1", autoStart: false }]);
    expect(state.activeId).toBe(state.tabs[0].id);

    store.adoptTerminals("project-1", [{ id: "term-x", slot: 1, busy: false, program: null }], 1);
    expect(useTerminalsStore.getState().tabs).toHaveLength(1);
  });

  it("keeps a terminal opened while adopting active and renumbers a duplicate slot", () => {
    const store = useTerminalsStore.getState();
    store.setProject("project-1", true);
    store.adoptTerminals(
      "project-1",
      [
        { id: "term-a", slot: 3, busy: false, program: null },
        { id: "term-b", slot: 3, busy: false, program: null },
      ],
      null,
    );
    expect(useTerminalsStore.getState().tabs.map((tab) => tab.index)).toEqual([3, 4]);

    useTerminalsStore.setState({ projectId: null, tabs: [], activeId: null, counters: {} });
    store.setProject("project-1", true);
    const opened = store.addTerminal();
    store.adoptTerminals("project-1", [{ id: "term-a", slot: 7, busy: false, program: null }], 7);
    const state = useTerminalsStore.getState();
    expect(state.tabs.map((tab) => tab.sessionId)).toEqual(["term-a", undefined]);
    expect(state.activeId).toBe(opened?.id);
  });

  it("tracks the program a terminal runs without touching state twice", () => {
    const store = useTerminalsStore.getState();
    store.setProject("project-1");
    const [tab] = useTerminalsStore.getState().tabs;
    expect(tab.busy).toBeFalsy();
    store.setTerminalActivity(tab.id, true, "npm");
    const busy = useTerminalsStore.getState().tabs;
    expect(busy[0]).toMatchObject({ busy: true, program: "npm" });
    store.setTerminalActivity(tab.id, true, "npm");
    store.setTerminalActivity("missing", true, "npm");
    expect(useTerminalsStore.getState().tabs).toBe(busy);
    store.setTerminalActivity(tab.id, false, null);
    expect(useTerminalsStore.getState().tabs[0]).toMatchObject({ busy: false, program: null });
  });
});
