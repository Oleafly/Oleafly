// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "@/lib/toast";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { TERMINAL_LIMIT, type TerminalTab, useTerminalsStore } from "@/store/terminals";
import { reportLaunchFailure, runInTerminal, shellBlockCommand, TerminalLaunchError } from "./terminal-launch";

function typedIn(id: string): string | undefined {
  return useTerminalsStore.getState().tabs.find((tab) => tab.id === id)?.typed?.text;
}

function setBusy(id: string, busy: boolean): void {
  useTerminalsStore.getState().setTerminalActivity(id, busy, busy ? "vim" : null);
}

describe("shellBlockCommand", () => {
  it("offers one-line commands in shell languages only", () => {
    for (const language of ["sh", "bash", "zsh", "fish", "shell", "powershell", "pwsh"]) {
      expect(shellBlockCommand(language, "ls -la")).toBe("ls -la");
    }
    expect(shellBlockCommand("python", "print(1)")).toBeNull();
    expect(shellBlockCommand(undefined, "ls")).toBeNull();
  });

  it("refuses several lines, tabs, a trailing backslash, hidden characters and blank blocks", () => {
    expect(shellBlockCommand("sh", "cd a\nls")).toBeNull();
    expect(shellBlockCommand("sh", "echo\ta")).toBeNull();
    expect(shellBlockCommand("sh", "make \\")).toBeNull();
    expect(shellBlockCommand("sh", "rm​ -rf")).toBeNull();
    expect(shellBlockCommand("sh", "echo \u001b[31m")).toBeNull();
    expect(shellBlockCommand("sh", "   ")).toBeNull();
  });
});

describe("runInTerminal", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useTerminalsStore.setState({ projectId: null, tabs: [], activeId: null, counters: {}, adopting: false });
    useFilesStore.setState({ projectId: "p" } as never);
    useSettingsStore.setState({ terminalOpen: false });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("types into the active idle terminal without pressing Enter and opens the dock", async () => {
    useTerminalsStore.getState().setProject("p");
    const first = useTerminalsStore.getState().tabs[0] as TerminalTab;
    const { terminalId } = await runInTerminal("npm test");
    expect(terminalId).toBe(first.id);
    expect(typedIn(first.id)).toBe("npm test");
    expect(useSettingsStore.getState().terminalOpen).toBe(true);
  });

  it("skips a busy terminal for another idle one, and opens a new tab when every terminal is busy", async () => {
    const store = useTerminalsStore.getState();
    store.setProject("p");
    const first = useTerminalsStore.getState().tabs[0] as TerminalTab;
    const second = store.addTerminal() as TerminalTab;
    store.activateTerminal(second.id);
    setBusy(second.id, true);
    expect((await runInTerminal("ls")).terminalId).toBe(first.id);
    expect(useTerminalsStore.getState().activeId).toBe(first.id);
    setBusy(first.id, true);
    const { terminalId } = await runInTerminal("pwd");
    expect([first.id, second.id]).not.toContain(terminalId);
    expect(typedIn(terminalId)).toBe("pwd");
  });

  it("leaves a terminal alone whose own program has only just started", async () => {
    const store = useTerminalsStore.getState();
    store.setProject("p");
    const shell = useTerminalsStore.getState().tabs[0] as TerminalTab;
    const agent = store.addTerminal({ title: "Agent", launch: { command: "opencode", args: [] } }) as TerminalTab;
    expect(useTerminalsStore.getState().activeId).toBe(agent.id);
    expect((await runInTerminal("ls")).terminalId).toBe(shell.id);
    store.activateTerminal(agent.id);
    setBusy(agent.id, false);
    expect((await runInTerminal("ls")).terminalId).toBe(agent.id);
  });

  it("waits for the dock to adopt the project's terminals before choosing one", async () => {
    useTerminalsStore.getState().setProject("p", true);
    const run = runInTerminal("make");
    useTerminalsStore.getState().adoptTerminals("p", [{ id: "s1", slot: 1, busy: false, program: null }], 1);
    const { terminalId } = await run;
    expect(useTerminalsStore.getState().tabs.find((tab) => tab.id === terminalId)?.sessionId).toBe("s1");
    expect(typedIn(terminalId)).toBe("make");
  });

  it("refuses without a project and at the terminal limit", async () => {
    useFilesStore.setState({ projectId: null } as never);
    await expect(runInTerminal("ls")).rejects.toMatchObject({ reason: "no-project" });
    useFilesStore.setState({ projectId: "p" } as never);
    const store = useTerminalsStore.getState();
    store.setProject("p");
    while (useTerminalsStore.getState().tabs.length < TERMINAL_LIMIT) store.addTerminal();
    for (const tab of useTerminalsStore.getState().tabs) setBusy(tab.id, true);
    vi.spyOn(toast, "infoUnique").mockImplementation(() => 0);
    await expect(runInTerminal("ls")).rejects.toMatchObject({ reason: "tab-limit" });
  });

  it("reports failures, except a cancel or the limit it already explained", () => {
    const error = vi.spyOn(toast, "error").mockImplementation(() => 0);
    reportLaunchFailure(new TerminalLaunchError("cancelled"));
    reportLaunchFailure(new TerminalLaunchError("tab-limit"));
    expect(error).not.toHaveBeenCalled();
    reportLaunchFailure(new TerminalLaunchError("no-project"));
    reportLaunchFailure(new Error("boom"));
    expect(error).toHaveBeenCalledTimes(2);
  });
});
