import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import {
  externalTerminals,
  openExternalTerminal,
  termAck,
  termAttach,
  termDetach,
  termForeground,
  termKill,
  termList,
  termOpen,
  termResize,
  termShells,
  termSpawn,
  termWrite,
} from "./terminal-ipc";

const channel = { id: 7 } as unknown as Parameters<typeof termOpen>[0]["channel"];

beforeEach(() => {
  invoke.mockReset().mockResolvedValue(undefined);
});

describe("terminal IPC command contract", () => {
  it.each([
    ["the external terminals", () => externalTerminals(), "external_terminals", undefined],
    [
      "an external terminal at the project folder",
      () => openExternalTerminal({ projectId: "p", terminal: "iterm" }),
      "open_external_terminal",
      { projectId: "p", terminal: "iterm", cwd: null, command: null, env: null },
    ],
    [
      "an external terminal with a folder, a command and an environment",
      () =>
        openExternalTerminal({
          projectId: "p",
          terminal: "konsole",
          cwd: "chapters",
          command: { command: "latexmk", args: ["-pvc"] },
          env: { TEXINPUTS: "styles:" },
        }),
      "open_external_terminal",
      {
        projectId: "p",
        terminal: "konsole",
        cwd: "chapters",
        command: { command: "latexmk", args: ["-pvc"] },
        env: { TEXINPUTS: "styles:" },
      },
    ],
    [
      "a shell opened over its output channel",
      () => termOpen({ projectId: "p", cols: 100, rows: 30, autostart: true, options: { cwd: "src" }, channel }),
      "term_open",
      { projectId: "p", cols: 100, rows: 30, autostart: true, options: { cwd: "src" }, channel },
    ],
    [
      "a shell started without a pane",
      () => termSpawn("p", { shell: { id: "auto" }, slot: 1 }),
      "term_spawn",
      { projectId: "p", cols: 80, rows: 24, options: { shell: { id: "auto" }, slot: 1 } },
    ],
    ["typed input", () => termWrite("p", "term-1", "ls\r"), "term_write", { id: "term-1", projectId: "p", data: "ls\r" }],
    ["a resize", () => termResize("p", "term-1", 120, 40), "term_resize", { id: "term-1", projectId: "p", cols: 120, rows: 40 }],
    ["a stop", () => termKill("p", "term-1"), "term_kill", { id: "term-1", projectId: "p" }],
    ["read output", () => termAck("p", "term-1", 4096), "term_ack", { id: "term-1", projectId: "p", bytes: 4096 }],
    [
      "the running programs of some shells",
      () => termForeground("p", ["term-1", "term-2"]),
      "term_foreground",
      { projectId: "p", ids: ["term-1", "term-2"] },
    ],
    ["the running programs of every shell", () => termForeground("p"), "term_foreground", { projectId: "p", ids: undefined }],
    ["the project's shells", () => termList("p"), "term_list", { projectId: "p" }],
    [
      "a pane attached to a running shell",
      () => termAttach({ projectId: "p", id: "term-1", cols: 80, rows: 24, channel }),
      "term_attach",
      { projectId: "p", id: "term-1", cols: 80, rows: 24, channel },
    ],
    ["a pane detached from its shell", () => termDetach("p", "term-1", 3), "term_detach", { id: "term-1", projectId: "p", channel: 3 }],
    ["the shells this computer offers", () => termShells(), "term_shells", undefined],
  ] as const)("asks for %s", async (_label, call, command, args) => {
    await call();
    if (args === undefined) expect(invoke).toHaveBeenCalledWith(command);
    else expect(invoke).toHaveBeenCalledWith(command, args);
  });

  it("hands back what the shell side answers", async () => {
    const shells = [{ id: "auto", resolved: "auto", name: "zsh", path: "/bin/zsh", available: true }];
    invoke.mockResolvedValueOnce(shells);
    await expect(termShells()).resolves.toBe(shells);
    invoke.mockRejectedValueOnce(new Error("no such session"));
    await expect(termKill("p", "gone")).rejects.toThrow("no such session");
  });
});
