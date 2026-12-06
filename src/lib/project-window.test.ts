import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  tauri: true,
  claim: vi.fn(),
  settle: vi.fn(async () => {}),
  setTitle: vi.fn(async () => {}),
  logError: vi.fn(async () => {}),
  openFile: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => api.tauri }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ setTitle: api.setTitle }) }));
vi.mock("@/lib/log", () => ({ logError: api.logError }));
vi.mock("@/lib/tauri-windows", () => ({
  windowClaimProject: api.claim,
  windowOpenFile: api.openFile,
  windowSettleProject: api.settle,
}));

import {
  claimProjectWindow,
  openFileInOwnerWindow,
  openForwardedFile,
  settleProjectWindow,
  showProjectInTitle,
  windowTitle,
} from "./project-window";

afterEach(() => {
  api.tauri = true;
  vi.clearAllMocks();
});

describe("the project a window shows", () => {
  it("opens when no other window has the project", async () => {
    api.claim.mockResolvedValue({ granted: true, window: "main" });
    await expect(claimProjectWindow("paper")).resolves.toBe(true);
  });

  it("stays put when another window has the project", async () => {
    api.claim.mockResolvedValue({ granted: false, window: "project-2" });
    await expect(claimProjectWindow("paper")).resolves.toBe(false);
  });

  it("still opens when the check itself fails, and logs why", async () => {
    api.claim.mockRejectedValue(new Error("gone"));
    await expect(claimProjectWindow("paper")).resolves.toBe(true);
    expect(api.logError).toHaveBeenCalled();
  });

  it("tells the app which project this window shows, and logs a failure to say so", async () => {
    settleProjectWindow("paper");
    settleProjectWindow(null);
    expect(api.settle.mock.calls).toEqual([["paper"], [null]]);

    const failure = new Error("window closed");
    api.settle.mockRejectedValueOnce(failure);
    settleProjectWindow("paper");
    await vi.waitFor(() =>
      expect(api.logError).toHaveBeenCalledWith("tell Oleafly which project this window shows", failure),
    );
  });

  it("never asks outside the app", async () => {
    api.tauri = false;
    await expect(claimProjectWindow("paper")).resolves.toBe(true);
    settleProjectWindow("paper");
    showProjectInTitle("Paper");
    expect(api.claim).not.toHaveBeenCalled();
    expect(api.settle).not.toHaveBeenCalled();
    expect(api.setTitle).not.toHaveBeenCalled();
  });

  it("names the window after its project", () => {
    expect(windowTitle("Thesis")).toBe("Thesis - Oleafly");
    expect(windowTitle("  ")).toBe("Oleafly");
    showProjectInTitle("Thesis");
    expect(api.setTitle).toHaveBeenCalledWith("Thesis - Oleafly");
  });
});

describe("a file asked for from another window", () => {
  it("is handed to the window that shows its project", async () => {
    api.openFile.mockResolvedValue(true);
    await expect(openFileInOwnerWindow("paper", "main.tex", 4)).resolves.toBe(true);
    expect(api.openFile).toHaveBeenCalledWith("paper", "main.tex", 4);
  });

  it("is not handed on outside the desktop app or when the hand-off fails", async () => {
    api.tauri = false;
    await expect(openFileInOwnerWindow("paper", "main.tex", 0)).resolves.toBe(false);
    expect(api.openFile).not.toHaveBeenCalled();
    api.tauri = true;
    api.openFile.mockRejectedValue(new Error("gone"));
    await expect(openFileInOwnerWindow("paper", "main.tex", 0)).resolves.toBe(false);
    expect(api.logError).toHaveBeenCalledWith("open the file in the window that shows its project", expect.any(Error));
  });

  it("opens in the window that shows the project, at its line", async () => {
    const open = vi.fn(async () => {});
    const goTo = vi.fn();
    await openForwardedFile({ projectId: "paper", path: "main.tex", line: 7 }, () => "paper", open, goTo);
    expect(open).toHaveBeenCalledWith("main.tex");
    expect(goTo).toHaveBeenCalledWith(7);
    await openForwardedFile({ projectId: "paper", path: "refs.bib", line: 0 }, () => "paper", open, goTo);
    expect(open).toHaveBeenLastCalledWith("refs.bib");
    expect(goTo).toHaveBeenCalledTimes(1);
  });

  it("is ignored by a window that shows another project", async () => {
    const open = vi.fn(async () => {});
    await openForwardedFile({ projectId: "paper", path: "main.tex", line: 1 }, () => "thesis", open, vi.fn());
    expect(open).not.toHaveBeenCalled();
  });
});
