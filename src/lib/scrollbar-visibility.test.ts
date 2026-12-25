// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useSettingsStore } from "@/store/settings";
import { installScrollbarVisibility } from "./scrollbar-visibility";
import { installStorageSync } from "./storage-sync";

const KEY = "oleafly.alwaysShowScrollbars";
const always = () => document.documentElement.hasAttribute("data-scrollbars-always");

describe("installScrollbarVisibility", () => {
  let stops: (() => void)[] = [];

  beforeEach(() => {
    localStorage.clear();
    useSettingsStore.setState({ alwaysShowScrollbars: false });
  });

  afterEach(() => {
    for (const stop of stops) stop();
    stops = [];
    document.documentElement.removeAttribute("data-scrollbars-always");
  });

  it("applies the saved choice at launch, then every change, a reset included", () => {
    useSettingsStore.setState({ alwaysShowScrollbars: true });
    stops = [installScrollbarVisibility()];
    expect(always()).toBe(true);

    useSettingsStore.getState().setAlwaysShowScrollbars(false);
    expect(always()).toBe(false);
    useSettingsStore.getState().setAlwaysShowScrollbars(true);
    expect(always()).toBe(true);
    useSettingsStore.getState().resetAppearancePreferences();
    expect(always()).toBe(false);
  });

  it("follows a change made in another window", () => {
    stops = [installStorageSync(), installScrollbarVisibility()];
    localStorage.setItem(KEY, "1");
    window.dispatchEvent(new StorageEvent("storage", { key: KEY, storageArea: localStorage }));
    expect(always()).toBe(true);
  });

  it("stops with its subscription", () => {
    installScrollbarVisibility()();
    useSettingsStore.getState().setAlwaysShowScrollbars(true);
    expect(always()).toBe(false);
  });
});
