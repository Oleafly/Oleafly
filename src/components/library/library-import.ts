import type { LibraryFolder, LibraryPlace, LibraryWorkspace } from "@oleafly/backend-port";
import { safeBookColor } from "@/components/library/Book";
import { givenName, shownProjects, workspaceName } from "@/components/library/library-organize";
import type { ProjectArchive } from "@/features/project-import";
import { placeImported, topOf } from "@/lib/library-layout";
import type { LibraryArrangement } from "@/lib/tauri";
import { useLibraryLayoutStore } from "@/store/library-layout";

export interface ImportTarget {
  home: LibraryPlace;
  workspace: LibraryWorkspace | null;
  folders: readonly LibraryFolder[];
}

function newWorkspace(arrangement: LibraryArrangement): LibraryWorkspace {
  const { workspaces, folders } = useLibraryLayoutStore.getState().layout;
  const [only] = workspaces;
  const untouched = workspaces.length === 1 && !only.name && folders.length === 0;
  if (untouched && shownProjects().length === 0) return { id: only.id, name: arrangement.name.trim() };
  const wanted = givenName(arrangement);
  const taken = new Set(workspaces.map(workspaceName));
  let name = wanted;
  for (let number = 2; taken.has(name); number += 1) name = `${wanted} ${number}`;
  return { id: crypto.randomUUID(), name };
}

export function importTarget({ arrangement }: ProjectArchive): ImportTarget {
  const { place } = useLibraryLayoutStore.getState();
  if (!arrangement) return { home: place, workspace: null, folders: [] };
  const workspace = arrangement.kind === "workspace" ? newWorkspace(arrangement) : null;
  const root: LibraryFolder | null = workspace
    ? null
    : {
        id: crypto.randomUUID(),
        workspace: place.workspace,
        parent: place.folder,
        name: givenName(arrangement),
        color: safeBookColor(arrangement.color),
      };
  const home = workspace ? topOf(workspace.id) : { workspace: place.workspace, folder: root?.id ?? place.folder };
  const folders: LibraryFolder[] = [];
  for (const { name, parent, color } of arrangement.folders) {
    folders.push({
      id: crypto.randomUUID(),
      workspace: home.workspace,
      parent: parent === null ? home.folder : (folders[parent]?.id ?? home.folder),
      name: givenName({ kind: "folder", name }),
      color: safeBookColor(color),
    });
  }
  return { home, workspace, folders: root ? [root, ...folders] : folders };
}

function placeIn({ home, folders }: ImportTarget, archive: ProjectArchive, folder: number | null): LibraryPlace {
  if (folder === null) return home;
  const offset = archive.arrangement?.kind === "folder" ? 1 : 0;
  return { workspace: home.workspace, folder: folders[folder + offset]?.id ?? home.folder };
}

export function finishImport(
  archive: ProjectArchive,
  target: ImportTarget,
  imported: Readonly<Record<string, string>>,
): void {
  const made = archive.projects.filter(({ path }) => Object.hasOwn(imported, path));
  if (made.length === 0) return;
  const projects = Object.fromEntries(
    made.map(({ path, folder }) => [imported[path], placeIn(target, archive, folder)]),
  );
  const everything = made.length === archive.projects.length;
  const byId = new Map(target.folders.map((folder) => [folder.id, folder]));
  const needed = new Set<string>();
  for (const place of Object.values(projects)) {
    let folder = place.folder === null ? undefined : byId.get(place.folder);
    while (folder && !needed.has(folder.id)) {
      needed.add(folder.id);
      folder = folder.parent === null ? undefined : byId.get(folder.parent);
    }
  }
  const { change, open } = useLibraryLayoutStore.getState();
  const placed = change(
    placeImported({
      workspace: target.workspace,
      folders: everything ? target.folders : target.folders.filter(({ id }) => needed.has(id)),
      projects,
    }),
  );
  if (placed && archive.arrangement) open(target.home);
}

export function archiveFolderPath({ arrangement }: ProjectArchive, folder: number | null): string | undefined {
  const names: string[] = [];
  for (let at = folder; at !== null; ) {
    const entry: { name: string; parent: number | null } | undefined = arrangement?.folders[at];
    if (!entry) break;
    names.unshift(givenName({ kind: "folder", name: entry.name }));
    at = entry.parent;
  }
  return names.length > 0 ? names.join(" › ") : undefined;
}
