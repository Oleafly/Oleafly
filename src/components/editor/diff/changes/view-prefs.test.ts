// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});

describe("useDiffViewPrefs", () => {
  it("starts with wrapping on, whitespace shown and the tree hidden, and remembers each toggle", async () => {
    const fresh = (await import("./view-prefs")).useDiffViewPrefs;
    expect(fresh.getState()).toMatchObject({ wrap: true, hideWhitespace: false, tree: false });
    fresh.getState().setToggle("wrap", false);
    fresh.getState().setToggle("hideWhitespace", true);
    fresh.getState().setToggle("tree", true);
    vi.resetModules();
    const reloaded = (await import("./view-prefs")).useDiffViewPrefs;
    expect(reloaded.getState()).toMatchObject({ wrap: false, hideWhitespace: true, tree: true });
  });

  it("follows a toggle changed in another window", async () => {
    const { useDiffViewPrefs } = await import("./view-prefs");
    const { installStorageSync } = await import("@/lib/storage-sync");
    const uninstall = installStorageSync(window);
    try {
      localStorage.setItem("oleafly.diff.tree", "1");
      localStorage.setItem("oleafly.diff.wrap", "0");
      window.dispatchEvent(new StorageEvent("storage", { key: "oleafly.diff.tree", storageArea: localStorage }));
      expect(useDiffViewPrefs.getState()).toMatchObject({ wrap: false, hideWhitespace: false, tree: true });
    } finally {
      uninstall();
    }
  });
});
