import {
  memo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import {
  Bookmark,
  BookmarkCheck,
  CloudUpload,
  AppWindow,
  CopyPlus,
  Eye,
  FileText,
  FolderMinus,
  FolderOpen,
  GitFork,
  History,
  Info,
  LayoutTemplate,
  Palette,
  Share2,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ColorPicker } from "@/components/ui/color-picker";
import { ColorDot } from "@/components/ui/color-swatch";
import { Book, BOOK_COLOR_OPTIONS, useBookColorLabels } from "@/components/library/Book";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { FolderStateLine, type UnavailableFolder } from "@/components/library/folder-state";
import { projectEngineLabel } from "@/components/library/project-search";
import { ROW_WINDOW_ITEM, useRowWindow } from "@/hooks/use-row-window";
import { useSettledValue } from "@/hooks/use-settled-value";
import { isFolderProject } from "@/lib/library-projects";
import { projectModifiedLabel } from "@/lib/project-format";
import type { ProjectInfo } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { showInFileManagerLabel } from "@/lib/file-manager-label";
import { CheckBadge } from "@/components/ui/check-badge";
import { ProjectCoverMark } from "@/components/ui/project-cover-mark";
import { LIBRARY_ITEM, LIBRARY_ITEM_LOCKED } from "@/components/library/marquee-selection";
import { isSelectionModifier, useLibrarySelectionStore } from "@/store/library-selection";

type LibraryTranslate = ReturnType<typeof useTranslation<["common", "library"]>>["t"];

export function projectKindLabel(t: LibraryTranslate, kind: string | undefined): string {
  switch (kind || "document") {
    case "document":
      return t(($) => $.library.projects.kind.document);
    case "image":
      return t(($) => $.library.projects.kind.image);
    case "diagram":
      return t(($) => $.library.projects.kind.diagram);
    case "note":
      return t(($) => $.library.projects.kind.note);
    default:
      return kind ?? "";
  }
}

export type ProjectCollabCopy = Readonly<{ kind: string; share: string; copyAndShare: string }>;

function projectTypeLabel(t: LibraryTranslate, project: ProjectInfo, collab: ProjectCollabCopy | null): string {
  if (isFolderProject(project)) return t(($) => $.library.projects.kind.external);
  if (collab && project.shared) return collab.kind;
  if (project.imported_from === "overleaf") return t(($) => $.library.projects.kind.overleaf);
  return projectKindLabel(t, project.kind);
}

function projectCardLabels(
  t: LibraryTranslate,
  project: ProjectInfo,
  updatedAt: number,
  collab: ProjectCollabCopy | null,
) {
  if (project.recovery_pending) {
    return {
      date: t(($) => $.library.projects.openToRecover),
      engine: t(($) => $.library.projects.openToRecover),
      kind: t(($) => $.library.projects.recoveryRequired),
      openLabel: t(($) => $.library.projects.openToRecoverNamed, { name: project.name }),
    };
  }
  return {
    date: projectModifiedLabel(updatedAt),
    engine: projectEngineLabel(project),
    kind: projectTypeLabel(t, project, collab),
    openLabel: undefined,
  };
}

function projectRowColumns(
  t: LibraryTranslate,
  project: ProjectInfo,
  updatedAt: number,
  collab: ProjectCollabCopy | null,
) {
  if (project.recovery_pending) {
    return {
      kind: t(($) => $.library.projects.recoveryShort),
      engine: t(($) => $.library.projects.recoveryMetadata),
      activity: t(($) => $.library.projects.recoveryModified),
    };
  }
  return {
    kind: projectTypeLabel(t, project, collab),
    engine: projectEngineLabel(project),
    activity: projectModifiedLabel(updatedAt),
  };
}

function projectOpenLabel(t: LibraryTranslate, project: ProjectInfo) {
  return project.recovery_pending
    ? t(($) => $.library.projects.openToRecoverNamed, { name: project.name })
    : t(($) => $.library.projects.open, { name: project.name });
}

function projectPreviewLabel(t: LibraryTranslate, project: ProjectInfo) {
  return project.has_preview
    ? t(($) => $.library.projects.previewPdf)
    : t(($) => $.library.projects.previewUnavailable);
}

function starredStyle(starred: boolean) {
  return starred ? { color: "#f59e0b" } : undefined;
}

function projectFavoriteLabels(t: LibraryTranslate) {
  return {
    add: t(($) => $.library.projects.favoriteAdd),
    remove: t(($) => $.library.projects.favoriteRemove),
  };
}

function ProjectRowCaption({
  t,
  project,
  folderState,
  collab,
}: Readonly<{
  t: LibraryTranslate;
  project: ProjectInfo;
  folderState: UnavailableFolder | null;
  collab: ProjectCollabCopy | null;
}>) {
  if (project.recovery_pending) {
    return (
      <span className="mt-1 block truncate text-[0.625rem] font-semibold uppercase tracking-[0.12em] text-amber-600 dark:text-amber-400">
        {t(($) => $.library.projects.openToRecover)}
      </span>
    );
  }
  const caption = `${projectEngineLabel(project)} · ${projectTypeLabel(t, project, collab)}`;
  if (folderState) {
    return (
      <span className="mt-1 block min-w-0 text-xs lg:hidden">
        <FolderStateLine state={folderState} className="sm:hidden" />
        <span className="hidden truncate text-[0.625rem] font-semibold uppercase tracking-[0.12em] text-muted-foreground sm:block lg:hidden">
          {caption}
        </span>
      </span>
    );
  }
  return (
    <span className="mt-1 block truncate text-[0.625rem] font-semibold uppercase tracking-[0.12em] text-muted-foreground lg:hidden">
      {caption}
    </span>
  );
}

export type ProjectCardActions = Readonly<{
  open: (project: ProjectInfo) => void;
  openById: (id: string) => void;
  openInNewWindow?: (project: ProjectInfo) => void;
  toggleFavorite: (id: string) => void;
  showPreview: (project: ProjectInfo) => void;
  requestThumbnail: (project: ProjectInfo) => void;
  releaseThumbnail: (project: ProjectInfo) => void;
  reveal: (id: string) => void;
  copyIntoLibrary: (project: ProjectInfo) => void;
  setColor: (id: string, hex: string) => void;
  remove: (project: ProjectInfo) => void;
  details: (project: ProjectInfo) => void;
  history: (project: ProjectInfo) => void;
  fork: (project: ProjectInfo) => void;
  saveAsTemplate: (project: ProjectInfo) => void;
  trash: (project: ProjectInfo) => void;
  share?: (project: ProjectInfo) => void;
  putOnOverleaf?: (project: ProjectInfo) => void;
}>;

type MenuKit = Readonly<{
  Item: typeof ContextMenuItem;
  Sub: typeof ContextMenuSub;
  SubTrigger: typeof ContextMenuSubTrigger;
  SubContent: typeof ContextMenuSubContent;
}>;

const CONTEXT_MENU_KIT: MenuKit = {
  Item: ContextMenuItem,
  Sub: ContextMenuSub,
  SubTrigger: ContextMenuSubTrigger,
  SubContent: ContextMenuSubContent,
};

const DROPDOWN_MENU_KIT: MenuKit = {
  Item: DropdownMenuItem,
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: DropdownMenuSubContent,
};

function CustomColorItem({
  Item,
  color,
  onPick,
}: Readonly<{ Item: MenuKit["Item"]; color: string; onPick: (hex: string) => void }>) {
  const { t } = useTranslation(["library"]);
  const input = useRef<HTMLInputElement>(null);
  const [picking, pick] = useSettledValue(onPick);
  const custom = !BOOK_COLOR_OPTIONS.some((option) => option.hex === color);
  const label = t(($) => $.library.colors.custom);
  return (
    <Item
      aria-label={label}
      onSelect={(event) => {
        event.preventDefault();
        input.current?.click();
      }}
    >
      <span className="mr-1.5">
        <ColorPicker inputRef={input} ariaLabel={label} value={picking ?? (custom ? color : "")} onChange={pick} />
      </span>
      {label}
      {custom && <CheckBadge className="ml-auto" />}
    </Item>
  );
}

function ProjectMenuItems({
  project: p,
  color,
  reachable,
  kit,
  actions,
  collab,
}: Readonly<{
  project: ProjectInfo;
  color: string;
  reachable: boolean;
  kit: MenuKit;
  actions: ProjectCardActions;
  collab: ProjectCollabCopy | null;
}>) {
  const { t } = useTranslation(["common", "library"]);
  const colorLabels = useBookColorLabels();
  const { Item, Sub, SubTrigger, SubContent } = kit;
  const share = collab && actions.share ? actions.share : null;
  const putOnOverleaf =
    actions.putOnOverleaf && p.imported_from !== "overleaf" && !p.shared ? actions.putOnOverleaf : null;
  const openInNewWindow = actions.openInNewWindow;
  const newWindowItem = openInNewWindow ? (
    <Item disabled={!reachable} onClick={() => openInNewWindow(p)}>
      <AppWindow className="mr-2 size-4" /> {t(($) => $.library.projects.openInNewWindow)}
    </Item>
  ) : null;
  const putItem = putOnOverleaf ? (
    <Item data-testid="project-put-on-overleaf" disabled={!reachable} onClick={() => putOnOverleaf(p)}>
      <CloudUpload className="mr-2 size-4" /> {t(($) => $.library.import.overleaf.put.menu)}
    </Item>
  ) : null;
  if (p.recovery_pending) {
    return (
      <Item onClick={() => actions.openById(p.id)}>
        <FileText className="mr-2 size-4" /> {t(($) => $.library.projects.openToRecover)}
      </Item>
    );
  }
  const colorSub = (
    <Sub>
      <SubTrigger>
        <Palette className="mr-2 size-4" /> {t(($) => $.library.projects.changeColor)}
      </SubTrigger>
      <SubContent className="w-44">
        {BOOK_COLOR_OPTIONS.map((c) => (
          <Item key={c.hex} onClick={() => actions.setColor(p.id, c.hex)}>
            <ColorDot color={c.hex} size="md" className="mr-2" />
            {colorLabels[c.name] ?? c.name}
            {color === c.hex && <CheckBadge className="ml-auto" />}
          </Item>
        ))}
        <CustomColorItem Item={Item} color={color} onPick={(hex) => actions.setColor(p.id, hex)} />
      </SubContent>
    </Sub>
  );
  if (isFolderProject(p)) {
    return (
      <>
        <Item onClick={() => actions.open(p)}>
          <FileText className="mr-2 size-4" /> {t(($) => $.library.projects.openProject)}
        </Item>
        {newWindowItem}
        <Item disabled={!reachable} onClick={() => actions.reveal(p.id)}>
          <FolderOpen className="mr-2 size-4" /> {showInFileManagerLabel()}
        </Item>
        <Item disabled={!reachable} onClick={() => actions.copyIntoLibrary(p)}>
          <CopyPlus className="mr-2 size-4" /> {t(($) => $.library.folder.menu.copyToLibrary)}
        </Item>
        <Item disabled={!reachable} onClick={() => actions.saveAsTemplate(p)}>
          <LayoutTemplate className="mr-2 size-4" /> {t(($) => $.library.customTemplates.saveAsTemplate)}
        </Item>
        {share && collab ? (
          <Item disabled={!reachable} onClick={() => share(p)}>
            <Share2 className="mr-2 size-4" /> {collab.copyAndShare}
          </Item>
        ) : null}
        {putItem}
        {colorSub}
        <Item onClick={() => actions.remove(p)}>
          <FolderMinus className="mr-2 size-4" /> {t(($) => $.library.folder.menu.remove)}
        </Item>
      </>
    );
  }
  return (
    <>
      <Item onClick={() => actions.openById(p.id)}>
        <FileText className="mr-2 size-4" /> {t(($) => $.library.projects.openProject)}
      </Item>
      {newWindowItem}
      <Item onClick={() => actions.details(p)}>
        <Info className="mr-2 size-4" /> {t(($) => $.library.projects.details)}
      </Item>
      {share && collab ? (
        <Item onClick={() => share(p)}>
          <Share2 className="mr-2 size-4" /> {collab.share}
        </Item>
      ) : null}
      {putItem}
      <Item onClick={() => actions.history(p)}>
        <History className="mr-2 size-4" /> {t(($) => $.library.projects.exportHistory)}
      </Item>
      {colorSub}
      <Item onClick={() => actions.fork(p)}>
        <GitFork className="mr-2 size-4" /> {t(($) => $.library.projects.fork)}
      </Item>
      <Item onClick={() => actions.saveAsTemplate(p)}>
        <LayoutTemplate className="mr-2 size-4" /> {t(($) => $.library.customTemplates.saveAsTemplate)}
      </Item>
      <Item
        className="text-destructive focus:text-destructive"
        onClick={() => actions.trash(p)}
      >
        <Trash2 className="mr-2 size-4" /> {t(($) => $.library.projects.delete)}
      </Item>
    </>
  );
}

const SELECTED_BADGE = <CheckBadge className="size-[1.125rem] shadow-sm [&_svg]:size-2.5" />;

function openOrSelect(
  event: Readonly<{ metaKey: boolean; ctrlKey: boolean }>,
  project: ProjectInfo,
  actions: ProjectCardActions,
): void {
  if (!isSelectionModifier(event)) {
    actions.open(project);
    return;
  }
  if (!project.recovery_pending) useLibrarySelectionStore.getState().toggle(project.id);
}

function openInNewWindowOnMiddleClick(
  event: Readonly<{ button: number; preventDefault: () => void }>,
  project: ProjectInfo,
  actions: ProjectCardActions,
): void {
  if (event.button !== 1 || !actions.openInNewWindow || project.recovery_pending) return;
  event.preventDefault();
  actions.openInNewWindow(project);
}

function selectionItem(project: ProjectInfo, selected: boolean) {
  return {
    [LIBRARY_ITEM]: project.id,
    [LIBRARY_ITEM_LOCKED]: project.recovery_pending ? "" : undefined,
    "data-selected": selected ? "true" : undefined,
  };
}

export type ProjectCardData = Readonly<{
  colorOf: (project: ProjectInfo) => string;
  folderStateOf: (project: ProjectInfo) => UnavailableFolder | null;
  updatedAtOf: (project: ProjectInfo) => number;
  favorites: ReadonlySet<string>;
  thumbs: Readonly<Record<string, string | null>>;
  forkNames: ReadonlyMap<string, string>;
  hoverPreview: boolean;
  actions: ProjectCardActions;
  collab?: ProjectCollabCopy | null;
}>;

type CardProps = Readonly<{
  project: ProjectInfo;
  color: string;
  folderState: UnavailableFolder | null;
  updatedAt: number;
  starred: boolean;
  hoverPreview: boolean;
  thumb: string | null | undefined;
  actions: ProjectCardActions;
  collab: ProjectCollabCopy | null;
}>;

function GridCardMenu({
  project: p,
  color,
  reachable,
  actions,
  collab,
}: Readonly<{
  project: ProjectInfo;
  color: string;
  reachable: boolean;
  actions: ProjectCardActions;
  collab: ProjectCollabCopy | null;
}>) {
  const { t } = useTranslation(["common", "library"]);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t(($) => $.library.projects.actions, { name: p.name })}
          onClick={(event) => event.stopPropagation()}
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100"
        >
          <Info className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <ProjectMenuItems
          project={p}
          color={color}
          reachable={reachable}
          kit={DROPDOWN_MENU_KIT}
          actions={actions}
          collab={collab}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function gridPreviewProps(
  p: ProjectInfo,
  folderState: UnavailableFolder | null,
  hoverPreview: boolean,
  thumb: string | null | undefined,
  actions: ProjectCardActions,
) {
  if (p.recovery_pending || folderState) {
    return { onPreviewRequest: undefined, onPreviewCancel: undefined, preview: undefined };
  }
  return {
    onPreviewRequest: () => actions.requestThumbnail(p),
    onPreviewCancel: () => actions.releaseThumbnail(p),
    preview: hoverPreview ? thumb : undefined,
  };
}

const ProjectGridCard = memo(function ProjectGridCard({
  project: p,
  color,
  folderState,
  updatedAt,
  starred,
  hoverPreview,
  thumb,
  actions,
  collab,
  lastRow,
}: CardProps & Readonly<{ lastRow: boolean }>) {
  const { t } = useTranslation(["common", "library"]);
  const selected = useLibrarySelectionStore((state) => state.ids.has(p.id));
  const labels = projectCardLabels(t, p, updatedAt, collab);
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          {...{ [ROW_WINDOW_ITEM]: "" }}
          className={cn("flex justify-center", !lastRow && "pb-14 xl:pb-16")}
        >
          <div {...selectionItem(p, selected)}>
          <Book
            title={p.name}
            color={color}
            date={folderState ? <FolderStateLine state={folderState} /> : labels.date}
            engine={labels.engine}
            forkedFrom={p.forked_from}
            dimmed={folderState !== null}
            kind={labels.kind}
            openLabel={labels.openLabel}
            starred={starred}
            onStarToggle={p.recovery_pending ? undefined : () => actions.toggleFavorite(p.id)}
            menu={
              p.recovery_pending ? null : (
                <GridCardMenu
                  project={p}
                  color={color}
                  reachable={folderState === null}
                  actions={actions}
                  collab={collab}
                />
              )
            }
            onClick={(event) => openOrSelect(event, p, actions)}
            onAuxClick={(event) => openInNewWindowOnMiddleClick(event, p, actions)}
            {...gridPreviewProps(p, folderState, hoverPreview, thumb, actions)}
            width={180}
            badge={selected ? SELECTED_BADGE : undefined}
          />
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        <ProjectMenuItems
          project={p}
          color={color}
          reachable={folderState === null}
          kit={CONTEXT_MENU_KIT}
          actions={actions}
          collab={collab}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
});

function RowThumbnail({
  color,
  faded,
  thumb,
  selected,
}: Readonly<{ color: string; faded: boolean; thumb: string | null | undefined; selected: boolean }>) {
  return (
    <span className="relative shrink-0">
      <ProjectCoverMark color={color} size="lg" className={cn("shadow-sm", faded && "opacity-60 grayscale")}>
        {thumb ? <img src={thumb} alt="" draggable={false} className="size-full object-cover object-top" /> : null}
      </ProjectCoverMark>
      {selected ? <CheckBadge className="absolute -right-1.5 -top-1.5 shadow-sm" /> : null}
    </span>
  );
}

type ActiveIdStore = Readonly<{
  get: () => string | null;
  set: (next: string | null) => void;
  release: (id: string) => void;
  subscribe: (listener: () => void) => () => void;
}>;

function createActiveIdStore(): ActiveIdStore {
  let current: string | null = null;
  const listeners = new Set<() => void>();
  const set = (next: string | null) => {
    if (next === current) return;
    current = next;
    for (const listener of listeners) listener();
  };
  return {
    get: () => current,
    set,
    release: (id) => {
      if (current === id) set(null);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const ProjectListRow = memo(function ProjectListRow({
  project: p,
  color,
  folderState,
  updatedAt,
  starred,
  hoverPreview,
  thumb,
  actions,
  collab,
  forkSource,
  previewing: previewStore,
}: CardProps &
  Readonly<{
    forkSource: string | null;
    previewing: ActiveIdStore;
  }>) {
  const { t } = useTranslation(["common", "library"]);
  const selected = useLibrarySelectionStore((state) => state.ids.has(p.id));
  const previewing = useSyncExternalStore(
    previewStore.subscribe,
    () => previewStore.get() === p.id,
  );
  const recoveryPending = p.recovery_pending;
  const columns = projectRowColumns(t, p, updatedAt, collab);
  const startPreview = () => {
    if (recoveryPending || folderState || !hoverPreview) return;
    previewStore.set(p.id);
    actions.requestThumbnail(p);
  };
  const endPreview = () => {
    previewStore.release(p.id);
    actions.releaseThumbnail(p);
  };
  const favoriteLabels = projectFavoriteLabels(t);
  const favoriteLabel = starred ? favoriteLabels.remove : favoriteLabels.add;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          {...{ [ROW_WINDOW_ITEM]: "" }}
          {...selectionItem(p, selected)}
          className={cn(
            "group grid min-h-[5.25rem] grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-border/60 px-3 transition-colors last:border-b-0 hover:bg-accent/35 sm:grid-cols-[minmax(0,1fr)_9rem_auto] lg:grid-cols-[minmax(0,1fr)_7rem_7rem_9rem_6.5rem] lg:gap-4 lg:px-4",
            selected && "bg-primary/10 hover:bg-primary/15",
          )}
        >
          <button
            type="button"
            aria-label={projectOpenLabel(t, p)}
            onClick={(event) => openOrSelect(event, p, actions)}
            onAuxClick={(event) => openInNewWindowOnMiddleClick(event, p, actions)}
            onMouseEnter={startPreview}
            onMouseLeave={endPreview}
            onFocus={startPreview}
            onBlur={endPreview}
            className="flex min-w-0 items-center gap-3 rounded-md py-3 text-left focus-visible:bg-focus focus-visible:text-focus-foreground"
          >
            <RowThumbnail
              color={color}
              faded={folderState !== null}
              thumb={hoverPreview && !recoveryPending && previewing ? thumb : null}
              selected={selected}
            />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-foreground">
                {p.name}
              </span>
              <ProjectRowCaption t={t} project={p} folderState={folderState} collab={collab} />
            </span>
          </button>
          <span className="hidden text-xs capitalize text-muted-foreground lg:block">
            {columns.kind}
          </span>
          <span className="hidden text-xs text-muted-foreground lg:block">
            {columns.engine}
          </span>
          <span className="hidden min-w-0 text-xs text-muted-foreground sm:block">
            {folderState ? <FolderStateLine state={folderState} /> : columns.activity}
          </span>
          <span className="flex items-center justify-end gap-0.5">
            {recoveryPending ? (
              <Badge variant="warning" size="sm">
                {t(($) => $.library.projects.recoveryRequired)}
              </Badge>
            ) : null}
            {!recoveryPending && forkSource ? (
              <Tooltip label={t(($) => $.library.projects.forkedFrom, { name: forkSource })}>
                <span
                  role="img"
                  aria-label={t(($) => $.library.projects.forkedFrom, { name: forkSource })}
                  className="flex size-7 items-center justify-center text-muted-foreground"
                >
                  <GitFork aria-hidden className="size-4" />
                </span>
              </Tooltip>
            ) : null}
            {!recoveryPending ? (
              <Tooltip label={projectPreviewLabel(t, p)}>
                <button
                  type="button"
                  disabled={!p.has_preview || folderState !== null}
                  onClick={() => actions.showPreview(p)}
                  aria-label={t(($) => $.library.projects.previewNamed, { name: p.name })}
                  className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-35 focus-visible:bg-focus focus-visible:text-focus-foreground"
                >
                  <Eye aria-hidden className="size-4" />
                </button>
              </Tooltip>
            ) : null}
            {!recoveryPending ? (
              <Tooltip label={favoriteLabel}>
                <button
                  type="button"
                  onClick={() => actions.toggleFavorite(p.id)}
                  aria-label={favoriteLabel}
                  className={cn(
                    "flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground",
                    starred && "text-amber-500 hover:text-amber-500",
                  )}
                  style={starredStyle(starred)}
                >
                  {starred ? (
                    <BookmarkCheck aria-hidden className="size-4 fill-current" />
                  ) : (
                    <Bookmark aria-hidden className="size-4" />
                  )}
                </button>
              </Tooltip>
            ) : null}
            {!recoveryPending ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label={t(($) => $.library.projects.actions, { name: p.name })}
                    className="flex size-7 items-center justify-center rounded-md text-muted-foreground opacity-70 transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground group-hover:opacity-100 data-[state=open]:opacity-100"
                  >
                    <Info aria-hidden className="size-4" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <ProjectMenuItems
                    project={p}
                    color={color}
                    reachable={folderState === null}
                    kit={DROPDOWN_MENU_KIT}
                    actions={actions}
                    collab={collab}
                  />
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </span>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        <ProjectMenuItems
          project={p}
          color={color}
          reachable={folderState === null}
          kit={CONTEXT_MENU_KIT}
          actions={actions}
          collab={collab}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
});

const GRID_COLUMN_QUERIES: readonly (readonly [string, number])[] = [
  ["(min-width: 96rem)", 5],
  ["(min-width: 80rem)", 4],
  ["(min-width: 64rem)", 3],
];

let gridMediaLists: { matchMedia: typeof window.matchMedia; lists: MediaQueryList[] } | null = null;

function mediaLists(): MediaQueryList[] {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return [];
  if (gridMediaLists?.matchMedia !== window.matchMedia) {
    gridMediaLists = {
      matchMedia: window.matchMedia,
      lists: GRID_COLUMN_QUERIES.map(([query]) => window.matchMedia(query)),
    };
  }
  return gridMediaLists.lists;
}

function gridColumnCount(): number {
  const lists = mediaLists();
  for (let index = 0; index < lists.length; index += 1) {
    if (lists[index]?.matches) return GRID_COLUMN_QUERIES[index][1];
  }
  return 2;
}

function subscribeGridColumns(listener: () => void): () => void {
  const lists = mediaLists();
  for (const list of lists) list.addEventListener?.("change", listener);
  return () => {
    for (const list of lists) list.removeEventListener?.("change", listener);
  };
}

function useGridColumns(): number {
  return useSyncExternalStore(subscribeGridColumns, gridColumnCount, () => 2);
}

const GRID_OVERSCAN_ROWS = 2;
const GRID_UNMEASURED_ROWS = 4;
const LIST_UNMEASURED_ROWS = 16;

function cardProps(project: ProjectInfo, data: ProjectCardData) {
  return {
    project,
    color: data.colorOf(project),
    folderState: data.folderStateOf(project),
    updatedAt: data.updatedAtOf(project),
    starred: data.favorites.has(project.id),
    hoverPreview: data.hoverPreview,
    thumb: data.thumbs[project.id],
    actions: data.actions,
    collab: data.collab ?? null,
  };
}

export function ProjectGrid({
  projects,
  data,
  scrollRef,
}: Readonly<{
  projects: readonly ProjectInfo[];
  data: ProjectCardData;
  scrollRef: RefObject<HTMLElement | null>;
}>) {
  const listRef = useRef<HTMLDivElement>(null);
  const columns = useGridColumns();
  const rowCount = Math.ceil(projects.length / columns);
  const rows = useRowWindow({
    count: rowCount,
    scrollRef,
    listRef,
    overscan: GRID_OVERSCAN_ROWS,
    unmeasuredCount: GRID_UNMEASURED_ROWS,
  });
  const first = rows.start * columns;
  const lastRowStart = (rowCount - 1) * columns;
  return (
    <div
      ref={listRef}
      data-testid="project-grid"
      className="grid grid-cols-2 gap-x-8 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 xl:gap-x-16 2xl:grid-cols-5"
      style={{ paddingTop: rows.paddingTop, paddingBottom: rows.paddingBottom }}
    >
      {projects.slice(first, rows.end * columns).map((project, index) => (
        <ProjectGridCard
          key={project.id}
          {...cardProps(project, data)}
          lastRow={first + index >= lastRowStart}
        />
      ))}
    </div>
  );
}

export function ProjectList({
  projects,
  data,
  scrollRef,
}: Readonly<{
  projects: readonly ProjectInfo[];
  data: ProjectCardData;
  scrollRef: RefObject<HTMLElement | null>;
}>) {
  const { t } = useTranslation(["common", "library"]);
  const listRef = useRef<HTMLDivElement>(null);
  const [previewing] = useState(createActiveIdStore);
  const rows = useRowWindow({
    count: projects.length,
    scrollRef,
    listRef,
    unmeasuredCount: LIST_UNMEASURED_ROWS,
  });
  return (
    <div data-testid="project-list" className="border-b border-border/70">
      <div
        aria-hidden="true"
        className="hidden min-h-10 grid-cols-[minmax(0,1fr)_7rem_7rem_9rem_6.5rem] items-center gap-4 border-b border-border/70 px-4 text-[0.625rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground lg:grid"
      >
        <span>{t(($) => $.library.home.columns.name)}</span>
        <span>{t(($) => $.library.home.columns.type)}</span>
        <span>{t(($) => $.library.home.columns.engine)}</span>
        <span>{t(($) => $.library.home.columns.modified)}</span>
        <span />
      </div>
      <div
        ref={listRef}
        style={{ paddingTop: rows.paddingTop, paddingBottom: rows.paddingBottom }}
      >
        {projects.slice(rows.start, rows.end).map((project) => (
          <ProjectListRow
            key={project.id}
            {...cardProps(project, data)}
            forkSource={
              project.forked_from
                ? (data.forkNames.get(project.forked_from) ?? project.forked_from)
                : null
            }
            previewing={previewing}
          />
        ))}
      </div>
    </div>
  );
}
