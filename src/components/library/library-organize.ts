import type { LibraryLayout, LibraryPlace, LibraryWorkspace } from "@oleafly/backend-port";
import { BOOK_COLOR_OPTIONS } from "@/components/library/Book";
import { i18n } from "@/i18n";
import {
  createFolder,
  createWorkspace,
  folderById,
  folderHome,
  folderPath,
  itemsToMove,
  type LibraryItems,
  moveItems,
  placeOf,
  removeFolder,
  renameFolder,
  renameWorkspace,
  samePlace,
  topOf,
  workspaceToFolder,
} from "@/lib/library-layout";
import { libraryProjects } from "@/lib/library-projects";
import type { LibraryArrangement, ProjectInfo } from "@/lib/tauri";
import { toast } from "@/lib/toast";
import { useFilesStore } from "@/store/files";
import { mayOrganize, useLibraryLayoutStore } from "@/store/library-layout";
import { useLibraryOrganizeStore } from "@/store/library-organize";
import { useLibrarySelectionStore } from "@/store/library-selection";
import { projectColorOf } from "@/store/project-colors";
import { useSettingsStore } from "@/store/settings";

const NOTHING: LibraryItems = { folders: [], projects: [] };

export function workspaceName(workspace: LibraryWorkspace | undefined): string {
  return workspace?.name || i18n.t(($) => $.library.organize.firstWorkspace);
}

export function givenName({ kind, name }: Pick<LibraryArrangement, "kind" | "name">): string {
  if (name.trim()) return name.trim();
  return kind === "folder" ? i18n.t(($) => $.library.organize.newFolder) : workspaceName(undefined);
}

export function placeName(layout: LibraryLayout, place: LibraryPlace): string {
  return (
    folderById(layout, place.folder)?.name ?? workspaceName(layout.workspaces.find(({ id }) => id === place.workspace))
  );
}

export function placePath(layout: LibraryLayout, place: LibraryPlace): string {
  return [
    placeName(layout, topOf(place.workspace)),
    ...folderPath(layout, place.folder).map((folder) => folder.name),
  ].join(" › ");
}

function current() {
  return useLibraryLayoutStore.getState();
}

export function canOrganize(): boolean {
  return current().locked === null;
}

export function useCanOrganize(): boolean {
  return useLibraryLayoutStore((state) => state.locked === null);
}

export function shownProjects(): readonly ProjectInfo[] {
  return libraryProjects(useFilesStore.getState().projects, useSettingsStore.getState().notes);
}

function done(message: string, undo: (() => void) | null): void {
  if (!undo) return;
  toast.successUnique("library-organize", message, {
    label: i18n.t(($) => $.library.organize.done.undo),
    onClick: undo,
  });
}

function projectsById(): ReadonlyMap<string, ProjectInfo> {
  return new Map(useFilesStore.getState().projects.map((project) => [project.id, project]));
}

function itemName({ folders, projects }: LibraryItems): string {
  const folder = folderById(current().layout, folders[0] ?? null);
  return folder?.name ?? projectsById().get(projects[0])?.name ?? projects[0] ?? "";
}

export function movePrompt(items: LibraryItems): string {
  const count = items.folders.length + items.projects.length;
  if (count === 1) return i18n.t(($) => $.library.organize.move.itemPlaceholder, { name: itemName(items) });
  return i18n.t(($) => $.library.organize.move.itemsPlaceholder, { count });
}

function freeColor(place: LibraryPlace, items: LibraryItems): string {
  const { layout } = current();
  const projects = projectsById();
  const beside = shownProjects().filter((project) => samePlace(placeOf(layout, project.id), place));
  const inside = items.projects.flatMap((id) => projects.get(id) ?? []);
  const used = new Set([
    ...[...beside, ...inside].map(projectColorOf),
    ...layout.folders.filter((folder) => samePlace(folderHome(folder), place)).map((folder) => folder.color),
    ...items.folders.map((id) => folderById(layout, id)?.color),
  ]);
  return (BOOK_COLOR_OPTIONS.find(({ hex }) => !used.has(hex)) ?? BOOK_COLOR_OPTIONS[0]).hex;
}

export function newFolderColor(place: LibraryPlace, projectIds: readonly string[]): string {
  return freeColor(place, { folders: [], projects: projectIds });
}

function freeName(place: LibraryPlace): string {
  const { layout } = current();
  const names = new Set(
    layout.folders.filter((folder) => samePlace(folderHome(folder), place)).map((folder) => folder.name),
  );
  const first = i18n.t(($) => $.library.organize.newFolder);
  if (!names.has(first)) return first;
  for (let number = 2; ; number += 1) {
    const name = i18n.t(($) => $.library.organize.newFolderNumbered, { number });
    if (!names.has(name)) return name;
  }
}

export function moveTo(items: LibraryItems, place: LibraryPlace): void {
  const { layout, change } = current();
  const moved = itemsToMove(layout, items, place);
  const count = moved.folders.length + moved.projects.length;
  if (count === 0) return;
  const name = itemName(moved);
  const undo = change(moveItems(moved, place));
  if (!undo) return;
  useLibrarySelectionStore.getState().clear();
  const target = placeName(current().layout, place);
  done(
    count === 1
      ? i18n.t(($) => $.library.organize.done.movedItem, { name, place: target })
      : i18n.t(($) => $.library.organize.done.movedItems, { count, place: target }),
    undo,
  );
}

function addFolder(place: LibraryPlace, items: LibraryItems, name: string) {
  const id = crypto.randomUUID();
  const folder = { id, workspace: place.workspace, parent: place.folder, name, color: freeColor(place, items) };
  return { id, undo: current().change(createFolder(folder, items)) };
}

export function newFolder(place: LibraryPlace, items: LibraryItems = NOTHING): void {
  const { id, undo } = addFolder(place, items, freeName(place));
  if (!undo) return;
  useLibrarySelectionStore.getState().clear();
  useLibraryOrganizeStore.getState().rename(id);
}

export function newFolderInside(place: LibraryPlace): void {
  if (!mayOrganize()) return;
  current().open(place);
  newFolder(place);
}

export function moveToNewFolder(place: LibraryPlace, items: LibraryItems, name: string): void {
  const count = items.folders.length + items.projects.length;
  const moved = itemName(items);
  const { undo } = addFolder(place, items, name);
  if (!undo) return;
  useLibrarySelectionStore.getState().clear();
  done(
    count === 1
      ? i18n.t(($) => $.library.organize.done.movedItem, { name: moved, place: name })
      : i18n.t(($) => $.library.organize.done.movedItems, { count, place: name }),
    undo,
  );
}

export function finishFolderRename(id: string, name: string | null): void {
  useLibraryOrganizeStore.getState().rename(null);
  const next = name?.trim();
  const { layout, change } = current();
  if (next && next !== folderById(layout, id)?.name) change(renameFolder(id, next));
}

export function removeLibraryFolder(id: string): void {
  const { layout, change } = current();
  const folder = folderById(layout, id);
  if (!folder) return;
  const kept =
    layout.folders.some((child) => child.parent === id) ||
    shownProjects().some((project) => placeOf(layout, project.id).folder === id);
  const undo = change(removeFolder(id));
  done(
    kept
      ? i18n.t(($) => $.library.organize.done.removedFolderKept, { name: folder.name })
      : i18n.t(($) => $.library.organize.done.removedFolder, { name: folder.name }),
    undo,
  );
}

export function addWorkspace(name: string): void {
  const id = crypto.randomUUID();
  if (current().change(createWorkspace({ id, name }))) current().open(topOf(id));
}

export function changeWorkspaceName(id: string, name: string): void {
  current().change(renameWorkspace(id, name));
}

export function turnWorkspaceIntoFolder(id: string): void {
  const { layout, change, open } = current();
  const workspace = layout.workspaces.find((entry) => entry.id === id);
  const target = layout.workspaces.find((entry) => entry.id !== id);
  if (!workspace || !target) return;
  const name = workspaceName(workspace);
  const home = topOf(target.id);
  const folder = { id: crypto.randomUUID(), workspace: target.id, parent: null, name, color: freeColor(home, NOTHING) };
  const projectIds = shownProjects().map((project) => project.id);
  const undo = change(workspaceToFolder(id, folder, projectIds));
  if (!undo) return;
  open(home);
  const kept = folderById(current().layout, folder.id) !== undefined;
  done(
    kept
      ? i18n.t(($) => $.library.organize.done.workspaceIsFolder, { name, place: workspaceName(target) })
      : i18n.t(($) => $.library.organize.done.removedWorkspace, { name }),
    undo,
  );
}

export function startNewProject(place: LibraryPlace): void {
  current().open(place);
  useSettingsStore.getState().setNewProjectOpen(true);
}

export function startMoveOf(keys: readonly string[]): void {
  if (mayOrganize()) useLibraryOrganizeStore.getState().move(keys);
}

export function startMove(key: string): void {
  const { ids } = useLibrarySelectionStore.getState();
  startMoveOf(ids.has(key) ? [...ids] : [key]);
}

export function startFolderRename(id: string): void {
  if (mayOrganize()) useLibraryOrganizeStore.getState().rename(id);
}
