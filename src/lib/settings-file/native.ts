import { invoke } from "@tauri-apps/api/core";

export interface PickedSettingsFile {
  name: string;
  text: string;
}

export function pickSettingsFile(title: string, filter: string): Promise<PickedSettingsFile | null> {
  return invoke<PickedSettingsFile | null>("pick_settings_file", { title, filter });
}

export interface VscodeEditor {
  readonly name: string;
  readonly files: readonly { readonly profile: string | null; readonly text: string }[];
}

/** VS Code and the editors built on it that this computer has, with their keybindings files. */
export function findVscodeKeybindings(): Promise<VscodeEditor[]> {
  return invoke<VscodeEditor[]>("find_vscode_keybindings");
}
