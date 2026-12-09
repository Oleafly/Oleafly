// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TERMINAL_COLOR_THEMES, type TerminalColorThemeId } from "@/store/settings";
import { appSurfaceColors, resolveTerminalTheme, useAppSurfaceColors } from "./terminal-theme";

const OVERRIDES = {
  terminalBackground: "#000001",
  terminalForeground: "#000002",
  terminalCursorColor: "#000003",
};

const SURFACE = { background: "#0a0a0a", foreground: "#fafafa", cursor: "#b4cbff", selectionBackground: "#253f63" };

afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute("style");
});

describe("terminal theme", () => {
  it("blends Match app into the window with the app's surface, text, cursor and selection colors", () => {
    const theme = resolveTerminalTheme({ terminalColorTheme: "system", ...OVERRIDES }, "dark", SURFACE);
    expect(theme).toMatchObject({
      ...SURFACE,
      cursorAccent: SURFACE.background,
      selectionInactiveBackground: SURFACE.selectionBackground,
      red: TERMINAL_COLOR_THEMES.dark.colors.red,
      brightWhite: TERMINAL_COLOR_THEMES.dark.colors.brightWhite,
    });
  });

  it("keeps the light or dark palette for any token it cannot read", () => {
    expect(resolveTerminalTheme({ terminalColorTheme: "system", ...OVERRIDES }, "light", {})).toEqual({
      ...TERMINAL_COLOR_THEMES.light.colors,
      cursorAccent: TERMINAL_COLOR_THEMES.light.colors.background,
      selectionInactiveBackground: TERMINAL_COLOR_THEMES.light.colors.selectionBackground,
    });
  });

  it("applies custom colors only to a fixed palette and keeps that palette whatever the app theme", () => {
    expect(resolveTerminalTheme({ terminalColorTheme: "dracula", ...OVERRIDES }, "light", SURFACE)).toEqual({
      ...TERMINAL_COLOR_THEMES.dracula.colors,
      background: "#000001",
      foreground: "#000002",
      cursor: "#000003",
    });
  });

  it("falls back to the app theme palette for an unknown palette id", () => {
    const theme = resolveTerminalTheme({ terminalColorTheme: "retired" as TerminalColorThemeId, ...OVERRIDES }, "light", {});
    expect(theme.red).toBe(TERMINAL_COLOR_THEMES.light.colors.red);
    expect(theme.background).toBe("#000001");
  });

  it("reads the surface tokens once per theme and accent", () => {
    const tokens: Record<string, string> = { "--background": "#0A0A0A", "--foreground": "#fafafa" };
    const read = vi.fn(() => ({ getPropertyValue: (name: string) => tokens[name] ?? "" }));
    vi.stubGlobal("getComputedStyle", read);
    document.documentElement.setAttribute("style", "--accent-test: 1");

    expect(appSurfaceColors()).toEqual({ background: "#0a0a0a", foreground: "#fafafa" });
    const reads = read.mock.calls.length;
    expect(appSurfaceColors()).toEqual({ background: "#0a0a0a", foreground: "#fafafa" });
    expect(read.mock.calls.length).toBe(reads);

    document.documentElement.setAttribute("style", "--accent-test: 2");
    tokens["--background"] = "#ffffff";
    expect(appSurfaceColors()).toEqual({ background: "#ffffff", foreground: "#fafafa" });
    expect(read.mock.calls.length).toBeGreaterThan(reads);
  });

  it("keeps the same colors when the root changes without touching a surface token", () => {
    const tokens: Record<string, string> = { "--background": "#0a0a0a" };
    vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: (name: string) => tokens[name] ?? "" }));
    document.documentElement.setAttribute("style", "--cm-font-size: 14px");
    const before = appSurfaceColors();

    document.documentElement.setAttribute("style", "--cm-font-size: 16px");

    expect(appSurfaceColors()).toBe(before);
  });

  it("follows accent and preset changes on the root through one observer it drops when nothing listens", async () => {
    const tokens: Record<string, string> = { "--background": "#0a0a0a", "--primary": "#3366ff" };
    vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: (name: string) => tokens[name] ?? "" }));
    const observe = vi.spyOn(MutationObserver.prototype, "observe");
    const disconnect = vi.spyOn(MutationObserver.prototype, "disconnect");
    document.documentElement.setAttribute("style", "--accent: 1");
    const first = renderHook(() => useAppSurfaceColors());
    const second = renderHook(() => useAppSurfaceColors());
    expect(first.result.current).toMatchObject({ background: "#0a0a0a", cursor: "#3366ff" });
    const watchers = observe.mock.contexts.filter((_, index) => observe.mock.calls[index][0] === document.documentElement);
    expect(watchers).toHaveLength(1);
    expect(observe).toHaveBeenCalledWith(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style"],
    });

    tokens["--primary"] = "#ff6633";
    act(() => document.documentElement.setAttribute("style", "--accent: 2"));
    await waitFor(() => expect(first.result.current.cursor).toBe("#ff6633"));
    expect(second.result.current.cursor).toBe("#ff6633");

    first.unmount();
    expect(disconnect.mock.contexts).not.toContain(watchers[0]);
    second.unmount();
    expect(disconnect.mock.contexts).toContain(watchers[0]);
  });
});
