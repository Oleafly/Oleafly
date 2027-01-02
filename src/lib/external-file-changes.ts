import {
  detectDiskChange,
  reportFileSaveFailure,
  SaveFlushError,
  useFilesStore,
} from "@/store/files";
import { projectFolderAvailable } from "@/store/project-availability";
import { useIndexStore } from "@/store/project-index";
import { formsChangeNeedsRefresh, useTypstFormsStore } from "@/store/typst-forms";
import { collabHoldsDocument } from "@/lib/collab-live-bridge";
import { existingProjectFiles, readFileContent } from "@/lib/tauri";
import { isProjectIntelligencePath } from "@/lib/project-intelligence/source";
import { keepOthersEdits } from "@/lib/opened-text";
import { sharedDocumentLive } from "@/lib/shared-document-writes";

export type ExternalFileChange =
  | { kind: "write"; path: string; content: string }
  | { kind: "create" | "delete"; path: string }
  | { kind: "rename"; from: string; to: string };

export interface ExternalFileChangePayload {
  projectId: string;
  paths?: string[];
  from?: string;
  change?: ExternalFileChange;
}

export function applyExternalFileChange(
  payload: ExternalFileChangePayload,
  selfLabel: string,
) {
  if (payload.from === selfLabel) return;
  const files = useFilesStore.getState();
  if (!payload.projectId) return;
  if (payload.projectId !== files.projectId) return;
  refreshFormsAfter(payload);
  if (applyKnownExternalChange(files, payload.projectId, payload.change)) return;
  void files.refreshTree();
  if (payload.change?.kind === "create") return;
  let paths = payload.paths;
  if (!paths?.length) paths = Object.keys(files.files);
  for (const path of paths) refreshExternalFile(payload.projectId, path, files.files[path]);
}

export interface FolderChangePayload {
  projectId: string;
  paths: string[];
  rescan: boolean;
  structural?: boolean;
  renamed?: [string, string][];
  deleted?: string[];
}

async function refreshAfterFolderChange(
  projectId: string,
  listAgain: boolean,
  sourcesChanged: boolean,
): Promise<void> {
  const treeChanged = listAgain
    ? await useFilesStore.getState().refreshTree({ keepUnchanged: true }).catch(() => false)
    : false;
  if (treeChanged || !sourcesChanged) return;
  if (useFilesStore.getState().projectId !== projectId) return;
  await useIndexStore.getState().rebuildFromDisk();
}

function updateIndexFromHeld(paths: readonly string[]): void {
  const files = useFilesStore.getState().files;
  for (const path of paths) {
    const file = files[path];
    if (file && isProjectIntelligencePath(path)) useIndexStore.getState().updateFile(path, file.content);
  }
}

const MAX_EXISTENCE_CHECKS = 2000;

export async function closeVanishedBuffers(
  projectId: string,
  paths: readonly string[],
  options?: { leaveEmpty?: boolean },
): Promise<Set<string>> {
  const checked = paths.filter((path) => !collabHoldsDocument(path, projectId)).slice(0, MAX_EXISTENCE_CHECKS);
  if (checked.length === 0) return new Set();
  let present: Set<string>;
  try {
    present = new Set(await existingProjectFiles(projectId, checked));
  } catch {
    return new Set();
  }
  const files = useFilesStore.getState();
  if (files.projectId !== projectId || !projectFolderAvailable(projectId)) return new Set();
  const gone = new Set(checked.filter((path) => !present.has(path) && files.files[path] !== undefined));
  for (const path of gone) files.applyExternalDelete(projectId, path, options);
  return gone;
}

export function applyFolderChange(change: FolderChangePayload): void {
  if (!change.projectId || change.projectId !== useFilesStore.getState().projectId) return;
  if (!projectFolderAvailable(change.projectId)) return;
  for (const [from, to] of change.renamed ?? []) {
    useFilesStore.getState().applyExternalRename(change.projectId, from, to);
  }
  for (const path of change.deleted ?? []) {
    useFilesStore.getState().applyExternalDelete(change.projectId, path, { leaveEmpty: true });
  }
  const files = useFilesStore.getState();
  const known = new Set(files.tree.map((entry) => entry.path));
  const listAgain =
    change.rescan ||
    change.structural === true ||
    change.paths.some((path) => !known.has(path));
  const held = change.paths.filter((path) => collabHoldsDocument(path, change.projectId));
  const fromDisk = change.paths.filter((path) => !held.includes(path));
  const sourcesChanged = change.rescan || fromDisk.some(isProjectIntelligencePath);
  updateIndexFromHeld(held);
  void refreshAfterFolderChange(change.projectId, listAgain, sourcesChanged).catch(() => {});
  const affected = (path: string) =>
    change.rescan ||
    change.paths.some((changed) => path === changed || path.startsWith(`${changed}/`));
  const reloaded: string[] = [];
  for (const [path, file] of Object.entries(files.files)) {
    if (!affected(path) || collabHoldsDocument(path, change.projectId)) continue;
    reloaded.push(path);
    if (file.dirty) void detectDiskChange(change.projectId, path);
    else refreshExternalFile(change.projectId, path, file);
  }
  if (listAgain) void closeVanishedBuffers(change.projectId, reloaded, { leaveEmpty: true });
  if (change.rescan || formsChangeNeedsRefresh(change.paths)) void useTypstFormsStore.getState().refresh();
}

function changePaths(change: ExternalFileChange | undefined): string[] {
  if (!change) return [];
  return change.kind === "rename" ? [change.from, change.to] : [change.path];
}

function refreshFormsAfter(payload: ExternalFileChangePayload): void {
  const paths = [...(payload.paths ?? []), ...changePaths(payload.change)];
  if (paths.length === 0 || formsChangeNeedsRefresh(paths)) void useTypstFormsStore.getState().refresh();
}

export function refreshOpenFilesFromDisk(projectId: string | null): void {
  const files = useFilesStore.getState();
  if (!projectId || files.projectId !== projectId || !projectFolderAvailable(projectId)) return;
  void files.refreshTree({ keepUnchanged: true });
  for (const [path, file] of Object.entries(files.files)) {
    refreshExternalFile(projectId, path, file);
  }
  void closeVanishedBuffers(projectId, Object.keys(files.files), { leaveEmpty: true });
  void useTypstFormsStore.getState().refresh();
}

export async function flushOpenFilesToDisk(projectId: string, scope: string): Promise<void> {
  const files = useFilesStore.getState();
  if (files.projectId !== projectId) return;
  try {
    await files.prepareExternalMutation(projectId);
  } catch (error) {
    if (error instanceof SaveFlushError) {
      for (const failure of error.failures) {
        reportFileSaveFailure(scope, projectId, failure.path, failure.reason, true);
      }
    }
    throw error;
  }
}

function applyKnownExternalChange(
  files: ReturnType<typeof useFilesStore.getState>,
  projectId: string,
  change: ExternalFileChange | undefined,
): boolean {
  switch (change?.kind) {
    case "delete":
      files.applyExternalDelete(projectId, change.path);
      return true;
    case "rename":
      files.applyExternalRename(projectId, change.from, change.to);
      return true;
    case "write":
      files.applyExternalWrite(projectId, change.path, change.content, { opener: "assistant" });
      return true;
    default:
      return false;
  }
}

function refreshExternalFile(
  projectId: string,
  path: string,
  file: { content: string; dirty: boolean } | undefined,
) {
  if (!file || file.dirty) return;
  const contentBeforeRead = file.content;
  void readFileContent(projectId, path)
    .then((content) => {
      const current = useFilesStore.getState();
      const latest = current.files[path];
      if (current.projectId !== projectId || latest?.dirty) return;
      if (latest?.content !== contentBeforeRead) return;
      if (!current.applyExternalReload(projectId, path, content)) return;
      const reloaded = useFilesStore.getState().files[path];
      if (sharedDocumentLive(projectId)) keepOthersEdits(projectId, path, contentBeforeRead, reloaded.content);
      if (!isProjectIntelligencePath(path)) return;
      const index = useIndexStore.getState();
      if (index.building) void index.rebuildFromDisk();
      else if (reloaded) index.updateFile(path, reloaded.content);
    })
    .catch(() => {});
}
