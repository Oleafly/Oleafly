import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn(async (): Promise<unknown> => undefined));

vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import {
  cancelWindowClose,
  confirmWindowClose,
  windowAnswersClose,
  requestAppQuit,
  windowClaimProject,
  windowLead,
  windowOpenFile,
  windowOpenNew,
  windowSettleProject,
  windowTakeLaunch,
} from "./tauri-windows";

beforeEach(() => {
  invoke.mockReset().mockResolvedValue(undefined);
});

describe("window commands", () => {
  it("opens an empty window on the Library when no target is given", async () => {
    invoke.mockResolvedValue({ window: "project-2", focused: false });
    await expect(windowOpenNew()).resolves.toEqual({ window: "project-2", focused: false });
    expect(invoke).toHaveBeenCalledWith("window_open_new", { projectId: null, request: null, session: null });
  });

  it("opens a window for a project by its id only", async () => {
    await windowOpenNew({ projectId: "thesis" });
    expect(invoke).toHaveBeenCalledWith("window_open_new", { projectId: "thesis", request: null, session: null });
  });

  it("opens a window for a picked folder with its token and the session that picked it", async () => {
    await windowOpenNew({ request: "token-1", session: 7 });
    await windowOpenNew({ request: "token-2", session: null });
    expect(invoke.mock.calls).toEqual([
      ["window_open_new", { projectId: null, request: "token-1", session: 7 }],
      ["window_open_new", { projectId: null, request: "token-2", session: null }],
    ]);
  });

  it("asks the window that shows a project to open one of its files", async () => {
    invoke.mockResolvedValue(true);
    await expect(windowOpenFile("thesis", "chapters/intro.tex", 12)).resolves.toBe(true);
    expect(invoke).toHaveBeenCalledWith("window_open_file", { projectId: "thesis", path: "chapters/intro.tex", line: 12 });
  });

  it("reads what a new window was opened for", async () => {
    const launch = { kind: "project", projectId: "thesis" };
    invoke.mockResolvedValue(launch);
    await expect(windowTakeLaunch()).resolves.toEqual(launch);
    expect(invoke).toHaveBeenCalledWith("window_take_launch");
  });

  it("asks which window leads and which window shows a project", async () => {
    invoke.mockResolvedValueOnce("project-2").mockResolvedValueOnce({ granted: false, window: "main" });
    await expect(windowLead()).resolves.toBe("project-2");
    await expect(windowClaimProject("thesis")).resolves.toEqual({ granted: false, window: "main" });
    await windowSettleProject(null);
    expect(invoke.mock.calls).toEqual([
      ["window_lead"],
      ["window_claim_project", { projectId: "thesis" }],
      ["window_settle_project", { projectId: null }],
    ]);
  });

  it("answers a close or quit request with the matching command", async () => {
    await confirmWindowClose();
    await cancelWindowClose();
    await requestAppQuit(true);
    await windowAnswersClose();
    expect(invoke.mock.calls).toEqual([
      ["confirm_window_close"],
      ["cancel_window_close"],
      ["request_app_quit", { restart: true }],
      ["window_answers_close"],
    ]);
  });
});
