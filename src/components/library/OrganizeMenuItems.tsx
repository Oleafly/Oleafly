import type { LibraryFolder } from "@oleafly/backend-port";
import { FolderDown, FolderMinus, FolderOpen, FolderOutput, FolderPlus, FolderSymlink, Pencil, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { BookColorMenu } from "@/components/library/collection-parts";
import { folderKey, itemsOf } from "@/components/library/library-items";
import {
  moveTo,
  newFolder,
  newFolderInside,
  removeLibraryFolder,
  startFolderRename,
  startMove,
  startNewProject,
  useCanOrganize,
} from "@/components/library/library-organize";
import type { MenuKit } from "@/components/ui/menu-kit";
import { folderById, folderHome, placeOf, setFolderColor } from "@/lib/library-layout";
import { useLibraryLayoutStore } from "@/store/library-layout";
import { useLibrarySelectionStore } from "@/store/library-selection";

function MoveToItem({ kit: { Item }, itemKey }: Readonly<{ kit: MenuKit; itemKey: string }>) {
  const { t } = useTranslation(["library"]);
  const canChange = useCanOrganize();
  return (
    <Item keys="m" disabled={!canChange} onClick={() => startMove(itemKey)}>
      <FolderSymlink className="mr-2 size-4" /> {t(($) => $.library.organize.menu.moveTo)}
    </Item>
  );
}

export function useManySelected(itemKey: string): boolean {
  return useLibrarySelectionStore((state) => state.ids.size > 1 && state.ids.has(itemKey));
}

export function SelectionMenuItems({ kit, itemKey }: Readonly<{ kit: MenuKit; itemKey: string }>) {
  const { t } = useTranslation(["library"]);
  const ids = useLibrarySelectionStore((state) => state.ids);
  const canChange = useCanOrganize();
  const { Item } = kit;
  return (
    <>
      <MoveToItem kit={kit} itemKey={itemKey} />
      <Item disabled={!canChange} onClick={() => newFolder(useLibraryLayoutStore.getState().place, itemsOf(ids))}>
        <FolderPlus className="mr-2 size-4" />{" "}
        {t(($) => $.library.organize.menu.newFolderWith, { count: ids.size })}
      </Item>
    </>
  );
}

export function PlaceMenuItems({ kit, projectId }: Readonly<{ kit: MenuKit; projectId: string }>) {
  const { t } = useTranslation(["library"]);
  const folder = useLibraryLayoutStore(({ layout }) => folderById(layout, placeOf(layout, projectId).folder));
  const canChange = useCanOrganize();
  const { Item } = kit;
  return (
    <>
      <MoveToItem kit={kit} itemKey={projectId} />
      {folder ? (
        <Item disabled={!canChange} onClick={() => moveTo(itemsOf([projectId]), folderHome(folder))}>
          <FolderOutput className="mr-2 size-4" /> {t(($) => $.library.organize.menu.moveOut)}
        </Item>
      ) : null}
    </>
  );
}

export function FolderMenuItems({
  folder,
  exportable,
  kit,
  onOpen,
  onExport,
}: Readonly<{
  folder: LibraryFolder;
  exportable: boolean;
  kit: MenuKit;
  onOpen?: (folder: LibraryFolder) => void;
  onExport: (folder: LibraryFolder) => void;
}>) {
  const { t } = useTranslation(["library"]);
  const canChange = useCanOrganize();
  const { Item } = kit;
  const inside = { workspace: folder.workspace, folder: folder.id };
  return (
    <>
      {onOpen ? (
        <Item onClick={() => onOpen(folder)}>
          <FolderOpen className="mr-2 size-4" /> {t(($) => $.library.organize.menu.openFolder)}
        </Item>
      ) : null}
      <Item disabled={!canChange} onClick={() => startNewProject(inside)}>
        <Plus className="mr-2 size-4" /> {t(($) => $.library.organize.menu.newProjectInside)}
      </Item>
      <Item disabled={!canChange} onClick={() => newFolderInside(inside)}>
        <FolderPlus className="mr-2 size-4" /> {t(($) => $.library.organize.menu.newFolderInside)}
      </Item>
      <Item disabled={!canChange} onClick={() => startFolderRename(folder.id)}>
        <Pencil className="mr-2 size-4" /> {t(($) => $.library.organize.menu.rename)}
      </Item>
      <BookColorMenu
        kit={kit}
        label={t(($) => $.library.organize.menu.color)}
        color={folder.color}
        disabled={!canChange}
        onPick={(hex) => useLibraryLayoutStore.getState().change(setFolderColor(folder.id, hex))}
      />
      <MoveToItem kit={kit} itemKey={folderKey(folder.id)} />
      <Item disabled={!exportable} onClick={() => onExport(folder)}>
        <FolderDown className="mr-2 size-4" /> {t(($) => $.library.organize.menu.exportFolder)}
      </Item>
      <Item disabled={!canChange} onClick={() => removeLibraryFolder(folder.id)}>
        <FolderMinus className="mr-2 size-4" /> {t(($) => $.library.organize.menu.remove)}
      </Item>
    </>
  );
}
