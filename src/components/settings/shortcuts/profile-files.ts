import { i18n } from "@/i18n";
import { textToBase64 } from "@/lib/base64";
import { keymapFileName, keymapFileText, readKeymapFile } from "@/lib/keymap-file";
import { logError } from "@/lib/log";
import { pickSavePath } from "@/lib/native-file-dialog";
import { basename } from "@/lib/path-utils";
import { pickSettingsFile } from "@/lib/settings-file/native";
import { writeBytesFile } from "@/lib/tauri";
import { toast } from "@/lib/toast";
import { isVscodeKeybindings, parseJsonWithComments } from "@/lib/vscode-keybindings";
import { currentKeymap, KEYMAP_PROFILE_LIMIT, profileName, useKeymapProfileStore } from "@/store/keymap-profiles";

export interface PickedVscodeFile {
  readonly name: string;
  readonly rules: readonly unknown[];
}

/** False, with a message, once there is no room for another saved profile. */
export function roomForProfile(): boolean {
  if (useKeymapProfileStore.getState().custom.length < KEYMAP_PROFILE_LIMIT) return true;
  toast.error(i18n.t(($) => $.settings.shortcuts.profiles.limit, { count: KEYMAP_PROFILE_LIMIT }));
  return false;
}

export function announceImported(dropped: number): void {
  const { active, custom } = useKeymapProfileStore.getState();
  const name = profileName(active, custom);
  toast.success(
    dropped > 0
      ? i18n.t(($) => $.settings.shortcuts.profiles.importedSome, { name, count: dropped })
      : i18n.t(($) => $.settings.shortcuts.profiles.imported, { name }),
  );
}

export async function exportKeymapProfile(): Promise<void> {
  const { active, custom } = useKeymapProfileStore.getState();
  const name = profileName(active, custom);
  try {
    const destination = await pickSavePath({
      defaultPath: keymapFileName(name),
      filters: [{ name: i18n.t(($) => $.settings.shortcuts.profiles.fileKind), extensions: ["json"] }],
    });
    if (!destination) return;
    await writeBytesFile(destination, textToBase64(keymapFileText(name, currentKeymap())));
    toast.success(i18n.t(($) => $.settings.shortcuts.profiles.exported, { file: basename(destination) || destination }));
  } catch (error) {
    void logError("export keyboard profile", error);
    toast.error(i18n.t(($) => $.settings.shortcuts.profiles.exportFailed));
  }
}

/**
 * Adds the profile in the file someone picks and switches to it. VS Code's
 * keybindings.json comes back instead, so it can be looked over first.
 */
export async function importKeymapFile(): Promise<PickedVscodeFile | null> {
  if (!roomForProfile()) return null;
  try {
    const kind = i18n.t(($) => $.settings.shortcuts.profiles.fileKind);
    const picked = await pickSettingsFile(kind, kind);
    if (!picked) return null;
    let value: unknown = null;
    try {
      value = parseJsonWithComments(picked.text);
    } catch {
      value = null;
    }
    if (isVscodeKeybindings(value)) return { name: picked.name, rules: value };
    const profile = readKeymapFile(value);
    if (!profile) {
      toast.error(i18n.t(($) => $.settings.shortcuts.profiles.unreadable, { file: picked.name }));
      return null;
    }
    const name = profile.name || picked.name.replace(/(?:\.keys)?\.json$/iu, "");
    useKeymapProfileStore.getState().add({ name, base: profile.base, app: profile.app, editor: profile.editor });
    announceImported(profile.dropped.length);
  } catch (error) {
    void logError("import keyboard profile", error);
    toast.error(i18n.t(($) => $.settings.shortcuts.profiles.readFailed));
  }
  return null;
}
