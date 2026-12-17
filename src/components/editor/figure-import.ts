import type { FileEntry } from "@oleafly/backend-port";
import { foldLatinDiacritics } from "@oleafly/latex";
import { i18n } from "@/i18n";
import { notifyProjectFilesChanged } from "@/lib/cross-window";
import { isEditorMutationLocked } from "@/lib/editor-mutation-lease";
import { dirname, numberedPath, relativeFilePath } from "@/lib/path-utils";
import { foldPath } from "@/lib/project-notes";
import { insertableImageExtension, isInsertableImagePath } from "@/lib/image-mime";
import { logError } from "@/lib/log";
import { takeNativeDrop } from "@/lib/native-drop";
import { uint8ToBase64, writeProjectBytes } from "@/lib/tauri";
import { toast } from "@/lib/toast";
import { useFilesStore } from "@/store/files";
import { clearThumbnailCache } from "@/components/editor/cm/hover-asset";

export const FIGURE_DIRECTORY = "figures";
export const IMAGE_IMPORT_TOAST_KEY = "image-import";
export const PASTED_FIGURE_WIDTH = String.raw`0.8\linewidth`;

const GENERIC_NAME = /^(?:image|blob|clipboard|pasted)?(?:\.[a-z0-9]+)?$/iu;

export interface ImportedImage {
  path: string;
  latexPath: string;
}

export function importableImageFiles(files: ArrayLike<File> | null | undefined): File[] {
  return Array.from(files ?? []).filter((file) => insertableImageExtension(file.type) !== undefined);
}

function joinPath(directory: string, name: string): string {
  return directory === "" ? name : `${directory}/${name}`;
}

export async function nativeDroppedImages(): Promise<File[]> {
  const images = (await takeNativeDrop()).filter(({ name }) => isInsertableImagePath(name));
  try {
    return await Promise.all(images.map((image) => image.read()));
  } catch (error) {
    void logError("read dropped image", error);
    toast.errorUnique(IMAGE_IMPORT_TOAST_KEY, i18n.t(($) => $.editor.paste.imageFailed));
    return [];
  }
}

export function figureDirectory(tree: readonly FileEntry[], mainDoc: string): string {
  const folder = dirname(mainDoc);
  const isFolder = (path: string) => tree.some((entry) => entry.is_dir && entry.path === path);
  return [joinPath(folder, FIGURE_DIRECTORY), FIGURE_DIRECTORY].find(isFolder) ?? folder;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function timestampedImageName(now: Date, extension: string): string {
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `pasted-image-${date}-${time}.${extension}`;
}

function trimEdges(value: string, edge: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && edge.includes(value[start])) start += 1;
  while (end > start && edge.includes(value[end - 1])) end -= 1;
  return value.slice(start, end);
}

function sanitizedStem(stem: string): string {
  const collapsed = foldLatinDiacritics(stem)
    .replaceAll(/[^A-Za-z0-9._-]+/gu, "-")
    .replaceAll(/-{2,}/gu, "-")
    .replaceAll(/-(?=\.)/gu, "");
  return trimEdges(collapsed, "-.");
}

export function preferredImageName(file: File, now: Date): string {
  const name = file.name.replace(/^.*[/\\]/u, "");
  const dot = name.lastIndexOf(".");
  const ownExtension = dot >= 0 && /^[A-Za-z0-9]+$/u.test(name.slice(dot + 1)) ? name.slice(dot + 1) : "";
  const stem = ownExtension === "" ? name : name.slice(0, dot);
  const typeExtension = insertableImageExtension(file.type) ?? "png";
  const extension = ownExtension || typeExtension;
  const base = sanitizedStem(stem);
  const lostEveryLetter = !/[A-Za-z]/u.test(base) && /\p{L}/u.test(stem);
  if (base === "" || GENERIC_NAME.test(base) || lostEveryLetter) {
    return timestampedImageName(now, typeExtension);
  }
  return `${base}.${extension}`;
}

export function uniqueProjectPath(candidate: string, tree: readonly FileEntry[]): string {
  const taken = new Set(tree.map((entry) => foldPath(entry.path)));
  return numberedPath(candidate, (path) => taken.has(foldPath(path)));
}

export function pastedImagePath(file: File, tree: readonly FileEntry[], mainDoc: string, now: Date): string {
  return uniqueProjectPath(joinPath(figureDirectory(tree, mainDoc), preferredImageName(file, now)), tree);
}

export function latexGraphicsPath(projectPath: string, mainDoc: string): string {
  return relativeFilePath(mainDoc, projectPath);
}

export function suggestedFigureLabel(path: string): string {
  const stem = trimEdges(
    foldLatinDiacritics(path.replace(/^.*\//u, "").replace(/\.[A-Za-z0-9]+$/u, ""))
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/gu, "-"),
    "-",
  );
  return `fig:${stem === "" ? "figure" : stem}`;
}

type ImageImportResult = ImportedImage | "failed" | null;

export interface ProjectFileBytes {
  path: string;
  dataBase64: string;
}

async function writeFilesInOrder(projectId: string, files: readonly ProjectFileBytes[], from: number): Promise<void> {
  if (from >= files.length) return;
  await writeProjectBytes(projectId, files[from].path, files[from].dataBase64);
  await writeFilesInOrder(projectId, files, from + 1);
}

export async function saveProjectFiles(projectId: string, files: readonly ProjectFileBytes[]): Promise<void> {
  if (files.length === 0) return;
  await writeFilesInOrder(projectId, files, 0);
  clearThumbnailCache();
  if (useFilesStore.getState().projectId !== projectId) return;
  await useFilesStore
    .getState()
    .refreshTree()
    .catch((error) => logError("refresh files after adding figures", error));
  notifyProjectFilesChanged(projectId, files.map((file) => file.path));
}

async function importImageFile(file: File, projectId: string): Promise<ImageImportResult> {
  const state = useFilesStore.getState();
  if (state.projectId !== projectId || isEditorMutationLocked(projectId)) return null;
  const path = pastedImagePath(file, state.tree, state.mainDoc, new Date());
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    await saveProjectFiles(projectId, [{ path, dataBase64: uint8ToBase64(bytes) }]);
  } catch (error) {
    void logError("paste image", error);
    return "failed";
  }
  if (useFilesStore.getState().projectId !== projectId) return null;
  return { path, latexPath: latexGraphicsPath(path, state.mainDoc) };
}

export async function importImageFiles(
  files: readonly File[],
  place: (image: ImportedImage) => void,
): Promise<void> {
  const projectId = useFilesStore.getState().projectId;
  if (!projectId) {
    toast.errorUnique(IMAGE_IMPORT_TOAST_KEY, i18n.t(($) => $.editor.paste.noProject));
    return;
  }
  let failed = false;
  for (const file of files) {
    const result = await importImageFile(file, projectId);
    if (result === "failed") failed = true;
    else if (result) place(result);
  }
  if (failed) {
    toast.errorUnique(IMAGE_IMPORT_TOAST_KEY, i18n.t(($) => $.editor.paste.imageFailed));
  }
}
