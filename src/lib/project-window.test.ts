import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  tauri: true,
  claim: vi.fn(),
  settle: vi.fn(async () => {}),
  setTitle: vi.fn(async () => {}),
  logError: vi.fn(async () => {}),
}));

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => api.tauri }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ setTitle: api.setTitle }) }));
vi.mock("@/lib/log", () => ({ logError: api.logError }));
vi.mock("@/lib/tauri-windows", () => ({ windowClaimProject: api.claim, windowSettleProject: api.settle }));

import { claimProjectWindow, settleProjectWindow, showProjectInTitle, windowTitle } from "./project-window";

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
