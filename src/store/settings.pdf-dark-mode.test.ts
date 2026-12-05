// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSettingsStore } from "./settings";

const KEY = "oleafly.pdf.darkMode";

async function reload(stored: string | null) {
  localStorage.clear();
  if (stored !== null) localStorage.setItem(KEY, stored);
  vi.resetModules();
  return (await import("./settings")).useSettingsStore.getState().pdfDarkMode;
}

beforeEach(() => {
  localStorage.clear();
  useSettingsStore.getState().setPdfDarkMode("off");
});

describe("PDF dark mode setting", () => {
  it("saves each mode in a form older versions still read", () => {
    const saved = (["follow", "on", "off"] as const).map((mode) => {
      useSettingsStore.getState().setPdfDarkMode(mode);
      return [useSettingsStore.getState().pdfDarkMode, localStorage.getItem(KEY)];
    });
    expect(saved).toEqual([
      ["follow", "follow"],
      ["on", "1"],
      ["off", "0"],
    ]);
  });

  it("reads the old switch values and reset defaults after a restart", async () => {
    const restarted = [];
    for (const stored of [null, "1", "0", "on", "off", "follow", "sometimes"]) restarted.push(await reload(stored));
    expect(restarted).toEqual(["off", "on", "off", "on", "off", "follow", "off"]);
  });
});

describe("web page dark mode setting", () => {
  const HTML_KEY = "oleafly.html.darkMode";

  it("follows the app theme until it is set, and keeps its own value apart from the PDF one", async () => {
    localStorage.clear();
    vi.resetModules();
    const fresh = (await import("./settings")).useSettingsStore;
    expect(fresh.getState().htmlDarkMode).toBe("follow");
    fresh.getState().setHtmlDarkMode("off");
    expect(localStorage.getItem(HTML_KEY)).toBe("0");
    expect(fresh.getState().pdfDarkMode).toBe("off");
    fresh.getState().setPdfDarkMode("on");
    expect(fresh.getState().htmlDarkMode).toBe("off");
    localStorage.setItem(HTML_KEY, "1");
    vi.resetModules();
    expect((await import("./settings")).useSettingsStore.getState().htmlDarkMode).toBe("on");
  });
});
