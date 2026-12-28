import { FolderPlus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { itemsOf } from "@/components/library/library-items";
import { newFolder, useCanOrganize } from "@/components/library/library-organize";
import { TOOLBAR_BUTTON } from "@/components/library/OpenFolderButton";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { useLibraryLayoutStore } from "@/store/library-layout";
import { useLibrarySelectionStore } from "@/store/library-selection";

export function NewFolderButton() {
  const { t } = useTranslation(["library"]);
  const canChange = useCanOrganize();
  const count = useLibrarySelectionStore((state) => state.ids.size);
  const label =
    count > 0
      ? t(($) => $.library.organize.menu.newFolderWith, { count })
      : t(($) => $.library.organize.newFolder);
  return (
    <TooltipIconButton
      label={label}
      data-testid="new-folder-button"
      className={TOOLBAR_BUTTON}
      disabled={!canChange}
      onClick={() =>
        newFolder(useLibraryLayoutStore.getState().place, itemsOf(useLibrarySelectionStore.getState().ids))
      }
    >
      <FolderPlus aria-hidden className="size-4" />
    </TooltipIconButton>
  );
}
