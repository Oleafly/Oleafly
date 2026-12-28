import { FolderPlus, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { newFolder, startNewProject, useCanOrganize } from "@/components/library/library-organize";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu";
import { useLibraryLayoutStore } from "@/store/library-layout";

export function LibraryPlaceMenu({ children }: Readonly<{ children: ReactNode }>) {
  const { t } = useTranslation(["library"]);
  const canChange = useCanOrganize();
  const place = useLibraryLayoutStore((state) => state.place);
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        <ContextMenuItem onClick={() => startNewProject(place)}>
          <Plus className="mr-2 size-4" /> {t(($) => $.library.dock.newProject)}
        </ContextMenuItem>
        <ContextMenuItem disabled={!canChange} onClick={() => newFolder(place)}>
          <FolderPlus className="mr-2 size-4" /> {t(($) => $.library.organize.newFolder)}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
