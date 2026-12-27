import { invoke } from "@tauri-apps/api/core";
import { refreshOpenFilesFromDisk } from "@/lib/external-file-changes";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";

export interface LegacyFile {
  readonly path: string;
  readonly encoding: string;
  readonly sample: readonly string[];
}

export interface LegacyScan {
  readonly files: readonly LegacyFile[];
  readonly choices: readonly string[];
}

export interface LegacyConversion {
  readonly converted: readonly string[];
  readonly declared: readonly string[];
  readonly failed: readonly { readonly path: string; readonly message: string }[];
  readonly originals: string | null;
}

export interface LegacyGroup {
  readonly guess: string;
  readonly files: readonly LegacyFile[];
}

export function scanLegacyFiles(projectId: string, path: string): Promise<LegacyScan> {
  return invoke("legacy_files_scan", { projectId, path, main: useFilesStore.getState().mainDoc || null });
}

export function previewLegacyFile(projectId: string, path: string, encoding: string): Promise<readonly string[] | null> {
  return invoke("legacy_file_preview", { projectId, path, encoding });
}

export function legacyGroups(files: readonly LegacyFile[]): LegacyGroup[] {
  const groups = new Map<string, LegacyFile[]>();
  for (const file of files) {
    const group = groups.get(file.encoding);
    if (group) group.push(file);
    else groups.set(file.encoding, [file]);
  }
  return Array.from(groups, ([guess, members]) => ({ guess, files: members }));
}

export async function convertLegacyFiles(
  projectId: string,
  files: readonly { path: string; encoding: string }[],
): Promise<LegacyConversion> {
  const done = await invoke<LegacyConversion>("legacy_files_convert", { projectId, files });
  if (useFilesStore.getState().projectId === projectId && done.converted.length + done.declared.length > 0) {
    refreshOpenFilesFromDisk(projectId);
    void useIndexStore.getState().rebuildFromDisk();
  }
  return done;
}
