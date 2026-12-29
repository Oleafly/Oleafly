import type { LibraryFolder, LibraryLayout, LibraryPlace } from "@oleafly/backend-port";
import { analyze, compile, defineSchema } from "@oleafly/search-query";
import { MAX_FOLDER_COVERS } from "@/components/library/folder-art";
import type { CoverProject } from "@/components/library/FolderCover";
import { folderHome, type LibraryIndex, type LibraryItems, placeOf, topOf } from "@/lib/library-layout";
import { projectUpdatedAt, sortByActivity } from "@/lib/library-projects";
import type { ProjectInfo } from "@/lib/tauri";

const FOLDER_KEY = "folder:";

export type LibraryEntry = Readonly<{ key: string; depth: number }> &
  (Readonly<{ kind: "folder"; folder: LibraryFolder }> | Readonly<{ kind: "project"; project: ProjectInfo }>);

export interface FolderInfo {
  folders: number;
  projects: number;
  covers: readonly CoverProject[];
  exportable: boolean;
  updatedAt: number;
}

export function folderKey(id: string): string {
  return `${FOLDER_KEY}${id}`;
}

export function folderIdOf(key: string): string | null {
  return key.startsWith(FOLDER_KEY) ? key.slice(FOLDER_KEY.length) : null;
}

export function itemsOf(keys: Iterable<string>): LibraryItems {
  const folders: string[] = [];
  const projects: string[] = [];
  for (const key of keys) {
    const folder = folderIdOf(key);
    if (folder === null) projects.push(key);
    else folders.push(folder);
  }
  return { folders, projects };
}

export function projectEntry(project: ProjectInfo, depth = 0): LibraryEntry {
  return { kind: "project", key: project.id, project, depth };
}

function folderEntry(folder: LibraryFolder, depth = 0): LibraryEntry {
  return { kind: "folder", key: folderKey(folder.id), folder, depth };
}

function byFirstProject(index: LibraryIndex<ProjectInfo>, rank: ReadonlyMap<string, number>) {
  const rankOf = (folder: LibraryFolder) => rank.get(index.within(folder.id)[0]?.id ?? "") ?? rank.size;
  return (a: LibraryFolder, b: LibraryFolder) => rankOf(a) - rankOf(b) || a.name.localeCompare(b.name);
}

export function entriesAt(
  index: LibraryIndex<ProjectInfo>,
  sorted: readonly ProjectInfo[],
  place: LibraryPlace,
  expanded: ReadonlySet<string>,
): LibraryEntry[] {
  const rank = new Map(sorted.map((project, position) => [project.id, position]));
  const order = byFirstProject(index, rank);
  const entries: LibraryEntry[] = [];
  const list = (at: LibraryPlace, depth: number) => {
    for (const folder of [...index.folders(at)].sort(order)) {
      entries.push(folderEntry(folder, depth));
      if (expanded.has(folder.id)) list({ workspace: folder.workspace, folder: folder.id }, depth + 1);
    }
    for (const project of index.projects(at)) entries.push(projectEntry(project, depth));
  };
  list(place, 0);
  return entries;
}

const FOLDER_SEARCH = defineSchema<LibraryFolder>({
  fields: [],
  text: [{ value: "name", get: (folder) => folder.name }],
});

export function foldersNamed(folders: readonly LibraryFolder[], words: string): LibraryFolder[] {
  const context = { now: 0 };
  const compiled = compile(analyze(words, FOLDER_SEARCH, context), FOLDER_SEARCH, context);
  return compiled.filtered ? folders.filter(compiled.test) : [];
}

export function entriesFound(
  layout: LibraryLayout,
  matches: readonly ProjectInfo[],
  found: readonly LibraryFolder[],
  workspace: string,
): LibraryEntry[] {
  const hereFirst = <T,>(items: readonly T[], workspaceOf: (item: T) => string) => [
    ...items.filter((item) => workspaceOf(item) === workspace),
    ...items.filter((item) => workspaceOf(item) !== workspace),
  ];
  return [
    ...hereFirst(found, (folder) => folder.workspace).map((folder) => folderEntry(folder)),
    ...hereFirst(matches, (project) => placeOf(layout, project.id).workspace).map((project) => projectEntry(project)),
  ];
}

export function entryHome(layout: LibraryLayout, entry: LibraryEntry): LibraryPlace {
  return entry.kind === "folder" ? folderHome(entry.folder) : placeOf(layout, entry.project.id);
}

export function canExport(projects: readonly ProjectInfo[]): boolean {
  return projects.some((project) => !project.recovery_pending);
}

export function describeFolders(
  index: LibraryIndex<ProjectInfo>,
  modified: Readonly<Record<string, number>>,
  colorOf: (project: ProjectInfo) => string,
): (folder: LibraryFolder) => FolderInfo {
  const known = new Map<string, FolderInfo>();
  return (folder) => {
    const cached = known.get(folder.id);
    if (cached) return cached;
    const place = { ...topOf(folder.workspace), folder: folder.id };
    const within = index.within(folder.id);
    const info: FolderInfo = {
      folders: index.folders(place).length,
      projects: index.projects(place).length,
      covers: coversOf(within, modified, colorOf),
      exportable: canExport(within),
      updatedAt: within.reduce((latest, project) => Math.max(latest, projectUpdatedAt(project, modified)), 0),
    };
    known.set(folder.id, info);
    return info;
  };
}

export function coversOf(
  projects: readonly ProjectInfo[],
  modified: Readonly<Record<string, number>>,
  colorOf: (project: ProjectInfo) => string,
): CoverProject[] {
  return sortByActivity(projects, modified)
    .slice(0, MAX_FOLDER_COVERS)
    .map((project) => ({
      id: project.id,
      name: project.name,
      color: colorOf(project),
      locked: project.recovery_pending,
    }));
}
