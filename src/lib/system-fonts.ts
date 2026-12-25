import { invoke } from "@tauri-apps/api/core";

export interface SystemFontFamily {
  readonly name: string;
  readonly monospace: boolean;
  /** ISO 15924 codes of the right-to-left scripts it draws. Missing when nobody has looked. */
  readonly rtlScripts?: readonly string[];
}

export function drawsRtlText(family: SystemFontFamily): boolean {
  return (family.rtlScripts?.length ?? 0) > 0;
}

let cached: readonly SystemFontFamily[] | null = null;
let inFlight: Promise<readonly SystemFontFamily[]> | null = null;

export function cachedSystemFonts(): readonly SystemFontFamily[] | null {
  return cached;
}

export function listSystemFonts(): Promise<readonly SystemFontFamily[]> {
  inFlight ??= invoke<SystemFontFamily[]>("list_system_fonts")
    .then((families) => {
      cached = families;
      return families;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

export function resetSystemFontsCache(): void {
  cached = null;
  inFlight = null;
}
