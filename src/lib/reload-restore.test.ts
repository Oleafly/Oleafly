import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  logError: vi.fn(),
  holdBootSplash: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@/lib/log", () => ({ logError: mocks.logError }));
vi.mock("@/lib/boot-telemetry", () => ({ holdBootSplash: mocks.holdBootSplash }));

import { prepareReloadRestore, takeReloadRestore } from "./reload-restore";

const location = { projectId: "p1", path: "main.typ", openTabs: ["main.typ"] };

describe("reading what to reopen after the window was reloaded", () => {
  beforeEach(() => {
    mocks.invoke.mockReset();
    mocks.holdBootSplash.mockReset();
    mocks.logError.mockReset().mockResolvedValue(undefined);
  });

  it("keeps the splash up while a project comes back, and asks Rust only once", async () => {
    const restore = { reason: "crashed", location };
    mocks.invoke.mockResolvedValue(restore);
    await prepareReloadRestore();
    expect(mocks.holdBootSplash).toHaveBeenCalledExactlyOnceWith(null, "reload");
    await expect(takeReloadRestore()).resolves.toEqual(restore);
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith("web_process_take_restore");
  });

  it("holds nothing when no project will reopen", async () => {
    for (const restore of [
      { reason: "crashed_again", location },
      { reason: "reloaded_again", location },
      { reason: "unresponsive", location: null },
      null,
    ]) {
      mocks.invoke.mockResolvedValue(restore);
      await prepareReloadRestore();
      await takeReloadRestore();
    }
    expect(mocks.holdBootSplash).not.toHaveBeenCalled();
  });

  it("starts normally when the answer cannot be read, and asks again once it was taken", async () => {
    mocks.invoke.mockRejectedValueOnce(new Error("no state")).mockResolvedValue(null);
    await prepareReloadRestore();
    await expect(takeReloadRestore()).resolves.toBeNull();
    expect(mocks.logError).toHaveBeenCalledWith("read what to reopen after the window was reloaded", expect.any(Error));
    expect(mocks.holdBootSplash).not.toHaveBeenCalled();
    await expect(takeReloadRestore()).resolves.toBeNull();
    expect(mocks.invoke).toHaveBeenCalledTimes(2);
  });
});
