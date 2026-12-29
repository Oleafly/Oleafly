import { ChevronsUpDown, FolderDown, FolderInput, Pencil, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { CoverProject } from "@/components/library/FolderCover";
import {
  addWorkspace,
  changeWorkspaceName,
  turnWorkspaceIntoFolder,
  useCanOrganize,
} from "@/components/library/library-organize";
import { DROP_TARGET, SWITCHER_TARGET, workspaceTarget } from "@/components/library/library-drag";
import { WorkspaceShelf } from "@/components/library/WorkspaceShelf";
import { MenuKeys } from "@/components/ui/kbd";
import { MenuRow } from "@/components/ui/menu-row";
import { Popover } from "@/components/ui/popover";
import { RenameField } from "@/components/ui/rename-field";
import { ariaKeyShortcuts } from "@/lib/keyboard";
import { MAX_NAME_CHARS } from "@/lib/library-layout";
import { cn } from "@/lib/utils";
import { useIsDropTarget, useLibraryDragStore } from "@/store/library-drag";
import { useLibraryLayoutStore } from "@/store/library-layout";
import { useLibraryOrganizeStore } from "@/store/library-organize";

export interface WorkspaceInfo {
  id: string;
  name: string;
  projects: number;
  covers: readonly CoverProject[];
  exportable: boolean;
}

const ROW = "gap-3 rounded-lg px-2.5 py-2";
const TARGET = "bg-primary/20 text-foreground";

function WorkspaceRow({
  workspace,
  current,
  keys,
  onOpen,
}: Readonly<{ workspace: WorkspaceInfo; current: boolean; keys: string | null; onOpen: () => void }>) {
  const { t } = useTranslation(["library"]);
  const target = useIsDropTarget(workspaceTarget(workspace.id));
  return (
    <button
      type="button"
      {...{ [DROP_TARGET]: workspaceTarget(workspace.id) }}
      aria-current={current ? "true" : undefined}
      aria-keyshortcuts={ariaKeyShortcuts(keys)}
      onClick={onOpen}
      className={cn(
        "flex w-full items-center text-left transition-colors hover:bg-primary/10 focus-visible:bg-focus focus-visible:text-focus-foreground focus-visible:**:text-focus-foreground",
        ROW,
        target && TARGET,
      )}
    >
      <WorkspaceShelf projects={workspace.covers} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-foreground">{workspace.name}</span>
        <span className="block text-xs text-muted-foreground">
          {t(($) => $.library.organize.projectCount, { count: workspace.projects })}
        </span>
      </span>
      {current ? <span aria-hidden className="me-1 size-2 shrink-0 rounded-full bg-primary" /> : null}
      {!current && keys ? <MenuKeys keys={keys} /> : null}
    </button>
  );
}

export function WorkspaceSwitcher({
  workspaces,
  onOpen,
  onExport,
}: Readonly<{
  workspaces: readonly WorkspaceInfo[];
  onOpen: (workspaceId: string) => void;
  onExport: (workspace: WorkspaceInfo) => void;
}>) {
  const { t } = useTranslation(["library"]);
  const open = useLibraryOrganizeStore((state) => state.switching);
  const setOpen = useLibraryOrganizeStore((state) => state.setSwitching);
  const place = useLibraryLayoutStore((state) => state.place);
  const dragging = useLibraryDragStore((state) => state.keys.size > 0);
  const target = useIsDropTarget(SWITCHER_TARGET);
  const naming = useLibraryOrganizeStore((state) => state.naming);
  const setNaming = useLibraryOrganizeStore((state) => state.nameWorkspace);
  const canChange = useCanOrganize();
  const current = workspaces.find((workspace) => workspace.id === place.workspace) ?? workspaces[0];
  const close = () => setOpen(false);
  const run = (action: () => void) => () => {
    close();
    action();
  };
  const finishNaming = (name: string | null) => {
    const typed = name?.trim();
    if (typed && naming === "new") addWorkspace(typed);
    else if (typed && typed !== current.name) changeWorkspaceName(current.id, typed);
    if (typed) close();
    else setNaming(null);
  };
  const action = (icon: ReactNode, label: string, offered: boolean, onClick: () => void) => (
    <MenuRow
      icon={<span className="flex w-[22px] justify-center [&_svg]:size-4">{icon}</span>}
      label={label}
      disabled={!offered}
      onClick={onClick}
      className={ROW}
    />
  );
  return (
    <div {...{ [DROP_TARGET]: SWITCHER_TARGET }} className="flex min-w-0">
      <Popover
        open={open}
        onOpenChange={(next) => (next ? setOpen(true) : close())}
        closeOnClick={false}
        ariaLabel={t(($) => $.library.organize.workspace.current, { name: current.name })}
        contentAriaLabel={t(($) => $.library.organize.workspace.menu)}
        className="w-72 rounded-xl p-1.5"
        triggerClassName={cn(
          "h-9 min-w-0 gap-2 rounded-lg px-2 [&_svg]:size-3.5",
          dragging && "bg-accent",
          target && TARGET,
        )}
        trigger={
          <>
            <WorkspaceShelf projects={current.covers} />
            <span data-testid="workspace-name" className="truncate text-[0.9375rem] font-medium">
              {current.name}
            </span>
            <ChevronsUpDown aria-hidden className="text-muted-foreground" />
          </>
        }
      >
        <div className="max-h-[50vh] overflow-y-auto">
          {workspaces.map((workspace, index) => (
            <WorkspaceRow
              key={workspace.id}
              workspace={workspace}
              current={workspace.id === current.id}
              keys={index < 9 ? `Mod-${index + 1}` : null}
              onOpen={run(() => onOpen(workspace.id))}
            />
          ))}
        </div>
        <div className="my-1.5 border-t border-border/70" />
        {naming ? (
          <RenameField
            initial={naming === "rename" ? current.name : ""}
            label={t(($) => $.library.organize.workspace.name)}
            maxLength={MAX_NAME_CHARS}
            className="h-9 rounded-lg text-sm"
            onDone={finishNaming}
          />
        ) : (
          <>
            {action(<Plus />, t(($) => $.library.organize.workspace.create), canChange, () => setNaming("new"))}
            {action(<Pencil />, t(($) => $.library.organize.workspace.rename), canChange, () => setNaming("rename"))}
            {action(<FolderDown />, t(($) => $.library.organize.workspace.export), current.exportable, run(() => onExport(current)))}
            {workspaces.length > 1
              ? action(
                  <FolderInput />,
                  t(($) => $.library.organize.workspace.toFolder),
                  canChange,
                  run(() => turnWorkspaceIntoFolder(current.id)),
                )
              : null}
          </>
        )}
      </Popover>
    </div>
  );
}
