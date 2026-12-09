import type { ReactElement, ReactNode, Ref } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronDown, ChevronRight, Copy, SquareArrowOutUpRight } from "lucide-react";
import { FilePathMenuItems } from "@/components/files/FilePathMenuItems";
import { GitStatusGlyph } from "@/components/files/git-status-glyph";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { DiffStat } from "@/components/ui/diff-stat";
import { FileChangeName } from "@/components/ui/file-change-row";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { useCopyStatus } from "@/components/ui/use-copy-status";
import type { TurnChange } from "@/lib/agent-turns";
import { useFilesStore } from "@/store/files";

export type DiffSectionFile = Pick<TurnChange, "path" | "change" | "added" | "removed">;

const WINDOWS_DRIVE = /^[A-Za-z]:/;

export function projectRelative(path: string): boolean {
  return !path.startsWith("/") && !path.startsWith("\\") && !WINDOWS_DRIVE.test(path) && !path.split(/[\\/]/).includes("..");
}

export function openProjectFile(projectId: string, path: string): void {
  const files = useFilesStore.getState();
  if (files.projectId !== projectId || !projectRelative(path)) return;
  void files.openFile(path);
}

function headerCounts(added: number | null, removed: number | null): [number | null, number | null] {
  if (added === 0 && removed === 0) return [0, 0];
  return [added === 0 ? null : added, removed === 0 ? null : removed];
}

function CopyPath({ path }: Readonly<{ path: string }>) {
  const { t } = useTranslation(["common", "workspace"]);
  const copy = useCopyStatus();
  let label = t(($) => $.workspace.files.copyPath);
  if (copy.status === "copied") label = t(($) => $.common.actions.copied);
  if (copy.status === "failed") label = t(($) => $.workspace.files.copyPathFailed);
  return (
    <TooltipIconButton label={label} className="size-5 [&_svg]:size-3" onClick={() => void copy.copy(path)}>
      {copy.copied ? <Check aria-hidden className="text-emerald-600 dark:text-emerald-400" /> : <Copy aria-hidden />}
    </TooltipIconButton>
  );
}

function TitleMenu({
  projectId,
  path,
  openable,
  children,
}: Readonly<{ projectId: string; path: string; openable: boolean; children: ReactElement }>) {
  const { t } = useTranslation(["common"]);
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-60" data-testid="diff-file-menu">
        {openable ? (
          <>
            <ContextMenuItem onClick={() => openProjectFile(projectId, path)}>{t(($) => $.common.actions.open)}</ContextMenuItem>
            <ContextMenuSeparator />
          </>
        ) : null}
        <FilePathMenuItems path={path} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

function OpenFile({ projectId, path }: Readonly<{ projectId: string; path: string }>) {
  const { t } = useTranslation(["annotations"]);
  return (
    <TooltipIconButton
      label={t(($) => $.annotations.diff.openFile, { path })}
      className="size-5 [&_svg]:size-3"
      data-testid="diff-file-open"
      onClick={() => openProjectFile(projectId, path)}
    >
      <SquareArrowOutUpRight aria-hidden />
    </TooltipIconButton>
  );
}

export function DiffFileHeader({
  projectId,
  file,
  openable,
  leading = null,
  action = null,
  collapsed,
  bodyId,
  onToggle,
  headerRef,
}: Readonly<{
  projectId: string;
  file: DiffSectionFile;
  openable: boolean;
  leading?: ReactNode;
  action?: ReactNode;
  collapsed: boolean;
  bodyId: string;
  onToggle: () => void;
  headerRef?: Ref<HTMLDivElement>;
}>) {
  const { t } = useTranslation(["annotations"]);
  const [added, removed] = headerCounts(file.added, file.removed);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the toggle button inside is the keyboard control, and a click on the rest of the row only saves the reader aiming at it
    // biome-ignore lint/a11y/useKeyWithClickEvents: the toggle button inside is the keyboard control
    <div
      ref={headerRef}
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest("button, a, [role='menuitem']")) return;
        onToggle();
      }}
      className="group/header sticky top-0 z-10 flex min-h-8 min-w-0 flex-wrap items-center gap-x-1 border-b border-l-2 border-l-transparent bg-background pl-1 pr-2 text-xs transition-colors hover:border-l-primary/50"
    >
      {leading}
      <TitleMenu projectId={projectId} path={file.path} openable={openable}>
        <button
          type="button"
          aria-label={
            collapsed
              ? t(($) => $.annotations.diff.expandFile, { path: file.path })
              : t(($) => $.annotations.diff.collapseFile, { path: file.path })
          }
          aria-expanded={!collapsed}
          aria-controls={bodyId}
          data-tooltip={file.path}
          data-testid="diff-file-toggle"
          onClick={onToggle}
          className="flex h-8 min-w-0 flex-[1_1_8rem] items-center gap-1.5 rounded px-1 text-left transition-colors focus-visible:bg-focus focus-visible:text-focus-foreground"
        >
          {collapsed ? (
            <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          )}
          <GitStatusGlyph change={file.change} />
          <FileChangeName path={file.path} />
        </button>
      </TitleMenu>
      <div data-testid="diff-file-actions" className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1">
        {openable ? <OpenFile projectId={projectId} path={file.path} /> : null}
        <CopyPath path={file.path} />
        {action}
        <DiffStat added={added} removed={removed} className="text-[0.6875rem]" />
      </div>
    </div>
  );
}
