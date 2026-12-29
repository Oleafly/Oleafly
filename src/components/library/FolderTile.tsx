import type { LibraryFolder } from "@oleafly/backend-port";
import { ChevronRight, Info } from "lucide-react";
import { memo, type ReactNode, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { TileCaption } from "@/components/library/Book";
import {
  keepOnlySelection,
  LIFTED,
  LIST_INDENT_PX,
  LIST_ROW,
  LIST_ROW_SELECTED,
  LIST_ROW_TARGET,
  ROW_BADGE,
  ROW_MENU_BUTTON,
  RowPlace,
  selectionItem,
  TILE_BADGE,
  TILE_MENU_BUTTON,
  toggleSelected,
} from "@/components/library/collection-parts";
import { FolderCover, type FolderPose } from "@/components/library/FolderCover";
import { FolderMark } from "@/components/library/FolderMark";
import { type FolderInfo, folderKey } from "@/components/library/library-items";
import { swallowGestureClick } from "@/components/library/library-drag";
import { finishFolderRename } from "@/components/library/library-organize";
import { LIBRARY_ITEM } from "@/components/library/marquee-selection";
import { FolderMenuItems, SelectionMenuItems, useManySelected } from "@/components/library/OrganizeMenuItems";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { lastInputWasKeys } from "@/components/ui/focus-history";
import { CONTEXT_MENU_KIT, DROPDOWN_MENU_KIT } from "@/components/ui/menu-kit";
import { RenameField } from "@/components/ui/rename-field";
import { ROW_WINDOW_ITEM } from "@/hooks/use-row-window";
import type { FolderLook } from "@/lib/folder-look";
import { MAX_NAME_CHARS } from "@/lib/library-layout";
import { projectModifiedLabel } from "@/lib/project-format";
import { cn } from "@/lib/utils";
import { useIsDropTarget, useIsLifted, useLibraryDragStore } from "@/store/library-drag";
import { useLibraryOrganizeStore } from "@/store/library-organize";
import { useLibrarySelectionStore } from "@/store/library-selection";

export interface FolderActions {
  open: (folder: LibraryFolder) => void;
  openProject: (projectId: string) => void;
  exportFolder: (folder: LibraryFolder) => void;
}

export interface FolderProps {
  folder: LibraryFolder;
  info: FolderInfo;
  found: string | null;
  look: FolderLook;
  actions: FolderActions;
}

export function useFolderCounts(): (info: Pick<FolderInfo, "folders" | "projects">) => string {
  const { t } = useTranslation(["library"]);
  return ({ folders, projects }) => {
    if (folders + projects === 0) return t(($) => $.library.organize.nothingInside);
    const folderCount = t(($) => $.library.organize.folderCount, { count: folders });
    const projectCount = t(($) => $.library.organize.projectCount, { count: projects });
    if (projects === 0) return folderCount;
    if (folders === 0) return projectCount;
    return t(($) => $.library.organize.both, { folders: folderCount, projects: projectCount });
  };
}

function backToFolder(finish: () => void): void {
  const around = document.activeElement?.closest(`[${LIBRARY_ITEM}], nav`);
  flushSync(finish);
  around?.querySelector<HTMLElement>("[data-folder-open], [aria-haspopup]")?.focus({ preventScroll: true });
}

export function FolderNameField({ folder, className }: Readonly<{ folder: LibraryFolder; className?: string }>) {
  const { t } = useTranslation(["library"]);
  const [byKeys] = useState(lastInputWasKeys);
  return (
    <RenameField
      initial={folder.name}
      label={t(($) => $.library.organize.folderName)}
      maxLength={MAX_NAME_CHARS}
      className={cn("border-0 bg-current/10 px-2 py-0 focus-visible:bg-current/10", className)}
      onDone={(name, end, target) => {
        if (target instanceof Element && target.closest(`[${LIBRARY_ITEM}="${folderKey(folder.id)}"]`)) swallowGestureClick();
        const finish = () => finishFolderRename(folder.id, name);
        if (byKeys && end === "key") backToFolder(finish);
        else finish();
      }}
    />
  );
}

type FolderMenuProps = Pick<FolderProps, "folder" | "info" | "actions">;

function FolderMenuButton({ folder, info, className, actions }: FolderMenuProps & Readonly<{ className: string }>) {
  const { t } = useTranslation(["library"]);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t(($) => $.library.organize.folderActions, { name: folder.name })}
          className={className}
        >
          <Info aria-hidden className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <FolderMenuItems
          folder={folder}
          exportable={info.exportable}
          kit={DROPDOWN_MENU_KIT}
          onOpen={actions.open}
          onExport={actions.exportFolder}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function FolderContextMenu({ folder, info, actions, children }: FolderMenuProps & Readonly<{ children: ReactNode }>) {
  const key = folderKey(folder.id);
  const many = useManySelected(key);
  return (
    <ContextMenu onOpenChange={(open) => open && keepOnlySelection(key)}>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        {many ? (
          <SelectionMenuItems kit={CONTEXT_MENU_KIT} itemKey={key} />
        ) : (
          <FolderMenuItems
            folder={folder}
            exportable={info.exportable}
            kit={CONTEXT_MENU_KIT}
            onOpen={actions.open}
            onExport={actions.exportFolder}
          />
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

function usePeek() {
  const [peeking, setPeeking] = useState(false);
  return {
    peeking,
    watch: {
      onPointerEnter: () => setPeeking(true),
      onPointerLeave: () => setPeeking(false),
      onFocus: (event: React.FocusEvent) => {
        if (event.target.matches(":focus-visible")) setPeeking(true);
      },
      onBlur: () => setPeeking(false),
    },
  };
}

export const FolderGridCard = memo(function FolderGridCard({
  folder,
  info,
  found,
  look,
  actions,
  lastRow,
}: FolderProps & Readonly<{ lastRow: boolean }>) {
  const { t } = useTranslation(["library"]);
  const counts = useFolderCounts();
  const key = folderKey(folder.id);
  const selected = useLibrarySelectionStore((state) => state.ids.has(key));
  const renaming = useLibraryOrganizeStore((state) => state.renaming === folder.id);
  const lifted = useIsLifted(key);
  const target = useIsDropTarget(key);
  const dragged = useLibraryDragStore((state) => state.keys);
  const { peeking, watch } = usePeek();
  let pose: FolderPose = "closed";
  if (target) pose = "drop";
  else if (peeking && dragged.size === 0) pose = "open";
  return (
    <FolderContextMenu folder={folder} info={info} actions={actions}>
      <div {...{ [ROW_WINDOW_ITEM]: "" }} className={cn("flex justify-center", !lastRow && "pb-14 xl:pb-16")}>
        <div {...selectionItem(key, selected)} className={cn(lifted && LIFTED)}>
          <div className="group relative w-[180px] shrink-0 rounded-md" {...watch}>
            <div className="rounded-md border border-transparent has-[[data-folder-open]:focus-visible]:border-focus">
              <FolderCover
                name={folder.name}
                color={folder.color}
                projects={info.covers}
                look={look}
                pose={pose}
                openLabel={t(($) => $.library.organize.openFolder, { name: folder.name })}
                onOpen={(event) => {
                  if (!toggleSelected(event, key)) actions.open(folder);
                }}
                onOpenProject={(id, event) => {
                  if (!toggleSelected(event, key)) actions.openProject(id);
                }}
                dimmedProjects={dragged}
                nameField={
                  renaming ? (
                    <FolderNameField
                      folder={folder}
                      className="pointer-events-auto -mx-2 h-7 w-[calc(100%+1rem)] rounded-md text-[0.8125rem] font-semibold text-inherit md:text-[0.8125rem]"
                    />
                  ) : undefined
                }
              />
            </div>
            {selected ? (
              <div className="pointer-events-none absolute right-1.5 top-[134px] z-20 flex">{TILE_BADGE}</div>
            ) : null}
            <TileCaption
              line={<span className="truncate">{counts(info)}</span>}
              note={found ?? projectModifiedLabel(info.updatedAt) ?? "\u00a0"}
              menu={<FolderMenuButton folder={folder} info={info} className={TILE_MENU_BUTTON} actions={actions} />}
            />
          </div>
        </div>
      </div>
    </FolderContextMenu>
  );
});

export const FolderListRow = memo(function FolderListRow({
  folder,
  info,
  found,
  actions,
  depth,
  expanded,
}: FolderProps & Readonly<{ depth: number; expanded: boolean | null }>) {
  const { t } = useTranslation(["library"]);
  const key = folderKey(folder.id);
  const selected = useLibrarySelectionStore((state) => state.ids.has(key));
  const renaming = useLibraryOrganizeStore((state) => state.renaming === folder.id);
  const lifted = useIsLifted(key);
  const target = useIsDropTarget(key);
  const count = info.folders + info.projects;
  const mark = (
    <span className="relative shrink-0">
      <FolderMark color={folder.color} projects={info.covers} />
      {selected ? ROW_BADGE : null}
    </span>
  );
  return (
    <FolderContextMenu folder={folder} info={info} actions={actions}>
      <div
        {...{ [ROW_WINDOW_ITEM]: "" }}
        {...selectionItem(key, selected)}
        className={cn(LIST_ROW, selected && LIST_ROW_SELECTED, target && LIST_ROW_TARGET, lifted && LIFTED)}
      >
        <div className="relative flex min-w-0 items-center" style={{ marginLeft: depth * LIST_INDENT_PX }}>
          {expanded === null ? null : (
            <Button
              variant="outline"
              size="icon-compact"
              aria-expanded={expanded}
              aria-label={
                expanded
                  ? t(($) => $.library.organize.collapse, { name: folder.name })
                  : t(($) => $.library.organize.expand, { name: folder.name })
              }
              onClick={() => useLibraryOrganizeStore.getState().setExpanded(folder.id, !expanded)}
              className="absolute -left-10 size-6 rounded-full text-muted-foreground opacity-0 transition-opacity before:absolute before:-inset-2 focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100 lg:-left-11"
            >
              <ChevronRight
                aria-hidden
                className={cn(
                  "transition-transform duration-300 ease-drawer motion-reduce:transition-none rtl:rotate-180",
                  expanded && "rotate-90 rtl:rotate-90",
                )}
              />
            </Button>
          )}
          {renaming ? (
            <div className="flex min-w-0 flex-1 items-center gap-3 py-3">
              {mark}
              <FolderNameField folder={folder} className="h-8 rounded-md text-sm font-medium" />
            </div>
          ) : (
            <button
              type="button"
              data-folder-open=""
              aria-label={t(($) => $.library.organize.openFolder, { name: folder.name })}
              onClick={(event) => {
                if (!toggleSelected(event, key)) actions.open(folder);
              }}
              className="flex min-w-0 flex-1 items-center gap-3 rounded-md py-3 text-left focus-visible:bg-focus focus-visible:text-focus-foreground"
            >
              {mark}
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-foreground">{folder.name}</span>
                {found ? <RowPlace>{found}</RowPlace> : null}
              </span>
            </button>
          )}
        </div>
        <span className="hidden text-xs text-muted-foreground lg:block">{t(($) => $.library.organize.folder)}</span>
        <span className="hidden text-xs text-muted-foreground lg:block">
          {t(($) => $.library.organize.itemCount, { count })}
        </span>
        <span className="hidden min-w-0 text-xs text-muted-foreground sm:block">
          {projectModifiedLabel(info.updatedAt)}
        </span>
        <span className="flex items-center justify-end">
          <FolderMenuButton folder={folder} info={info} className={ROW_MENU_BUTTON} actions={actions} />
        </span>
      </div>
    </FolderContextMenu>
  );
});
