import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { type TerminalTab, useTerminalsStore } from "@/store/terminals";
import { registerTerminalSession, terminalJobs, terminalSessionFor } from "./terminal-sessions";

const tab = (id: string) => ({ id, index: 1, title: id }) as TerminalTab;

describe("terminal sessions", () => {
  beforeEach(() => {
    invoke.mockReset();
    useTerminalsStore.setState({ tabs: [] });
  });

  it("reports every busy shell of a project, naming the tab that shows it", async () => {
    const stop = registerTerminalSession("terminal-2", "p", "term-b");
    useTerminalsStore.setState({ tabs: [{ ...tab("terminal-1"), sessionId: "term-a" }, tab("terminal-2")] });
    invoke.mockResolvedValue([
      { id: "term-a", process: "make" },
      { id: "term-b", process: "node" },
      { id: "term-elsewhere", process: null },
    ]);

    expect(await terminalJobs("p")).toEqual([
      { tabId: "terminal-1", process: "make" },
      { tabId: "terminal-2", process: "node" },
      { tabId: null, process: null },
    ]);
    expect(invoke).toHaveBeenCalledWith("term_foreground", { projectId: "p", ids: undefined });
    await terminalJobs(null);
    expect(invoke).toHaveBeenLastCalledWith("term_foreground", { projectId: null, ids: undefined });

    stop();
    expect(terminalSessionFor("terminal-2")).toBeUndefined();
    invoke.mockRejectedValue(new Error("gone"));
    expect(await terminalJobs("p")).toEqual([]);
  });

  it("asks only about the requested tabs, attached or adopted, and not at all for tabs without a shell", async () => {
    const stop = registerTerminalSession("terminal-2", "p", "term-b");
    useTerminalsStore.setState({ tabs: [{ ...tab("terminal-1"), sessionId: "term-a" }, tab("terminal-2"), tab("terminal-3")] });
    invoke.mockResolvedValue([{ id: "term-b", process: null }]);

    expect(await terminalJobs("p", ["terminal-2", "terminal-3"])).toEqual([{ tabId: "terminal-2", process: null }]);
    expect(invoke).toHaveBeenCalledWith("term_foreground", { projectId: "p", ids: ["term-b"] });
    await terminalJobs("p", ["terminal-1"]);
    expect(invoke).toHaveBeenLastCalledWith("term_foreground", { projectId: "p", ids: ["term-a"] });
    invoke.mockClear();
    expect(await terminalJobs("p", ["terminal-3"])).toEqual([]);
    expect(invoke).not.toHaveBeenCalled();
    stop();
  });

  it("keeps a newer session when an older one forgets the tab", () => {
    const stopOld = registerTerminalSession("terminal-1", "p", "term-old");
    const stopNew = registerTerminalSession("terminal-1", "p", "term-new");
    stopOld();
    expect(terminalSessionFor("terminal-1")).toEqual({ projectId: "p", sessionId: "term-new" });
    stopNew();
    expect(terminalSessionFor("terminal-1")).toBeUndefined();
  });
});
