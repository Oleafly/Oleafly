import type { LibraryFolder, LibraryLayout, LibraryPlace, LibraryWorkspace } from "@oleafly/backend-port";

export type LayoutChange = (layout: LibraryLayout) => LibraryLayout;

export interface LibraryItems {
  folders: readonly string[];
  projects: readonly string[];
}

const LAYOUT_VERSION = 1;
const FIRST_WORKSPACE = "main";
export const MAX_NAME_CHARS = 200;

export const EMPTY_LAYOUT: LibraryLayout = {
  version: LAYOUT_VERSION,
  revision: 0,
  workspaces: [{ id: FIRST_WORKSPACE, name: "" }],
  folders: [],
  projects: {},
};

function cappedName(name: string): string {
  return [...name.trim()].slice(0, MAX_NAME_CHARS).join("");
}

function firstWorkspace(layout: LibraryLayout): string {
  return layout.workspaces[0]?.id ?? FIRST_WORKSPACE;
}

export function topOf(workspace: string): LibraryPlace {
  return { workspace, folder: null };
}

export function samePlace(a: LibraryPlace, b: LibraryPlace): boolean {
  return a.workspace === b.workspace && a.folder === b.folder;
}

interface FolderTree {
  byId: ReadonlyMap<string, LibraryFolder>;
  children: ReadonlyMap<string, readonly string[]>;
}

const folderTrees = new WeakMap<readonly LibraryFolder[], FolderTree>();

function folderTree({ folders }: LibraryLayout): FolderTree {
  const known = folderTrees.get(folders);
  if (known) return known;
  const children = new Map<string, string[]>();
  for (const { id, parent } of folders) {
    if (parent === null) continue;
    const siblings = children.get(parent);
    if (siblings) siblings.push(id);
    else children.set(parent, [id]);
  }
  const tree = { byId: new Map(folders.map((folder) => [folder.id, folder])), children };
  folderTrees.set(folders, tree);
  return tree;
}

export function folderById(layout: LibraryLayout, id: string | null): LibraryFolder | undefined {
  return id === null ? undefined : folderTree(layout).byId.get(id);
}

export function folderHome(folder: LibraryFolder): LibraryPlace {
  return { workspace: folder.workspace, folder: folder.parent };
}

export function settledPlace(layout: LibraryLayout, wanted: LibraryPlace | undefined): LibraryPlace {
  const folder = wanted ? folderById(layout, wanted.folder) : undefined;
  if (folder) return { workspace: folder.workspace, folder: folder.id };
  const workspace = layout.workspaces.find(({ id }) => id === wanted?.workspace);
  return topOf(workspace?.id ?? firstWorkspace(layout));
}

function savedPlace(projects: LibraryLayout["projects"], projectId: string): LibraryPlace | undefined {
  return Object.hasOwn(projects, projectId) ? projects[projectId] : undefined;
}

export function placeOf(layout: LibraryLayout, projectId: string): LibraryPlace {
  return settledPlace(layout, savedPlace(layout.projects, projectId));
}

export function folderPath(layout: LibraryLayout, id: string | null): LibraryFolder[] {
  const path: LibraryFolder[] = [];
  const seen = new Set<string>();
  let folder = folderById(layout, id);
  while (folder && !seen.has(folder.id)) {
    seen.add(folder.id);
    path.unshift(folder);
    folder = folderById(layout, folder.parent);
  }
  return path;
}

export function foldersWithin(layout: LibraryLayout, ids: Iterable<string>): Set<string> {
  const { children } = folderTree(layout);
  const within = new Set(ids);
  for (const id of within) for (const child of children.get(id) ?? []) within.add(child);
  return within;
}

export function canMove(layout: LibraryLayout, items: LibraryItems, target: LibraryPlace): boolean {
  return target.folder === null || !foldersWithin(layout, items.folders).has(target.folder);
}

function outermost(layout: LibraryLayout, items: LibraryItems): LibraryItems {
  if (items.folders.length === 0) return items;
  const within = foldersWithin(layout, items.folders);
  const chosen = new Set(items.folders);
  return {
    folders: items.folders.filter(
      (id) => !folderPath(layout, id).some((folder) => folder.id !== id && chosen.has(folder.id)),
    ),
    projects: items.projects.filter((id) => {
      const { folder } = placeOf(layout, id);
      return folder === null || !within.has(folder);
    }),
  };
}

export function itemsToMove(layout: LibraryLayout, items: LibraryItems, target: LibraryPlace): LibraryItems {
  if (!canMove(layout, items, target)) return { folders: [], projects: [] };
  const { folders, projects } = outermost(layout, items);
  return {
    folders: folders.filter((id) => {
      const folder = folderById(layout, id);
      return folder !== undefined && !samePlace(folderHome(folder), target);
    }),
    projects: projects.filter((id) => !samePlace(placeOf(layout, id), target)),
  };
}

export function movesTo(layout: LibraryLayout, items: LibraryItems): (target: LibraryPlace) => boolean {
  const within = foldersWithin(layout, items.folders);
  const { folders, projects } = outermost(layout, items);
  const homes = projects.map((id) => placeOf(layout, id));
  for (const id of folders) {
    const folder = folderById(layout, id);
    if (folder) homes.push(folderHome(folder));
  }
  return (target) =>
    (target.folder === null || !within.has(target.folder)) && homes.some((home) => !samePlace(home, target));
}

function withWorkspace(
  projects: LibraryLayout["projects"],
  folders: ReadonlySet<string>,
  workspace: string,
): LibraryLayout["projects"] {
  return Object.fromEntries(
    Object.entries(projects).map(([id, place]) => [
      id,
      place.folder !== null && folders.has(place.folder) ? { ...place, workspace } : place,
    ]),
  );
}

export function moveItems(items: LibraryItems, wanted: LibraryPlace): LayoutChange {
  return (layout) => {
    const target = settledPlace(layout, wanted);
    if (target.folder !== wanted.folder) return layout;
    if (target.folder === null && target.workspace !== wanted.workspace) return layout;
    const { folders, projects } = itemsToMove(layout, items, target);
    if (folders.length === 0 && projects.length === 0) return layout;
    const moved = new Set(folders);
    const within = foldersWithin(layout, folders);
    return {
      ...layout,
      folders: layout.folders.map((folder) => {
        if (!within.has(folder.id)) return folder;
        return {
          ...folder,
          workspace: target.workspace,
          parent: moved.has(folder.id) ? target.folder : folder.parent,
        };
      }),
      projects: {
        ...withWorkspace(layout.projects, within, target.workspace),
        ...Object.fromEntries(projects.map((id) => [id, target])),
      },
    };
  };
}

export function placeProject(projectId: string, place: LibraryPlace): LayoutChange {
  return (layout) => {
    const target = settledPlace(layout, place);
    if (samePlace(placeOf(layout, projectId), target)) return layout;
    return { ...layout, projects: { ...layout.projects, [projectId]: target } };
  };
}

export function createFolder(folder: LibraryFolder, items?: LibraryItems): LayoutChange {
  return (layout) => {
    if (folderById(layout, folder.id)) return layout;
    const home = settledPlace(layout, folderHome(folder));
    const added = { ...folder, name: cappedName(folder.name), workspace: home.workspace, parent: home.folder };
    const next = { ...layout, folders: [...layout.folders, added] };
    return items ? moveItems(items, { workspace: home.workspace, folder: folder.id })(next) : next;
  };
}

function editFolder(id: string, edit: (folder: LibraryFolder) => LibraryFolder): LayoutChange {
  return (layout) => {
    if (!folderById(layout, id)) return layout;
    return { ...layout, folders: layout.folders.map((folder) => (folder.id === id ? edit(folder) : folder)) };
  };
}

export function renameFolder(id: string, name: string): LayoutChange {
  return editFolder(id, (folder) => ({ ...folder, name: cappedName(name) }));
}

export function setFolderColor(id: string, color: string): LayoutChange {
  return editFolder(id, (folder) => ({ ...folder, color }));
}

export function removeFolder(id: string): LayoutChange {
  return (layout) => {
    const removed = folderById(layout, id);
    if (!removed) return layout;
    const home = folderHome(removed);
    return {
      ...layout,
      folders: layout.folders
        .filter((folder) => folder.id !== id)
        .map((folder) => (folder.parent === id ? { ...folder, parent: home.folder } : folder)),
      projects: Object.fromEntries(
        Object.entries(layout.projects).map(([project, place]) => [project, place.folder === id ? home : place]),
      ),
    };
  };
}

export function createWorkspace(workspace: LibraryWorkspace): LayoutChange {
  return (layout) => {
    if (layout.workspaces.some(({ id }) => id === workspace.id)) return layout;
    return { ...layout, workspaces: [...layout.workspaces, { ...workspace, name: cappedName(workspace.name) }] };
  };
}

export function renameWorkspace(id: string, name: string): LayoutChange {
  return (layout) => ({
    ...layout,
    workspaces: layout.workspaces.map((workspace) =>
      workspace.id === id ? { ...workspace, name: cappedName(name) } : workspace,
    ),
  });
}

export interface ImportedItems {
  workspace: LibraryWorkspace | null;
  folders: readonly LibraryFolder[];
  projects: Readonly<Record<string, LibraryPlace>>;
}

export function placeImported({ workspace, folders, projects }: ImportedItems): LayoutChange {
  return (layout) => {
    const named = workspace ? renameWorkspace(workspace.id, workspace.name)(createWorkspace(workspace)(layout)) : layout;
    const next = folders.reduce((grouped, folder) => createFolder(folder)(grouped), named);
    const places = Object.entries(projects).map(([id, place]) => [id, settledPlace(next, place)] as const);
    if (next === layout && places.every(([id, place]) => samePlace(placeOf(layout, id), place))) return layout;
    return { ...next, projects: { ...next.projects, ...Object.fromEntries(places) } };
  };
}

export function workspaceToFolder(
  id: string,
  folder: LibraryFolder,
  projectIds: readonly string[],
): LayoutChange {
  return (layout) => {
    const known = new Set(layout.workspaces.map((workspace) => workspace.id));
    if (id === folder.workspace || !known.has(id) || !known.has(folder.workspace)) return layout;
    const top = topOf(id);
    const candidates = new Set([...projectIds, ...Object.keys(layout.projects)]);
    const items = {
      folders: layout.folders.filter((child) => samePlace(folderHome(child), top)).map((child) => child.id),
      projects: [...candidates].filter((project) => samePlace(placeOf(layout, project), top)),
    };
    const shown = new Set(projectIds);
    const empty = items.folders.length === 0 && !items.projects.some((project) => shown.has(project));
    const moved = empty ? layout : createFolder(folder, items)(layout);
    return { ...moved, workspaces: moved.workspaces.filter((workspace) => workspace.id !== id) };
  };
}

function sameFields<T extends object>(a: T | undefined, b: T | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (Object.keys({ ...a, ...b }) as (keyof T)[]).every((key) => a[key] === b[key]);
}

function restoredList<T extends { id: string }>(
  before: readonly T[],
  after: readonly T[],
  current: readonly T[],
): T[] {
  const old = new Map(before.map((item) => [item.id, item]));
  const changed = new Map(after.map((item) => [item.id, item]));
  const restored = current.map((item) => {
    const from = old.get(item.id);
    return from && sameFields(item, changed.get(item.id)) ? from : item;
  });
  const present = new Set(current.map(({ id }) => id));
  before.forEach((item, index) => {
    if (!changed.has(item.id) && !present.has(item.id)) restored.splice(Math.min(index, restored.length), 0, item);
  });
  return restored;
}

function restoredProjects(
  before: LibraryLayout["projects"],
  after: LibraryLayout["projects"],
  current: LibraryLayout["projects"],
): LibraryLayout["projects"] {
  const projects = { ...current };
  for (const id of Object.keys({ ...before, ...after })) {
    const was = savedPlace(before, id);
    const became = savedPlace(after, id);
    if (sameFields(was, became) || !sameFields(savedPlace(projects, id), became)) continue;
    if (was) projects[id] = was;
    else delete projects[id];
  }
  return projects;
}

function workspaceIsEmpty(layout: LibraryLayout, id: string): boolean {
  return (
    layout.folders.every((folder) => folder.workspace !== id) &&
    Object.values(layout.projects).every((place) => place.workspace !== id)
  );
}

function mended(layout: LibraryLayout): LibraryLayout {
  const workspaces = new Set(layout.workspaces.map(({ id }) => id));
  const fixed = new Map<string, LibraryFolder>();
  for (const start of layout.folders) {
    const path: LibraryFolder[] = [];
    const seen = new Set<string>();
    let next: LibraryFolder | undefined = start;
    while (next && !fixed.has(next.id) && !seen.has(next.id)) {
      seen.add(next.id);
      path.push(next);
      next = folderById(layout, next.parent);
    }
    for (const folder of path.reverse()) {
      const parent = folder.parent === null ? undefined : fixed.get(folder.parent);
      const own = workspaces.has(folder.workspace) ? folder.workspace : firstWorkspace(layout);
      fixed.set(folder.id, { ...folder, workspace: parent?.workspace ?? own, parent: parent?.id ?? null });
    }
  }
  const settled = { ...layout, folders: layout.folders.map((folder) => fixed.get(folder.id) ?? folder) };
  return {
    ...settled,
    projects: Object.fromEntries(
      Object.entries(layout.projects).map(([id, place]) => [id, settledPlace(settled, place)]),
    ),
  };
}

export function revertOf(before: LibraryLayout, after: LibraryLayout): LayoutChange {
  return (layout) => {
    const restored = mended({
      ...layout,
      workspaces: restoredList(before.workspaces, after.workspaces, layout.workspaces),
      folders: restoredList(before.folders, after.folders, layout.folders),
      projects: restoredProjects(before.projects, after.projects, layout.projects),
    });
    const had = new Set(before.folders.map(({ id }) => id));
    const cleared = after.folders
      .filter(({ id }) => !had.has(id))
      .reduce((next, { id }) => removeFolder(id)(next), restored);
    const spaces = new Set(before.workspaces.map(({ id }) => id));
    const added = after.workspaces.filter(({ id }) => !spaces.has(id) && workspaceIsEmpty(cleared, id));
    if (added.length === 0) return cleared;
    return {
      ...cleared,
      workspaces: cleared.workspaces.filter(({ id }) => !added.some((workspace) => workspace.id === id)),
    };
  };
}

export interface LibraryIndex<T> {
  folders: (place: LibraryPlace) => readonly LibraryFolder[];
  projects: (place: LibraryPlace) => readonly T[];
  within: (folderId: string) => readonly T[];
  inWorkspace: (workspaceId: string) => readonly T[];
}

function placeKey({ workspace, folder }: LibraryPlace): string {
  return folder === null ? `workspace:${workspace}` : `folder:${folder}`;
}

function grouped<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

export function indexLibrary<T extends { id: string }>(
  layout: LibraryLayout,
  projects: readonly T[],
): LibraryIndex<T> {
  const places = new Map(projects.map((project) => [project.id, placeOf(layout, project.id)]));
  const placeFor = (project: T) => places.get(project.id) ?? placeOf(layout, project.id);
  const folders = grouped(layout.folders, (folder) => placeKey(folderHome(folder)));
  const direct = grouped(projects, (project) => placeKey(placeFor(project)));
  const spaces = grouped(projects, (project) => placeFor(project).workspace);
  const order = new Map(projects.map((project, index) => [project, index]));
  const cache = new Map<string, readonly T[]>();
  const within = (folderId: string): readonly T[] => {
    const known = cache.get(folderId);
    if (known) return known;
    const found = [...foldersWithin(layout, [folderId])]
      .flatMap((id) => direct.get(`folder:${id}`) ?? [])
      .sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
    cache.set(folderId, found);
    return found;
  };
  return {
    folders: (place) => folders.get(placeKey(place)) ?? [],
    projects: (place) => direct.get(placeKey(place)) ?? [],
    within,
    inWorkspace: (workspaceId) => spaces.get(workspaceId) ?? [],
  };
}
