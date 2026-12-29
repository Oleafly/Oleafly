import type { LibraryFolder } from "@oleafly/backend-port";
import { useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { CollectionView } from "@/components/library/CollectionMotion";
import {
  canExport,
  coversOf,
  describeFolders,
  entriesAt,
  entriesFound,
  entryHome,
  folderKey,
  foldersNamed,
  type FolderInfo,
  type LibraryEntry,
} from "@/components/library/library-items";
import { placePath } from "@/components/library/library-organize";
import type { WorkspaceInfo } from "@/components/library/WorkspaceSwitcher";
import { folderById, folderHome, indexLibrary } from "@/lib/library-layout";
import type { ProjectInfo } from "@/lib/tauri";
import { toast } from "@/lib/toast";
import { useLibraryLayoutStore } from "@/store/library-layout";
import { useLibraryOrganizeStore } from "@/store/library-organize";
import { useLibrarySelectionStore } from "@/store/library-selection";

const NONE: ReadonlySet<string> = new Set();

export interface LibraryView extends CollectionView {
  folder: LibraryFolder | undefined;
  workspaces: readonly WorkspaceInfo[];
  organized: boolean;
  infoOf: (folder: LibraryFolder) => FolderInfo;
  foundIn: (entry: LibraryEntry) => string | null;
}

export function useLibraryView({
  projects,
  visible,
  words,
  list,
  modified,
  colorOf,
}: Readonly<{
  projects: readonly ProjectInfo[];
  visible: readonly ProjectInfo[];
  words: string | null;
  list: boolean;
  modified: Readonly<Record<string, number>>;
  colorOf: (project: ProjectInfo) => string;
}>): LibraryView {
  const { t } = useTranslation(["library"]);
  const layout = useLibraryLayoutStore((state) => state.layout);
  const place = useLibraryLayoutStore((state) => state.place);
  const expanded = useLibraryOrganizeStore((state) => (list ? state.expanded : NONE));
  const searching = words !== null;
  const shown = searching ? projects : visible;
  const index = useMemo(() => indexLibrary(layout, shown), [layout, shown]);
  const infoOf = useMemo(() => describeFolders(index, modified, colorOf), [index, modified, colorOf]);
  const entries = useMemo(
    () =>
      words === null
        ? entriesAt(index, visible, place, expanded)
        : entriesFound(layout, visible, foldersNamed(layout.folders, words), place.workspace),
    [words, index, visible, place, expanded, layout],
  );
  const workspaces = useMemo(
    () =>
      layout.workspaces.map((workspace) => {
        const inside = index.inWorkspace(workspace.id);
        return {
          id: workspace.id,
          name: workspace.name || t(($) => $.library.organize.firstWorkspace),
          projects: inside.length,
          covers: coversOf(inside, modified, colorOf),
          exportable: canExport(inside),
        };
      }),
    [layout.workspaces, index, modified, colorOf, t],
  );
  const organized = layout.folders.length > 0 || layout.workspaces.length > 1;
  const foundIn = useCallback(
    (entry: LibraryEntry) =>
      searching && organized
        ? t(($) => $.library.organize.foundIn, { place: placePath(layout, entryHome(layout, entry)) })
        : null,
    [searching, organized, layout, t],
  );
  return {
    entries,
    place,
    searching,
    organized,
    workspaces,
    infoOf,
    foundIn,
    workspaceIndex: layout.workspaces.findIndex(({ id }) => id === place.workspace),
    folder: folderById(layout, place.folder),
  };
}

export function useShownSelection(entries: readonly LibraryEntry[]): void {
  useEffect(() => {
    useLibrarySelectionStore.getState().retain(new Set(entries.map((entry) => entry.key)));
  }, [entries]);
}

export function useShowRenamedFolder(entries: readonly LibraryEntry[], leaveSearch: () => void): void {
  const renaming = useLibraryOrganizeStore((state) => state.renaming);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new folder or a new list can hide the name field
  useEffect(() => {
    const { layout, place, open } = useLibraryLayoutStore.getState();
    const folder = folderById(layout, renaming);
    if (!folder || place.folder === folder.id || entries.some((entry) => entry.key === folderKey(folder.id))) return;
    leaveSearch();
    open(folderHome(folder));
  }, [renaming, entries]);
}

export function useCloseOnLeave(onLibrary: boolean): void {
  useEffect(() => {
    if (!onLibrary) return;
    return () =>
      useLibraryOrganizeStore.setState({ renaming: null, moving: null, switching: false, naming: null, importing: false });
  }, [onLibrary]);
}

export function useLayoutNotice(): void {
  const { t } = useTranslation(["library"]);
  const notice = useLibraryLayoutStore((state) => state.notice);
  useEffect(() => {
    if (!notice) return;
    useLibraryLayoutStore.setState({ notice: null });
    toast.infoUnique(
      "library-layout-notice",
      notice === "restored" || notice === "lost"
        ? t(($) => $.library.organize.recovery[notice])
        : t(($) => $.library.organize.locked[notice]),
    );
  }, [notice, t]);
}
