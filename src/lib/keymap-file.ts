import { isKeymapPresetId, type KeymapPresetId } from "@/lib/keymap-presets";
import { cleanChanges, type KeymapSource } from "@/store/keymap-profiles";

const FILE_TYPE = "oleafly-keyboard-profile";
const VERSION = 1;

/**
 * The keys that differ from the preset, by name rather than by platform: "Mod"
 * is Command on a Mac and Ctrl elsewhere, so one file works on every computer.
 */
export function keymapFileText(name: string, { base, app, editor }: KeymapSource): string {
  return `${JSON.stringify({ type: FILE_TYPE, version: VERSION, name, basedOn: base, shortcuts: app, editorKeys: editor }, null, 2)}\n`;
}

function withoutOuterMarks(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && ".-".includes(text[start])) start += 1;
  while (end > start && ".-".includes(text[end - 1])) end -= 1;
  return text.slice(start, end);
}

export function keymapFileName(name: string): string {
  const safe = withoutOuterMarks(
    name
      .normalize("NFC")
      .replace(/[\p{Cc}<>:"/\\|?*]+/gu, " ")
      .replace(/\s+/gu, "-"),
  );
  return `${safe || "oleafly"}.keys.json`;
}

export interface ReadKeymapFile extends KeymapSource {
  readonly name: string;
  /** Entries this version has no action for, or whose key can't be used. */
  readonly dropped: readonly string[];
}

export function readKeymapFile(value: unknown): ReadKeymapFile | null {
  if (!value || typeof value !== "object") return null;
  const { type, name, basedOn, shortcuts, editorKeys } = value as Record<string, unknown>;
  if (type !== FILE_TYPE) return null;
  const base: KeymapPresetId = isKeymapPresetId(basedOn) ? basedOn : "oleafly";
  const { changes, dropped } = cleanChanges(shortcuts, editorKeys);
  return { name: typeof name === "string" ? name : "", base, ...changes, dropped };
}
