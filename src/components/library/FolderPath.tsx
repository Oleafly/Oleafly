import type { LibraryFolder, LibraryPlace } from "@oleafly/backend-port";
import { ChevronLeft, Info } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { type FolderActions, FolderNameField } from "@/components/library/FolderTile";
import { DROP_TARGET, folderTarget, workspaceTarget } from "@/components/library/library-drag";
import type { FolderInfo } from "@/components/library/library-items";
import { placeName, startFolderRename } from "@/components/library/library-organize";
import { FolderMenuItems } from "@/components/library/OrganizeMenuItems";
import { PathArrow } from "@/components/library/PathArrow";
import { Badge } from "@/components/ui/badge";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { lastInputWasKeys } from "@/components/ui/focus-history";
import { DROPDOWN_MENU_KIT } from "@/components/ui/menu-kit";
import { Tooltip } from "@/components/ui/tooltip";
import { useOverflowing } from "@/hooks/use-overflowing";
import { formatNumber } from "@/lib/intl";
import { folderPath } from "@/lib/library-layout";
import { cn } from "@/lib/utils";
import { useIsDropTarget, useLibraryDragStore } from "@/store/library-drag";
import { useLibraryLayoutStore } from "@/store/library-layout";
import { useLibraryOrganizeStore } from "@/store/library-organize";

const GRID_EDGE =
  "[--columns:2] [--gap:2rem] lg:[--columns:3] xl:[--columns:4] xl:[--gap:4rem] 2xl:[--columns:5] px-[calc(((100%_-_(var(--columns)_-_1)_*_var(--gap))_/_var(--columns)_-_180px)_/_2)]";
const ICON_BUTTON =
  "flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground";

function PlaceButton({
  place,
  label,
  className,
  children,
}: Readonly<{ place: LibraryPlace; label?: string; className: string; children: ReactNode }>) {
  const key = place.folder === null ? workspaceTarget(place.workspace) : folderTarget(place.folder);
  const target = useIsDropTarget(key);
  const dragging = useLibraryDragStore((state) => state.keys.size > 0);
  return (
    <button
      type="button"
      {...{ [DROP_TARGET]: key }}
      aria-label={label}
      onClick={() => useLibraryLayoutStore.getState().open(place)}
      className={cn(className, dragging && "bg-accent text-foreground", target && "bg-primary/20 text-foreground")}
    >
      {children}
    </button>
  );
}

export function FolderPath({
  folder,
  info,
  list,
  actions,
}: Readonly<{ folder: LibraryFolder; info: FolderInfo; list: boolean; actions: FolderActions }>) {
  const { t } = useTranslation(["library"]);
  const layout = useLibraryLayoutStore((state) => state.layout);
  const renaming = useLibraryOrganizeStore((state) => state.renaming === folder.id);
  const [title, cut] = useOverflowing<HTMLHeadingElement>(folder.name, !renaming);
  const { workspace } = folder;
  const projectCount = t(($) => $.library.organize.projectCount, { count: info.projects });
  const inside =
    info.folders > 0
      ? t(($) => $.library.organize.both, {
          folders: t(($) => $.library.organize.folderCount, { count: info.folders }),
          projects: projectCount,
        })
      : projectCount;
  const above: LibraryPlace[] = [
    { workspace, folder: null },
    ...folderPath(layout, folder.id)
      .slice(0, -1)
      .map(({ id }) => ({ workspace, folder: id })),
  ];
  const parent = above[above.length - 1];
  const pathRef = useRef<HTMLElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: opening another folder with the keyboard moves focus to its path
  useEffect(() => {
    if (lastInputWasKeys() && document.activeElement === document.body) {
      pathRef.current?.querySelector("button")?.focus({ preventScroll: true });
    }
  }, [folder.id]);
  return (
    <nav
      ref={pathRef}
      aria-label={t(($) => $.library.organize.path)}
      data-testid="folder-path"
      className={cn("mb-7 flex h-8 items-center", list ? "px-4" : GRID_EDGE)}
    >
      {parent.folder === null ? null : (
        <PlaceButton
          place={parent}
          label={t(($) => $.library.organize.back, { name: placeName(layout, parent) })}
          className={cn(ICON_BUTTON, "-ms-[2.875rem] me-3.5")}
        >
          <ChevronLeft aria-hidden className="size-4 rtl:rotate-180" />
        </PlaceButton>
      )}
      <div className="-ms-1 flex min-w-0 flex-1 items-center gap-1.5 pe-4 text-xl tracking-tight">
        {above.map((place) => (
          <Fragment key={place.folder ?? place.workspace}>
            <PlaceButton
              place={place}
              className="-mx-1 min-w-0 truncate rounded-lg px-2 py-0.5 font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground"
            >
              {placeName(layout, place)}
            </PlaceButton>
            <PathArrow />
          </Fragment>
        ))}
        {renaming ? (
          <FolderNameField
            folder={folder}
            className="h-9 w-80 rounded-lg text-xl font-semibold tracking-tight md:text-xl"
          />
        ) : (
          <Tooltip label={folder.name} suppressed={!cut} className="min-w-[4rem]">
            <h2
              ref={title}
              onDoubleClick={() => startFolderRename(folder.id)}
              className="min-w-0 truncate px-1 font-semibold text-foreground"
            >
              {folder.name}
            </h2>
          </Tooltip>
        )}
      </div>
      <Tooltip label={inside} className="me-2">
        <Badge data-testid="folder-count" variant="muted" className="h-6 min-w-6 tabular-nums">
          <span aria-hidden>{formatNumber(info.projects)}</span>
          <span className="sr-only">{inside}</span>
        </Badge>
      </Tooltip>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t(($) => $.library.organize.folderActions, { name: folder.name })}
            className={cn(ICON_BUTTON, "data-[state=open]:bg-accent data-[state=open]:text-foreground")}
          >
            <Info aria-hidden className="size-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <FolderMenuItems
            folder={folder}
            exportable={info.exportable}
            kit={DROPDOWN_MENU_KIT}
            onExport={actions.exportFolder}
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </nav>
  );
}
