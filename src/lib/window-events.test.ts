import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  tauri: false,
  label: "project-2",
  listen: vi.fn(async () => () => {}),
}));

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => api.tauri }));
vi.mock("@tauri-apps/api/event", () => ({ listen: api.listen }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => {
    if (!api.label) throw new Error("no window");
    return { label: api.label };
  },
}));

import { currentWindowLabel, isProjectWindowLabel, listenHere } from "./window-events";

afterEach(() => {
  api.tauri = false;
  api.label = "project-2";
  api.listen.mockClear();
});

describe("window events", () => {
  it("knows which labels are project windows", () => {
    expect(isProjectWindowLabel("main")).toBe(true);
    expect(isProjectWindowLabel("project-12")).toBe(true);
    for (const label of ["preview", "update", "project-", "project-x", "quick-capture", "preview-project-2"]) {
      expect(isProjectWindowLabel(label), label).toBe(false);
    }
  });

  it("listens only to this window inside the app", async () => {
    api.tauri = true;
    const handler = vi.fn();
    await listenHere("menu://about", handler);
    expect(currentWindowLabel()).toBe("project-2");
    expect(api.listen).toHaveBeenCalledWith("menu://about", handler, {
      target: { kind: "WebviewWindow", label: "project-2" },
    });
  });

  it("falls back to a plain listener outside the app or without a window", async () => {
    const handler = vi.fn();
    await listenHere("menu://about", handler);
    expect(api.listen).toHaveBeenLastCalledWith("menu://about", handler);
    api.tauri = true;
    api.label = "";
    expect(currentWindowLabel()).toBeNull();
    await listenHere("menu://undo", handler);
    expect(api.listen).toHaveBeenLastCalledWith("menu://undo", handler);
  });
});
