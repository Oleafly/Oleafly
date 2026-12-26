import { isKeymapPresetId, type KeymapPresetId } from "@/lib/keymap-presets";
import { readJson } from "@/lib/local-storage";

export const KEYMAP_PROFILES_KEY = "oleafly.keymapProfiles";

let base: KeymapPresetId | null = null;

/**
 * The preset the profile in use starts from. The two key stores go back to its
 * keys on a reset, and they load before the profile store does, so this reads
 * the stored profile itself.
 */
export function keymapBase(): KeymapPresetId {
  base ??= readJson<KeymapPresetId>(KEYMAP_PROFILES_KEY, "oleafly", (value) => {
    const stored = (value as { base?: unknown } | null)?.base;
    return isKeymapPresetId(stored) ? stored : "oleafly";
  });
  return base;
}

export function setKeymapBase(id: KeymapPresetId | null): void {
  base = id;
}
