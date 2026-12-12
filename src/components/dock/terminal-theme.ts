import { useSyncExternalStore } from "react";
import { paintedColorToHex, readCssVariable } from "@/lib/css-color";
import {
  TERMINAL_COLOR_THEMES,
  type TerminalColorThemeId,
  type TerminalThemeColors,
  useSettingsStore,
} from "@/store/settings";

export interface TerminalAppearanceColors {
  terminalColorTheme: TerminalColorThemeId;
  terminalBackground: string;
  terminalForeground: string;
  terminalCursorColor: string;
}

export type TerminalSurfaceColors = Partial<
  Pick<TerminalThemeColors, "background" | "foreground" | "cursor" | "selectionBackground">
>;

const SURFACE_TOKENS = [
  ["background", "--background"],
  ["foreground", "--foreground"],
  ["cursor", "--primary"],
  ["selectionBackground", "--cm-selection-default"],
] as const;

const NO_SURFACE: TerminalSurfaceColors = Object.freeze({});

let surfaceCache: { key: string; colors: TerminalSurfaceColors } | null = null;
let surfaceObserver: MutationObserver | null = null;
const surfaceListeners = new Set<() => void>();

function sameSurface(left: TerminalSurfaceColors, right: TerminalSurfaceColors): boolean {
  return SURFACE_TOKENS.every(([field]) => left[field] === right[field]);
}

export function appSurfaceColors(): TerminalSurfaceColors {
  if (typeof document === "undefined") return NO_SURFACE;
  const root = document.documentElement;
  const key = `${root.className}|${root.getAttribute("style") ?? ""}`;
  if (surfaceCache?.key === key) return surfaceCache.colors;
  const colors: TerminalSurfaceColors = {};
  for (const [field, token] of SURFACE_TOKENS) {
    const value = readCssVariable(token);
    const hex = value ? paintedColorToHex(value) : null;
    if (hex) colors[field] = hex;
  }
  const kept = surfaceCache && sameSurface(surfaceCache.colors, colors) ? surfaceCache.colors : colors;
  surfaceCache = { key, colors: kept };
  return kept;
}

function watchSurface(listener: () => void): () => void {
  surfaceListeners.add(listener);
  if (!surfaceObserver && typeof MutationObserver === "function") {
    surfaceObserver = new MutationObserver(() => {
      for (const notify of [...surfaceListeners]) notify();
    });
    surfaceObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
  }
  return () => {
    surfaceListeners.delete(listener);
    if (surfaceListeners.size > 0) return;
    surfaceObserver?.disconnect();
    surfaceObserver = null;
  };
}

export function useAppSurfaceColors(): TerminalSurfaceColors {
  return useSyncExternalStore(watchSurface, appSurfaceColors);
}

export function resolveTerminalTheme(
  appearance: TerminalAppearanceColors,
  appTheme: "light" | "dark",
  surface: TerminalSurfaceColors = appSurfaceColors(),
): TerminalThemeColors {
  if (appearance.terminalColorTheme === "system") {
    const colors = { ...TERMINAL_COLOR_THEMES[appTheme].colors, ...surface };
    return { ...colors, cursorAccent: colors.background, selectionInactiveBackground: colors.selectionBackground };
  }
  const palette = TERMINAL_COLOR_THEMES[appearance.terminalColorTheme] ?? TERMINAL_COLOR_THEMES[appTheme];
  return {
    ...palette.colors,
    background: appearance.terminalBackground,
    foreground: appearance.terminalForeground,
    cursor: appearance.terminalCursorColor,
  };
}

function useTerminalAppearanceColors(): TerminalAppearanceColors {
  const terminalColorTheme = useSettingsStore((state) => state.terminalColorTheme);
  const terminalBackground = useSettingsStore((state) => state.terminalBackground);
  const terminalForeground = useSettingsStore((state) => state.terminalForeground);
  const terminalCursorColor = useSettingsStore((state) => state.terminalCursorColor);
  return { terminalColorTheme, terminalBackground, terminalForeground, terminalCursorColor };
}

export function useResolvedTerminalTheme(appTheme: "light" | "dark"): TerminalThemeColors {
  return resolveTerminalTheme(useTerminalAppearanceColors(), appTheme, useAppSurfaceColors());
}
