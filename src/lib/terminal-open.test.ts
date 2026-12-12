// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({
  termSpawn: vi.fn(async (_projectId: string, _options: unknown) => null as unknown),
}));
vi.mock("@/lib/terminal-ipc", async (original) => ({
  ...(await original<typeof import("@/lib/terminal-ipc")>()),
  termSpawn: ipc.termSpawn,
}));

const layout = vi.hoisted(() => ({ closeProjectTerminals: vi.fn(async (_projectId: string) => {}) }));
vi.mock("@/components/dock/terminal-layout", () => layout);

import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { TERMINAL_LIMIT, useTerminalsStore } from "@/store/terminals";
import { openNewTerminal, projectTerminalStarted, startProjectTerminal, whenTerminalsReady } from "./terminal-open";

beforeEach(() => {
  useTerminalsStore.setState({ projectId: null, tabs: [], activeId: null, counters: {}, adopting: false });
  useFilesStore.setState({ projectId: "p" } as never);
  useSettingsStore.setState({ terminalOpen: false, terminalStartWithProject: true, terminalShell: "auto" });
  ipc.termSpawn.mockClear();
  layout.closeProjectTerminals.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("startProjectTerminal", () => {
  it("starts the first shell without the dock and lets the dock adopt it once it settles", async () => {
    let finish: (value: unknown) => void = () => {};
    ipc.termSpawn.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    startProjectTerminal("p");
    expect(useTerminalsStore.getState()).toMatchObject({ projectId: "p", adopting: true, tabs: [] });
    await vi.waitFor(() =>
      expect(ipc.termSpawn).toHaveBeenCalledWith("p", { shell: { id: "auto", path: expect.anything() }, slot: 1 }),
    );
    startProjectTerminal("p");
    expect(ipc.termSpawn).toHaveBeenCalledTimes(1);
    let settled = false;
    const started = projectTerminalStarted("p").then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    finish({ id: "s1" });
    await started;
    expect(settled).toBe(true);
  });

  it("starts nothing when the setting is off and treats a refused or thrown start as no start", async () => {
    useSettingsStore.setState({ terminalStartWithProject: false });
    startProjectTerminal("p");
    await Promise.resolve();
    expect(ipc.termSpawn).not.toHaveBeenCalled();
    useSettingsStore.setState({ terminalStartWithProject: true });
    ipc.termSpawn.mockImplementationOnce(() => {
      throw new Error("no ipc");
    });
    expect(() => startProjectTerminal("r")).not.toThrow();
    await expect(projectTerminalStarted("r")).resolves.toBeUndefined();
    useSettingsStore.setState({ terminalStartWithProject: true });
    ipc.termSpawn.mockRejectedValueOnce(new Error("restricted folder"));
    startProjectTerminal("q");
    await expect(projectTerminalStarted("q")).resolves.toBeUndefined();
  });

  it("closes the project's shells when the project closes, and keeps them across a switch", () => {
    const stop = startProjectTerminal("p");
    useFilesStore.setState({ projectId: "other" } as never);
    stop();
    expect(layout.closeProjectTerminals).not.toHaveBeenCalled();
    const closing = startProjectTerminal("p");
    useFilesStore.setState({ projectId: null } as never);
    closing();
    expect(useTerminalsStore.getState().projectId).toBeNull();
    return vi.waitFor(() => expect(layout.closeProjectTerminals).toHaveBeenCalledWith("p"));
  });

  it("stops the closed project's shells and leaves a dock that already moved on alone", () => {
    const closing = startProjectTerminal("p");
    useTerminalsStore.getState().setProject("q");
    useFilesStore.setState({ projectId: null } as never);
    closing();
    expect(useTerminalsStore.getState().projectId).toBe("q");
    return vi.waitFor(() => expect(layout.closeProjectTerminals).toHaveBeenCalledWith("p"));
  });
});

describe("opening a new terminal", () => {
  it("adds one at once when the dock is ready, and after the dock adopts the project's shells otherwise", async () => {
    useTerminalsStore.getState().setProject("p");
    openNewTerminal();
    expect(useTerminalsStore.getState().tabs).toHaveLength(2);
    expect(useSettingsStore.getState().terminalOpen).toBe(true);

    useTerminalsStore.setState({ projectId: null, tabs: [], activeId: null, counters: {} });
    useTerminalsStore.getState().setProject("p", true);
    openNewTerminal();
    expect(useTerminalsStore.getState().tabs).toHaveLength(0);
    useTerminalsStore.getState().adoptTerminals("p", [{ id: "s1", slot: 1, busy: false, program: null }], 1);
    await vi.waitFor(() => expect(useTerminalsStore.getState().tabs.map((tab) => tab.index)).toEqual([1, 2]));
  });

  it("stops at the limit and gives up waiting for a dock that never comes", async () => {
    useTerminalsStore.getState().setProject("p");
    while (useTerminalsStore.getState().tabs.length < TERMINAL_LIMIT) useTerminalsStore.getState().addTerminal();
    openNewTerminal();
    expect(useTerminalsStore.getState().tabs).toHaveLength(TERMINAL_LIMIT);

    vi.useFakeTimers();
    useTerminalsStore.setState({ projectId: null, tabs: [], activeId: null, counters: {} });
    useTerminalsStore.getState().setProject("p", true);
    const ready = whenTerminalsReady("p");
    vi.advanceTimersByTime(5000);
    await expect(ready).resolves.toBe(false);
  });

  it("waits through other terminal updates until the dock has adopted the project's shells", async () => {
    useTerminalsStore.getState().setProject("p", true);
    openNewTerminal();
    useTerminalsStore.setState({ counters: { p: 3 } });
    await Promise.resolve();
    expect(useTerminalsStore.getState().tabs).toHaveLength(0);

    useTerminalsStore.getState().adoptTerminals("p", [{ id: "s1", slot: 1, busy: false, program: null }], 1);
    await vi.waitFor(() => expect(useTerminalsStore.getState().tabs).toHaveLength(2));
  });

  it("opens no terminal once it gives up waiting for the dock", async () => {
    vi.useFakeTimers();
    useTerminalsStore.getState().setProject("p", true);
    openNewTerminal();
    await vi.advanceTimersByTimeAsync(5000);
    expect(useTerminalsStore.getState().tabs).toHaveLength(0);
    expect(useSettingsStore.getState().terminalOpen).toBe(true);
  });
});
