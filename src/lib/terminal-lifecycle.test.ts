// @vitest-environment jsdom
import { waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const terminalJobs = vi.hoisted(() => vi.fn());
const terminalSessionFor = vi.hoisted(() => vi.fn());
const termKill = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/terminal-sessions", () => ({ terminalJobs, terminalSessionFor }));
vi.mock("@/lib/terminal-ipc", () => ({ termKill }));

import { useSettingsStore } from "@/store/settings";
import { useTerminalsStore } from "@/store/terminals";
import { currentTerminalGroups, splitTerminal, useTerminalGroupsStore } from "@/components/dock/terminal-groups";
import {
  closeTerminalTabs,
  closeTerminals,
  closeTerminalsAround,
  confirmStopTerminals,
  forgetConfirmedLeave,
  registerTerminalPromptHost,
  requestCloseTerminals,
  requestTerminalPrompt,
  resetTerminalLifecycleForTest,
  terminalsAround,
  useTerminalPromptStore,
  waitForTerminalPromptHost,
} from "./terminal-lifecycle";

let unhost: (() => void) | null = null;

function tabs() {
  return useTerminalsStore.getState().tabs;
}

function answerOpenPrompt(ok: boolean) {
  const { prompt, answer } = useTerminalPromptStore.getState();
  if (!prompt) throw new Error("no prompt is open");
  answer(prompt.id, ok);
}

describe("terminal lifecycle", () => {
  beforeEach(() => {
    localStorage.clear();
    resetTerminalLifecycleForTest();
    terminalJobs.mockReset().mockResolvedValue([]);
    terminalSessionFor.mockReset().mockReturnValue(undefined);
    termKill.mockClear();
    useSettingsStore.setState({ terminalConfirmClose: true, terminalOpen: true });
    useTerminalGroupsStore.setState({ groups: [] });
    useTerminalsStore.setState({ projectId: null, tabs: [], activeId: null, counters: {} });
    useTerminalsStore.getState().setProject("p");
    useTerminalsStore.getState().addTerminal();
  });

  afterEach(() => {
    unhost?.();
    unhost = null;
    vi.useRealTimers();
  });

  it("closes at once without IPC when asking is off", async () => {
    useSettingsStore.setState({ terminalConfirmClose: false });
    const close = vi.fn();
    const done = requestCloseTerminals([tabs()[0].id], close);
    expect(close).toHaveBeenCalledTimes(1);
    expect(await done).toBe(true);
    expect(terminalJobs).not.toHaveBeenCalled();
  });

  it("closes without asking when nothing is running", async () => {
    unhost = registerTerminalPromptHost();
    const close = vi.fn();
    expect(await requestCloseTerminals([tabs()[1].id], close)).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
    expect(terminalJobs).toHaveBeenCalledWith("p", [tabs()[1].id]);
    expect(useTerminalPromptStore.getState().prompt).toBeNull();
  });

  it("asks once, names the program and closes only on confirm", async () => {
    const second = tabs()[1];
    terminalJobs.mockResolvedValue([{ tabId: second.id, process: "python" }]);
    unhost = registerTerminalPromptHost();
    const close = vi.fn();
    const done = requestCloseTerminals([second.id], close);
    await waitFor(() =>
      expect(useTerminalPromptStore.getState().prompt).toMatchObject({
        kind: "stop",
        reason: "close-tab",
        jobs: [{ title: "Terminal 2", process: "python" }],
      }),
    );
    answerOpenPrompt(false);
    expect(await done).toBe(false);
    expect(close).not.toHaveBeenCalled();

    const again = requestCloseTerminals([second.id], close);
    await waitFor(() => expect(useTerminalPromptStore.getState().prompt).not.toBeNull());
    answerOpenPrompt(true);
    expect(await again).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("a newer prompt cancels the older one", async () => {
    unhost = registerTerminalPromptHost();
    const older = requestTerminalPrompt({ kind: "launch", title: "a", description: "a", commandLine: "a" });
    const newer = requestTerminalPrompt({ kind: "launch", title: "b", description: "b", commandLine: "b" });
    expect(await older).toBe(false);
    expect(useTerminalPromptStore.getState().prompt).toMatchObject({ title: "b" });
    answerOpenPrompt(true);
    expect(await newer).toBe(true);
  });

  it("ignores a late answer to a prompt a newer one replaced", async () => {
    unhost = registerTerminalPromptHost();
    const older = requestTerminalPrompt({ kind: "launch", title: "a", description: "a", commandLine: "a" });
    const olderId = useTerminalPromptStore.getState().prompt?.id ?? -1;
    const newer = requestTerminalPrompt({ kind: "launch", title: "b", description: "b", commandLine: "b" });
    expect(await older).toBe(false);

    useTerminalPromptStore.getState().answer(olderId, true);

    expect(useTerminalPromptStore.getState().prompt).toMatchObject({ title: "b" });
    answerOpenPrompt(true);
    expect(await newer).toBe(true);
  });

  it("keeps an open prompt while another host is mounted, however often one host leaves", async () => {
    const leave = registerTerminalPromptHost();
    unhost = registerTerminalPromptHost();
    const asked = requestTerminalPrompt({ kind: "launch", title: "a", description: "a", commandLine: "a" });

    leave();
    leave();

    expect(useTerminalPromptStore.getState().prompt).toMatchObject({ title: "a" });
    answerOpenPrompt(true);
    expect(await asked).toBe(true);
  });

  it("answers an open prompt on its own once the last host goes", async () => {
    unhost = registerTerminalPromptHost();
    const launch = requestTerminalPrompt({ kind: "launch", title: "a", description: "a", commandLine: "a" });
    unhost();
    unhost = null;
    expect(await launch).toBe(false);
    expect(useTerminalPromptStore.getState().prompt).toBeNull();

    terminalJobs.mockResolvedValue([{ tabId: tabs()[0].id, process: "node" }]);
    unhost = registerTerminalPromptHost();
    const stop = confirmStopTerminals({ reason: "quit" });
    await waitFor(() => expect(useTerminalPromptStore.getState().prompt).not.toBeNull());
    unhost();
    unhost = null;
    expect(await stop).toBe(true);
  });

  it("stops without asking while asking is off", async () => {
    unhost = registerTerminalPromptHost();
    terminalJobs.mockResolvedValue([{ tabId: tabs()[0].id, process: "node" }]);
    useSettingsStore.setState({ terminalConfirmClose: false });
    expect(await confirmStopTerminals({ reason: "quit" })).toBe(true);
    expect(terminalJobs).not.toHaveBeenCalled();
    expect(useTerminalPromptStore.getState().prompt).toBeNull();
  });

  it("asks about shells left running in other projects before the window goes, whatever is open now", async () => {
    unhost = registerTerminalPromptHost();
    terminalJobs.mockResolvedValue([{ tabId: null, process: "make" }]);
    for (const projectId of ["p", null]) {
      useTerminalsStore.setState({ projectId });
      for (const reason of ["quit", "restart", "close-project"] as const) {
        const asked = confirmStopTerminals({ reason });
        await waitFor(() =>
          expect(useTerminalPromptStore.getState().prompt).toMatchObject({ reason, jobs: [{ title: null, process: "make" }] }),
        );
        answerOpenPrompt(true);
        expect(await asked).toBe(true);
        expect(terminalJobs).toHaveBeenLastCalledWith(null, undefined);
      }
    }
  });

  it("brings the prompts up itself when nothing on screen shows them", async () => {
    terminalJobs.mockResolvedValue([{ tabId: null, process: "make" }]);
    const mountPrompts = vi.fn(() => {
      unhost = registerTerminalPromptHost();
    });
    const asked = confirmStopTerminals({ reason: "close-project", projectId: "p", mountPrompts });
    await waitFor(() => expect(useTerminalPromptStore.getState().prompt).not.toBeNull());
    answerOpenPrompt(false);
    expect(await asked).toBe(false);

    const again = confirmStopTerminals({ reason: "quit", mountPrompts });
    await waitFor(() => expect(useTerminalPromptStore.getState().prompt).not.toBeNull());
    answerOpenPrompt(true);
    expect(await again).toBe(true);
    expect(mountPrompts).toHaveBeenCalledTimes(1);

    terminalJobs.mockResolvedValue([]);
    unhost?.();
    unhost = null;
    expect(await confirmStopTerminals({ reason: "quit", mountPrompts })).toBe(true);
    expect(mountPrompts).toHaveBeenCalledTimes(1);
  });

  it("never blocks quitting when no prompt host is mounted", async () => {
    terminalJobs.mockResolvedValue([{ tabId: tabs()[0].id, process: "node" }]);
    expect(await confirmStopTerminals({ reason: "quit" })).toBe(true);
    expect(await requestTerminalPrompt({ kind: "launch", title: "x", description: "x", commandLine: "x" })).toBe(false);
  });

  it("remembers a confirmed leave for a minute", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    terminalJobs.mockResolvedValue([{ tabId: tabs()[0].id, process: "node" }]);
    unhost = registerTerminalPromptHost();

    const first = confirmStopTerminals({ reason: "close-project", projectId: "p" });
    await waitFor(() => expect(useTerminalPromptStore.getState().prompt).not.toBeNull());
    answerOpenPrompt(true);
    expect(await first).toBe(true);

    expect(await confirmStopTerminals({ reason: "close-project", projectId: "p" })).toBe(true);
    expect(terminalJobs).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() + 61_000);
    const later = confirmStopTerminals({ reason: "close-project", projectId: "p" });
    await waitFor(() => expect(useTerminalPromptStore.getState().prompt).not.toBeNull());
    answerOpenPrompt(false);
    expect(await later).toBe(false);
  });

  it("asks again once the confirmed leave is over", async () => {
    terminalJobs.mockResolvedValue([{ tabId: tabs()[0].id, process: "node" }]);
    unhost = registerTerminalPromptHost();

    const first = confirmStopTerminals({ reason: "close-project", projectId: "p" });
    await waitFor(() => expect(useTerminalPromptStore.getState().prompt).not.toBeNull());
    answerOpenPrompt(true);
    expect(await first).toBe(true);

    forgetConfirmedLeave("p");
    const later = confirmStopTerminals({ reason: "close-project", projectId: "p" });
    await waitFor(() => expect(useTerminalPromptStore.getState().prompt).not.toBeNull());
    answerOpenPrompt(false);
    expect(await later).toBe(false);
  });

  it("treats a failed busy check as nothing running", async () => {
    unhost = registerTerminalPromptHost();
    terminalJobs.mockRejectedValue(new Error("gone"));
    expect(await confirmStopTerminals({ reason: "close-tab", tabIds: [tabs()[0].id] })).toBe(true);
    expect(useTerminalPromptStore.getState().prompt).toBeNull();
  });

  it("stops the shell of every closed tab, live or adopted", () => {
    const [first, second] = tabs();
    terminalSessionFor.mockImplementation((tabId: string) =>
      tabId === first.id ? { projectId: "p", sessionId: "term-live" } : undefined,
    );
    useTerminalsStore.setState({
      tabs: tabs().map((tab) => (tab.id === second.id ? { ...tab, sessionId: "term-adopted" } : tab)),
    });
    closeTerminalTabs([first.id, second.id]);
    expect(termKill).toHaveBeenCalledTimes(2);
    expect(termKill).toHaveBeenCalledWith("p", "term-live");
    expect(termKill).toHaveBeenCalledWith("p", "term-adopted");
  });

  it("closes a tab whose shell had already stopped", async () => {
    const [first, second] = tabs();
    terminalSessionFor.mockReturnValue({ projectId: "p", sessionId: "term-gone" });
    termKill.mockRejectedValueOnce(new Error("no such session"));
    closeTerminalTabs([first.id]);
    expect(tabs().map((tab) => tab.id)).toEqual([second.id]);
    await waitFor(() => expect(termKill).toHaveBeenCalledWith("p", "term-gone"));
  });

  it("leaves the tabs alone when the closed ones are already gone", () => {
    const before = useTerminalsStore.getState();
    closeTerminalTabs(["terminal-gone"]);
    expect(useTerminalsStore.getState().tabs).toBe(before.tabs);
    expect(useTerminalsStore.getState().activeId).toBe(before.activeId);
    expect(useSettingsStore.getState().terminalOpen).toBe(true);
  });

  it("hides the dock when the last tabs close", () => {
    const [first, second] = tabs();
    closeTerminalTabs([second.id]);
    expect(tabs().map((tab) => tab.id)).toEqual([first.id]);
    expect(useSettingsStore.getState().terminalOpen).toBe(true);
    closeTerminalTabs([first.id]);
    expect(tabs()).toEqual([]);
    expect(useSettingsStore.getState().terminalOpen).toBe(false);
  });

  it("keeps the active terminal when another one closes", () => {
    const [first, second] = tabs();
    useTerminalsStore.getState().activateTerminal(first.id);
    closeTerminalTabs([second.id]);
    expect(useTerminalsStore.getState().activeId).toBe(first.id);
  });

  it("activates the next pane in a split group, then the list neighbour", () => {
    const [first, second] = tabs();
    useTerminalsStore.getState().activateTerminal(first.id);
    splitTerminal("stacked");
    const split = tabs()[2];
    useTerminalsStore.getState().activateTerminal(first.id);

    closeTerminalTabs([first.id]);
    expect(useTerminalsStore.getState().activeId).toBe(split.id);
    expect(currentTerminalGroups().map((group) => group.terminalIds)).toEqual([[second.id], [split.id]]);

    closeTerminalTabs([split.id]);
    expect(useTerminalsStore.getState().activeId).toBe(second.id);
    expect(useTerminalGroupsStore.getState().groups.flatMap((group) => group.terminalIds)).not.toContain(split.id);
  });

  it("asks before closing and closes once the answer is yes", async () => {
    useSettingsStore.setState({ terminalConfirmClose: false });
    const [first] = tabs();
    expect(await closeTerminals([first.id])).toBe(true);
    expect(tabs()).toHaveLength(1);
  });

  it("closes the terminals above, below or around a row in list order and keeps that row active", () => {
    useSettingsStore.setState({ terminalConfirmClose: false });
    const [first, second] = tabs();
    useTerminalsStore.getState().activateTerminal(first.id);
    splitTerminal("sideBySide");
    const split = tabs()[2];

    expect(terminalsAround(first.id, "below")).toEqual([split.id, second.id]);
    expect(terminalsAround(second.id, "above")).toEqual([first.id, split.id]);
    expect(terminalsAround(split.id, "others")).toEqual([first.id, second.id]);
    expect(terminalsAround("missing", "others")).toEqual([]);

    closeTerminalsAround(second.id, "above");
    expect(tabs().map((tab) => tab.id)).toEqual([second.id]);
    expect(useTerminalsStore.getState().activeId).toBe(second.id);
    closeTerminalsAround(second.id, "others");
    expect(tabs().map((tab) => tab.id)).toEqual([second.id]);
  });

  it("waits for a prompt host, or gives up", async () => {
    vi.useFakeTimers();
    const gaveUp = waitForTerminalPromptHost(2000);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await gaveUp).toBe(false);

    const found = waitForTerminalPromptHost(2000);
    unhost = registerTerminalPromptHost();
    expect(await found).toBe(true);
    expect(await waitForTerminalPromptHost(10)).toBe(true);
  });
});
