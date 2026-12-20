// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { installStorageSync } from "@/lib/storage-sync";
import { useCommandPaletteStore } from "./command-palette";

beforeEach(() => {
  localStorage.clear();
  useCommandPaletteStore.setState({ favorites: [], recent: [] });
});

describe("command palette store", () => {
  it("adds and removes a favorite and keeps it across reloads", () => {
    useCommandPaletteStore.getState().toggleFavorite("palette.theme");
    expect(useCommandPaletteStore.getState().favorites).toEqual(["palette.theme"]);
    expect(JSON.parse(localStorage.getItem("oleafly.commandPalette.favorites") ?? "[]")).toEqual(["palette.theme"]);
    useCommandPaletteStore.getState().toggleFavorite("palette.theme");
    expect(useCommandPaletteStore.getState().favorites).toEqual([]);
  });

  it("keeps the five most recent commands, newest first, without repeats", () => {
    const { noteRun } = useCommandPaletteStore.getState();
    for (const id of ["a", "b", "c", "a", "d", "e", "f"]) noteRun(id);
    expect(useCommandPaletteStore.getState().recent).toEqual(["f", "e", "d", "a", "c"]);
    expect(JSON.parse(localStorage.getItem("oleafly.commandPalette.recent") ?? "[]")).toEqual(["f", "e", "d", "a", "c"]);
  });

  it("follows another window's changes and ignores stored values that are not ids", () => {
    const stop = installStorageSync();
    localStorage.setItem("oleafly.commandPalette.favorites", JSON.stringify(["x", 3, null, "y"]));
    window.dispatchEvent(
      new StorageEvent("storage", { key: "oleafly.commandPalette.favorites", storageArea: localStorage }),
    );
    expect(useCommandPaletteStore.getState().favorites).toEqual(["x", "y"]);
    stop();
  });
});
