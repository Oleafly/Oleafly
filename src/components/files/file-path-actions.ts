import type { FileReference } from "@/features/file-links";
import { i18n } from "@/i18n";
import { showInFileManagerLabel } from "@/lib/file-manager-label";
import { revealProject } from "@/lib/tauri";
import { terminalOwnsKey } from "@/lib/terminal-shortcut-guard";
import { notifyError } from "@/lib/toast";
import { useFilesStore } from "@/store/files";
import { matchesShortcut, type ShortcutId, useShortcutStore } from "@/store/shortcuts";

export function copyReference(path: string, reference: FileReference): void {
  void import("@/features/file-links")
    .then((links) => links.copyFileReference(path, reference))
    .catch((error: unknown) => notifyError("copy file reference", error));
}

function revealEntry(path: string): void {
  const { projectId } = useFilesStore.getState();
  if (!projectId) return;
  void revealProject(projectId, path || null).catch((error: unknown) => notifyError("show in folder", error));
}

export const FILE_PATH_SHORTCUTS = ["copyPath", "copyRelativePath", "revealInFileManager"] as const satisfies readonly ShortcutId[];

export type FilePathShortcut = (typeof FILE_PATH_SHORTCUTS)[number];

export const FILE_PATH_ACTIONS: Readonly<Record<FilePathShortcut, (path: string) => void>> = {
  copyPath: (path) => copyReference(path, "path"),
  copyRelativePath: (path) => copyReference(path, "relativePath"),
  revealInFileManager: revealEntry,
};

export function filePathActionLabel(id: FilePathShortcut): string {
  if (id === "copyPath") return i18n.t(($) => $.workspace.files.copyPath);
  if (id === "copyRelativePath") return i18n.t(($) => $.workspace.files.copyRelativePath);
  return showInFileManagerLabel();
}

export function runFilePathShortcut(event: KeyboardEvent, path: string | null): boolean {
  if (event.defaultPrevented || !path || terminalOwnsKey(event)) return false;
  const { bindings } = useShortcutStore.getState();
  const id = FILE_PATH_SHORTCUTS.find((candidate) => matchesShortcut(event, bindings[candidate]));
  if (!id) return false;
  event.preventDefault();
  FILE_PATH_ACTIONS[id](path);
  return true;
}
