// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ listProjects: vi.fn(), projectWindow: true }));

vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri")>()),
  listProjects: api.listProjects,
}));

vi.mock("@/lib/window-events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/window-events")>()),
  inProjectWindow: () => api.projectWindow,
}));

import type { ProjectInfo } from "@/lib/tauri";
import { installStorageSync } from "@/lib/storage-sync";
import { useFilesStore } from "@/store/files";

const KEY = "oleafly.projects.signature";

function project(id: string, updated = 1): ProjectInfo {
  return {
    id,
    name: id,
    main_doc: "main.tex",
    kind: "document",
    created_at: 1,
    updated_at: updated,
    has_preview: false,
    exports: [],
    forked_from: null,
    recovery_pending: false,
  };
}

function names(): string[] {
  return useFilesStore.getState().projects.map((entry) => entry.id);
}

const saved = useFilesStore.getState();
let uninstall: () => void = () => {};

beforeEach(() => {
  localStorage.clear();
  api.listProjects.mockReset();
  api.projectWindow = true;
  uninstall = installStorageSync(window);
});

afterEach(() => {
  uninstall();
  useFilesStore.setState(saved, true);
});

describe("the project list in several windows", () => {
  it("tells other windows when this window's list changes, and only then", async () => {
    api.listProjects.mockResolvedValue([project("paper")]);
    await useFilesStore.getState().refreshProjects();
    const first = localStorage.getItem(KEY);
    expect(first).not.toBeNull();

    const writes = vi.spyOn(Storage.prototype, "setItem");
    await useFilesStore.getState().refreshProjects();
    expect(writes).not.toHaveBeenCalled();

    api.listProjects.mockResolvedValue([project("paper"), project("thesis", 2)]);
    await useFilesStore.getState().refreshProjects();
    expect(writes).toHaveBeenCalledWith(KEY, expect.any(String));
    expect(localStorage.getItem(KEY)).not.toBe(first);
    writes.mockRestore();
  });

  it("reloads the list when another window announces a change", async () => {
    api.listProjects.mockResolvedValue([project("paper")]);
    await useFilesStore.getState().refreshProjects();
    expect(names()).toEqual(["paper"]);

    api.listProjects.mockResolvedValue([project("paper"), project("thesis", 2)]);
    localStorage.setItem(KEY, "2:elsewhere");
    window.dispatchEvent(new StorageEvent("storage", { key: KEY, storageArea: localStorage }));

    await vi.waitFor(() => expect(names()).toEqual(["thesis", "paper"]));
  });

  it("leaves the list alone in a window that can't list projects", async () => {
    api.listProjects.mockResolvedValue([project("paper")]);
    await useFilesStore.getState().refreshProjects();
    api.listProjects.mockClear();
    api.projectWindow = false;

    localStorage.setItem(KEY, "2:elsewhere");
    window.dispatchEvent(new StorageEvent("storage", { key: KEY, storageArea: localStorage }));
    await Promise.resolve();

    expect(api.listProjects).not.toHaveBeenCalled();
    expect(names()).toEqual(["paper"]);
  });

  it("logs a reload that fails instead of leaving it unhandled", async () => {
    api.listProjects.mockRejectedValue(new Error("list_projects isn't available"));
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      localStorage.setItem(KEY, "1:elsewhere");
      window.dispatchEvent(new StorageEvent("storage", { key: KEY, storageArea: localStorage }));
      await vi.waitFor(() => expect(api.listProjects).toHaveBeenCalled());
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});
