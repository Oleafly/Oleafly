import type { LibraryFolder, LibraryPlace } from "@oleafly/backend-port";
import { type AppContext, type CommandChoice, registerCommand } from "@oleafly/registry";
import {
  ArrowUp,
  Folder,
  FolderDown,
  FolderInput,
  FolderMinus,
  FolderOpen,
  FolderPlus,
  FolderSymlink,
  LayoutGrid,
  Library,
  List,
  Palette,
  Pencil,
  Plus,
  Shapes,
  Undo2,
} from "lucide-react";
import { BOOK_COLOR_OPTIONS, bookColorLabels } from "@/components/library/Book";
import { canExport, folderKey, itemsOf } from "@/components/library/library-items";
import {
  canOrganize,
  newFolder,
  newFolderInside,
  placePath,
  removeLibraryFolder,
  shownProjects,
  startFolderRename,
  startMove,
  startMoveOf,
  startNewProject,
  turnWorkspaceIntoFolder,
  workspaceName,
} from "@/components/library/library-organize";
import type { PaletteAction, PaletteEntry } from "@/components/layout/palette-entry";
import { ColorDot } from "@/components/ui/color-swatch";
import { i18n } from "@/i18n";
import { folderById, folderHome, folderPath, indexLibrary, placeOf, setFolderColor } from "@/lib/library-layout";
import { useHomeViewStore } from "@/store/home-view";
import { exportFolder, exportWorkspace } from "@/store/library-export";
import { useLibraryLayoutStore } from "@/store/library-layout";
import { useLibraryOrganizeStore } from "@/store/library-organize";
import { useLibrarySelectionStore } from "@/store/library-selection";
import { useSettingsStore } from "@/store/settings";

const KEYWORDS = "workspace folder library home organize organise group move collection";

const layoutNow = () => useLibraryLayoutStore.getState();
const organize = () => useLibraryOrganizeStore.getState();
const selected = () => useLibrarySelectionStore.getState().ids;
const showingLibrary = () => useHomeViewStore.getState().page === "library";

export const onHome = (ctx: AppContext): boolean => ctx.projectId === null;

function hasLibrary(): boolean {
  const { workspaces, folders } = layoutNow().layout;
  return shownProjects().length > 0 || folders.length > 0 || workspaces.length > 1;
}

function openFolderHere(): LibraryFolder | undefined {
  const { layout, place } = layoutNow();
  return showingLibrary() ? folderById(layout, place.folder) : undefined;
}

function movableProjects() {
  return shownProjects().filter((project) => !project.recovery_pending);
}

function folderExportable(folder: LibraryFolder): boolean {
  return canExport(indexLibrary(layoutNow().layout, shownProjects()).within(folder.id));
}

function workspaceExportable(): boolean {
  const { layout, place } = layoutNow();
  return canExport(indexLibrary(layout, shownProjects()).inWorkspace(place.workspace));
}

function inLibrary(action: () => void): () => void {
  return () => {
    useHomeViewStore.getState().goTo("library");
    action();
  };
}

function onFolder(action: (folder: LibraryFolder) => void): () => void {
  return () => {
    const folder = openFolderHere();
    if (folder) action(folder);
  };
}

function folderIcon(folder: LibraryFolder) {
  return <Folder className="size-4" style={{ color: folder.color }} fill="currentColor" />;
}

function insidePath(place: LibraryPlace): string {
  const { layout } = layoutNow();
  const path = placePath(layout, place);
  return layout.workspaces.length > 1 ? path : path.split(" › ").slice(1).join(" › ");
}

function workspaceChoices(): readonly CommandChoice[] {
  const { layout, place, openWorkspace } = layoutNow();
  return layout.workspaces.map((workspace, index) => ({
    id: workspace.id,
    label: workspaceName(workspace),
    keywords: String(index + 1),
    icon: <Library />,
    current: workspace.id === place.workspace,
    run: inLibrary(() => openWorkspace(workspace.id)),
  }));
}

function folderChoices(): readonly CommandChoice[] {
  const { layout, place, open } = layoutNow();
  return layout.folders
    .map((folder) => {
      const at = { workspace: folder.workspace, folder: folder.id };
      return {
        id: folder.id,
        label: insidePath(at),
        icon: folderIcon(folder),
        current: folder.id === place.folder,
        run: inLibrary(() => open(at)),
      };
    })
    .sort((left, right) => left.label.localeCompare(right.label));
}

function projectChoices(): readonly CommandChoice[] {
  return movableProjects()
    .sort((left, right) => right.updated_at - left.updated_at)
    .map(({ id, name }) => ({ id, label: name, icon: <FolderOpen />, run: inLibrary(() => startMove(id)) }));
}

function colorChoices(): readonly CommandChoice[] {
  const current = openFolderHere();
  const labels = bookColorLabels();
  return BOOK_COLOR_OPTIONS.map(({ name, hex }) => ({
    id: hex,
    label: labels[name] ?? name,
    icon: <ColorDot color={hex} size="md" />,
    current: hex === current?.color,
    run: onFolder((folder) => void layoutNow().change(setFolderColor(folder.id, hex))),
  }));
}

function folderActions(folder: LibraryFolder): readonly PaletteAction[] {
  const inside = { workspace: folder.workspace, folder: folder.id };
  const action = (id: string, label: string, run: () => void): PaletteAction => ({
    id,
    label,
    closes: true,
    run: inLibrary(run),
  });
  const changes = [
    action("project", i18n.t(($) => $.library.organize.menu.newProjectInside), () => startNewProject(inside)),
    action("folder", i18n.t(($) => $.library.organize.menu.newFolderInside), () => newFolderInside(inside)),
    action("rename", i18n.t(($) => $.library.organize.menu.rename), () => startFolderRename(folder.id)),
    action("move", i18n.t(($) => $.library.organize.menu.moveTo), () => startMove(folderKey(folder.id))),
  ];
  const exportZip = action("export", i18n.t(($) => $.library.organize.menu.exportFolder), () =>
    exportFolder(folder, shownProjects()),
  );
  const remove = action("remove", i18n.t(($) => $.library.organize.menu.remove), () => removeLibraryFolder(folder.id));
  const canChange = canOrganize();
  return [
    ...(canChange ? changes : []),
    ...(folderExportable(folder) ? [exportZip] : []),
    ...(canChange ? [remove] : []),
  ];
}

export function folderEntries(): readonly PaletteEntry[] {
  const group = i18n.t(($) => $.library.organize.command.folders);
  const { layout } = layoutNow();
  return layout.folders.map((folder) => {
    const path = insidePath(folderHome(folder));
    return {
      kind: "document",
      command: {
        id: `folder:${folder.id}`,
        run: inLibrary(() => layoutNow().open({ workspace: folder.workspace, folder: folder.id })),
      },
      label: folder.name,
      search: folderPath(layout, folder.id)
        .map(({ name }) => name)
        .join(" "),
      group,
      icon: folderIcon(folder),
      hint: path || undefined,
      primary: "open",
      actions: () => folderActions(folder),
    };
  });
}

export function projectDetails(projectId: string): Pick<PaletteEntry, "hint" | "actions"> {
  const place = placeOf(layoutNow().layout, projectId);
  return {
    hint: place.folder === null ? undefined : insidePath(place),
    actions: () =>
      canOrganize() && movableProjects().some(({ id }) => id === projectId)
        ? [
            {
              id: "move",
              label: i18n.t(($) => $.library.organize.menu.moveTo),
              closes: true,
              run: inLibrary(() => startMove(projectId)),
            },
          ]
        : [],
  };
}

export function registerLibraryCommands() {
  type LibraryCommand = Pick<Parameters<typeof registerCommand>[0], "id" | "label" | "icon" | "keys" | "choices"> & {
    when?: () => boolean;
    run: () => void;
  };
  let count = 0;
  const command = ({ when, run, ...rest }: LibraryCommand) =>
    registerCommand({
      ...rest,
      surfaces: ["palette"],
      group: () => i18n.t(($) => $.library.organize.command.group),
      keywords: () => `${i18n.t(($) => $.library.organize.command.keywords)} ${KEYWORDS}`,
      order: 112 + ++count / 100,
      when: (ctx) => onHome(ctx) && (when?.() ?? true),
      run,
    });
  const change = ({ when, ...rest }: LibraryCommand) =>
    command({ ...rest, when: () => canOrganize() && (when?.() ?? true) });
  const severalWorkspaces = () => layoutNow().layout.workspaces.length > 1;
  const inFolder = () => openFolderHere() !== undefined;
  const hasSelection = () => showingLibrary() && selected().size > 0;

  change({
    id: "library.new-folder",
    label: () =>
      hasSelection()
        ? i18n.t(($) => $.library.organize.menu.newFolderWith, { count: selected().size })
        : i18n.t(($) => $.library.organize.newFolder),
    icon: () => <FolderPlus className="size-4" />,
    run: inLibrary(() => newFolder(layoutNow().place, itemsOf(selected()))),
  });
  change({
    id: "library.new-workspace",
    label: () => i18n.t(($) => $.library.organize.workspace.create),
    icon: () => <Plus className="size-4" />,
    when: hasLibrary,
    run: inLibrary(() => organize().nameWorkspace("new")),
  });
  command({
    id: "library.go-to-workspace",
    label: () => i18n.t(($) => $.library.organize.command.goToWorkspace),
    icon: () => <Library className="size-4" />,
    when: severalWorkspaces,
    choices: workspaceChoices,
    run: inLibrary(() => organize().setSwitching(true)),
  });
  command({
    id: "library.go-to-folder",
    label: () => i18n.t(($) => $.library.organize.command.goToFolder),
    icon: () => <FolderOpen className="size-4" />,
    when: () => layoutNow().layout.folders.length > 0,
    choices: folderChoices,
    run: () => {},
  });
  command({
    id: "library.go-up",
    label: () => i18n.t(($) => $.library.organize.command.goUp),
    icon: () => <ArrowUp className="size-4" />,
    keys: "Escape",
    when: inFolder,
    run: onFolder((folder) => layoutNow().open(folderHome(folder))),
  });
  change({
    id: "library.move-selected",
    label: () => i18n.t(($) => $.library.organize.move.selected),
    icon: () => <FolderSymlink className="size-4" />,
    keys: "m",
    when: hasSelection,
    run: () => startMoveOf([...selected()]),
  });
  change({
    id: "library.move-project",
    label: () => i18n.t(($) => $.library.organize.command.moveProject),
    icon: () => <FolderSymlink className="size-4" />,
    when: () => movableProjects().length > 0,
    choices: projectChoices,
    run: () => {},
  });
  change({
    id: "library.rename-folder",
    label: () => i18n.t(($) => $.library.organize.command.renameFolder),
    icon: () => <Pencil className="size-4" />,
    when: inFolder,
    run: onFolder((folder) => startFolderRename(folder.id)),
  });
  change({
    id: "library.color-folder",
    label: () => i18n.t(($) => $.library.organize.menu.color),
    icon: () => <Palette className="size-4" />,
    when: inFolder,
    choices: colorChoices,
    run: () => {},
  });
  change({
    id: "library.move-folder",
    label: () => i18n.t(($) => $.library.organize.command.moveFolder),
    icon: () => <FolderSymlink className="size-4" />,
    when: inFolder,
    run: onFolder((folder) => startMove(folderKey(folder.id))),
  });
  command({
    id: "library.export-folder",
    label: () => i18n.t(($) => $.library.organize.menu.exportFolder),
    icon: () => <FolderDown className="size-4" />,
    when: () => {
      const folder = openFolderHere();
      return folder !== undefined && folderExportable(folder);
    },
    run: onFolder((folder) => exportFolder(folder, shownProjects())),
  });
  change({
    id: "library.remove-folder",
    label: () => i18n.t(($) => $.library.organize.menu.remove),
    icon: () => <FolderMinus className="size-4" />,
    when: inFolder,
    run: onFolder((folder) => removeLibraryFolder(folder.id)),
  });
  change({
    id: "library.rename-workspace",
    label: () => i18n.t(($) => $.library.organize.workspace.rename),
    icon: () => <Pencil className="size-4" />,
    when: hasLibrary,
    run: inLibrary(() => organize().nameWorkspace("rename")),
  });
  command({
    id: "library.export-workspace",
    label: () => i18n.t(($) => $.library.organize.workspace.export),
    icon: () => <FolderDown className="size-4" />,
    when: workspaceExportable,
    run: () => {
      const { layout, place } = layoutNow();
      const workspace = layout.workspaces.find(({ id }) => id === place.workspace);
      if (workspace) exportWorkspace({ id: workspace.id, name: workspaceName(workspace) }, shownProjects());
    },
  });
  change({
    id: "library.workspace-to-folder",
    label: () => i18n.t(($) => $.library.organize.command.workspaceToFolder),
    icon: () => <FolderInput className="size-4" />,
    when: severalWorkspaces,
    run: inLibrary(() => turnWorkspaceIntoFolder(layoutNow().place.workspace)),
  });
  command({
    id: "library.import",
    label: () => i18n.t(($) => $.library.organize.command.import),
    icon: () => <FolderInput className="size-4" />,
    run: inLibrary(() => organize().setImporting(true)),
  });
  change({
    id: "library.undo",
    label: () => i18n.t(($) => $.library.organize.command.undo),
    icon: () => <Undo2 className="size-4" />,
    keys: "Mod-z",
    when: () => layoutNow().undoable > 0,
    run: inLibrary(() => void layoutNow().undo()),
  });
  command({
    id: "library.layout",
    label: () =>
      useSettingsStore.getState().homeProjectLayout === "grid"
        ? i18n.t(($) => $.library.organize.command.asList)
        : i18n.t(($) => $.library.organize.command.asGrid),
    icon: () =>
      useSettingsStore.getState().homeProjectLayout === "grid" ? <List className="size-4" /> : <LayoutGrid className="size-4" />,
    when: hasLibrary,
    run: inLibrary(() => {
      const { homeProjectLayout, setHomeProjectLayout } = useSettingsStore.getState();
      setHomeProjectLayout(homeProjectLayout === "grid" ? "list" : "grid");
    }),
  });
  command({
    id: "library.folder-look",
    label: () => i18n.t(($) => $.library.organize.command.look),
    icon: () => <Shapes className="size-4" />,
    run: () => useSettingsStore.getState().openSettingsAt("appearance", "folders"),
  });
}
