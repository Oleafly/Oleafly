import { useTranslation } from "react-i18next";
import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import { Columns2, Palette, Pencil, Rows2, SquareTerminal, X } from "lucide-react";
import { BOOK_COLOR_OPTIONS, useBookColorLabels } from "@/components/library/Book";
import { PANE_BAR_CLASS, type PaneBarProps } from "@/components/layout/pane-reorder";
import { CheckBadge } from "@/components/ui/check-badge";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Input } from "@/components/ui/input";
import { Tooltip } from "@/components/ui/tooltip";
import { ariaKeyShortcuts } from "@/lib/keyboard";
import { closeTerminals, closeTerminalsAround, type TerminalsAround } from "@/lib/terminal-lifecycle";
import { cn } from "@/lib/utils";
import { useShortcutKey } from "@/store/shortcuts";
import {
  TERMINAL_TITLE_MAX_LENGTH,
  isTerminalColorKey,
  useTerminalsStore,
  type TerminalColor,
  type TerminalColorKey,
  type TerminalTab,
} from "@/store/terminals";
import { terminalPaneId, type TerminalGroup, type TerminalSplit } from "./terminal-groups";
import { TerminalActions } from "./TerminalActions";
import { renameTerminal, setTerminalColor, terminalLabel, terminalTooltip } from "./terminal-titles";
import { CustomColorItem } from "@/components/ui/custom-color-item";

export const TERMINAL_SWATCHES: { key: TerminalColorKey; name: string; hex: string }[] =
  BOOK_COLOR_OPTIONS.flatMap((option) => {
    const key = option.name.toLowerCase();
    return isTerminalColorKey(key) ? [{ key, name: option.name, hex: option.hex }] : [];
  });

function terminalColorHex(color: TerminalColor | null): string | null {
  if (!color) return null;
  if (color.startsWith("#")) return color;
  return TERMINAL_SWATCHES.find((swatch) => swatch.key === color)?.hex ?? null;
}

const SPLIT_ICONS: Readonly<Record<TerminalSplit, typeof Columns2>> = { sideBySide: Columns2, stacked: Rows2 };

const SWATCH_CLASS = "size-2 shrink-0 rounded-full border border-foreground/50";

export function useGroupLabel(): (group: TerminalGroup) => string {
  const { t } = useTranslation(["workspace"]);
  return (group) => {
    const count = group.terminalIds.length;
    return group.direction === "stacked"
      ? t(($) => $.workspace.terminal.group.stackedLabel, { count })
      : t(($) => $.workspace.terminal.group.sideBySideLabel, { count });
  };
}

export function useTitleEditor(tab: TerminalTab | undefined) {
  const { t } = useTranslation(["workspace"]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const settledRef = useRef(false);
  const editing = useTerminalsStore((state) => editingId !== null && state.tabs.some((item) => item.id === editingId));

  useEffect(() => {
    if (!editing) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing]);

  const start = () => {
    if (!tab) return;
    settledRef.current = false;
    setDraft(tab.title);
    setEditingId(tab.id);
  };
  const settle = (save: boolean) => {
    if (settledRef.current) return;
    settledRef.current = true;
    setEditingId(null);
    if (save && editingId) renameTerminal(editingId, draft);
  };
  const input = editing ? (
    <Input
      ref={inputRef}
      aria-label={t(($) => $.workspace.terminal.titleInput)}
      value={draft}
      maxLength={TERMINAL_TITLE_MAX_LENGTH}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== "Escape") return;
        event.preventDefault();
        settle(event.key === "Enter");
      }}
      onBlur={() => settle(true)}
      className="h-5 min-w-0 flex-1 rounded px-1 py-0 text-xs"
    />
  ) : null;
  return { start, input };
}

export function renameOnF2(event: KeyboardEvent<HTMLElement>, start: () => void): boolean {
  if (event.key !== "F2" || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  event.preventDefault();
  start();
  return true;
}

export function TerminalRowMenu({
  tab,
  position,
  count,
  onRename,
  focusBack,
}: Readonly<{
  tab: TerminalTab;
  position: number;
  count: number;
  onRename: () => void;
  focusBack: () => void;
}>) {
  const { t } = useTranslation(["common", "workspace"]);
  const colorLabels = useBookColorLabels();
  const closeKey = useShortcutKey("closeTerminal");
  const active = useTerminalsStore((state) => state.activeId === tab.id);
  const around = (which: TerminalsAround) => () => closeTerminalsAround(tab.id, which);
  const setColor = (color: TerminalColor | null) => setTerminalColor(tab.id, color);
  return (
    <ContextMenuContent
      className="w-44"
      data-testid="dock-terminal-tab-menu"
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        focusBack();
      }}
    >
      <ContextMenuItem data-testid="dock-terminal-menu-rename" onClick={() => window.setTimeout(onRename, 0)}>
        <Pencil className="mr-2 size-4" aria-hidden /> {t(($) => $.common.actions.rename)}
      </ContextMenuItem>
      <ContextMenuSub>
        <ContextMenuSubTrigger data-testid="dock-terminal-menu-color">
          <Palette className="mr-2 size-4" aria-hidden /> {t(($) => $.workspace.terminal.color)}
        </ContextMenuSubTrigger>
        <ContextMenuSubContent className="w-44">
          {TERMINAL_SWATCHES.map((swatch) => (
            <ContextMenuItem key={swatch.key} onClick={() => setColor(swatch.key)}>
              <span aria-hidden className={cn(SWATCH_CLASS, "mr-2 size-3.5")} style={{ backgroundColor: swatch.hex }} />
              {colorLabels[swatch.name] ?? swatch.name}
              {tab.color === swatch.key && <CheckBadge className="ml-auto" />}
            </ContextMenuItem>
          ))}
          <CustomColorItem
            kit={{ Sub: ContextMenuSub, SubTrigger: ContextMenuSubTrigger, SubContent: ContextMenuSubContent }}
            color={terminalColorHex(tab.color) ?? ""}
            custom={tab.color?.startsWith("#") ?? false}
            label={t(($) => $.workspace.terminal.customColor)}
            onPick={(hex) => setColor(hex as TerminalColor)}
          />
          <ContextMenuSeparator />
          <ContextMenuItem onClick={() => setColor(null)}>
            <span aria-hidden className={cn(SWATCH_CLASS, "mr-2 size-3.5 bg-transparent")} />
            {t(($) => $.common.state.none)}
            {!tab.color && <CheckBadge className="ml-auto" />}
          </ContextMenuItem>
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuSeparator />
      <ContextMenuSub>
        <ContextMenuSubTrigger data-testid="dock-terminal-menu-close-menu">
          <X className="mr-2 size-4" aria-hidden /> {t(($) => $.common.actions.close)}
        </ContextMenuSubTrigger>
        <ContextMenuSubContent className="w-52">
          <ContextMenuItem
            data-testid="dock-terminal-menu-close"
            keys={active ? closeKey : undefined}
            onClick={() => void closeTerminals([tab.id])}
          >
            {t(($) => $.workspace.terminal.closeCurrent)}
          </ContextMenuItem>
          <ContextMenuItem data-testid="dock-terminal-menu-close-others" disabled={count < 2} onClick={around("others")}>
            {t(($) => $.workspace.terminal.closeOthers)}
          </ContextMenuItem>
          <ContextMenuItem data-testid="dock-terminal-menu-close-above" disabled={position === 0} onClick={around("above")}>
            {t(($) => $.workspace.terminal.closeAbove)}
          </ContextMenuItem>
          <ContextMenuItem
            data-testid="dock-terminal-menu-close-below"
            disabled={position >= count - 1}
            onClick={around("below")}
          >
            {t(($) => $.workspace.terminal.closeBelow)}
          </ContextMenuItem>
        </ContextMenuSubContent>
      </ContextMenuSub>
    </ContextMenuContent>
  );
}

export function TerminalSwatch({ color }: Readonly<{ color: TerminalColor | null }>) {
  const hex = terminalColorHex(color);
  if (!hex) return null;
  return (
    <span
      aria-hidden
      data-testid="dock-terminal-tab-color"
      data-color={color}
      className={SWATCH_CLASS}
      style={{ backgroundColor: hex }}
    />
  );
}

export function TerminalBellDot() {
  const { t } = useTranslation(["workspace"]);
  return (
    <svg
      role="img"
      viewBox="0 0 6 6"
      aria-label={t(($) => $.workspace.terminal.activity)}
      data-testid="dock-terminal-tab-bell"
      className="size-1.5 shrink-0 text-primary"
    >
      <circle cx="3" cy="3" r="3" fill="currentColor" />
    </svg>
  );
}

export function TerminalTabButton({
  tab,
  active,
  tabbable,
  describedBy,
  buttonRef,
  onKeyDown,
  onFocus,
  onDoubleClick,
  className,
  children,
}: Readonly<{
  tab: TerminalTab;
  active: boolean;
  tabbable: boolean;
  describedBy?: string;
  buttonRef?: (element: HTMLButtonElement | null) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onFocus?: () => void;
  onDoubleClick: () => void;
  className?: string;
  children: ReactNode;
}>) {
  return (
    <Tooltip label={terminalTooltip(tab)} side="bottom" role="none" className="min-w-0 flex-1">
      <button
        ref={buttonRef}
        type="button"
        role="tab"
        aria-selected={active}
        aria-controls={terminalPaneId(tab.id)}
        aria-describedby={describedBy}
        tabIndex={tabbable ? 0 : -1}
        data-testid="dock-terminal-tab"
        data-active={active ? "true" : "false"}
        data-session-index={tab.index}
        data-color={tab.color ?? "none"}
        onClick={() => useTerminalsStore.getState().activateTerminal(tab.id)}
        onDoubleClick={onDoubleClick}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-1.5 rounded-sm text-left focus-visible:bg-focus focus-visible:text-focus-foreground",
          className,
        )}
      >
        {children}
      </button>
    </Tooltip>
  );
}

interface ListEntry {
  readonly tab: TerminalTab;
  readonly position: number;
  readonly group: TerminalGroup;
}

function TerminalListRow({
  entry,
  count,
  active,
  tabbable,
  describedBy,
  register,
  onRowKey,
  onFocusRow,
}: Readonly<{
  entry: ListEntry;
  count: number;
  active: boolean;
  tabbable: boolean;
  describedBy?: string;
  register: (id: string, element: HTMLButtonElement | null) => void;
  onRowKey: (event: KeyboardEvent<HTMLButtonElement>, id: string) => void;
  onFocusRow: (id: string) => void;
}>) {
  const { t } = useTranslation(["common", "workspace"]);
  const { tab } = entry;
  const closeKey = useShortcutKey("closeTerminal");
  const editor = useTitleEditor(tab);
  const rowRef = useRef<HTMLButtonElement | null>(null);
  const hex = terminalColorHex(tab.color);
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          role="presentation"
          className={cn(
            "group/row flex h-6 shrink-0 items-center gap-0.5 rounded-md pl-1.5 pr-1 text-xs transition-colors",
            active ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
          )}
        >
          <Tooltip label={t(($) => $.common.actions.close)} keys={active ? closeKey : undefined} side="bottom">
            <button
              type="button"
              tabIndex={tabbable ? 0 : -1}
              aria-label={t(($) => $.workspace.terminal.closeTab, { title: terminalLabel(tab) })}
              aria-keyshortcuts={active ? ariaKeyShortcuts(closeKey) : undefined}
              onClick={() => void closeTerminals([tab.id])}
              className="group/close inline-flex size-4 shrink-0 items-center justify-center rounded transition-colors hover:bg-muted focus-visible:bg-focus focus-visible:text-focus-foreground"
            >
              <SquareTerminal
                aria-hidden
                data-testid="dock-terminal-tab-icon"
                className="size-3 group-hover/row:hidden group-focus-visible/close:hidden"
                style={hex ? { color: hex } : undefined}
              />
              <X aria-hidden className="hidden size-3 group-hover/row:block group-focus-visible/close:block" />
            </button>
          </Tooltip>
          {editor.input ?? (
            <TerminalTabButton
              tab={tab}
              active={active}
              tabbable={tabbable}
              describedBy={describedBy}
              buttonRef={(element) => {
                rowRef.current = element;
                register(tab.id, element);
              }}
              onKeyDown={(event) => {
                if (!renameOnF2(event, editor.start)) onRowKey(event, tab.id);
              }}
              onFocus={() => onFocusRow(tab.id)}
              onDoubleClick={editor.start}
              className="pr-2"
            >
              <span className="truncate">{terminalLabel(tab)}</span>
            </TerminalTabButton>
          )}
          {tab.bell && <TerminalBellDot />}
        </div>
      </ContextMenuTrigger>
      <TerminalRowMenu
        tab={tab}
        position={entry.position}
        count={count}
        onRename={editor.start}
        focusBack={() => rowRef.current?.focus()}
      />
    </ContextMenu>
  );
}

function GroupHeading({
  group,
  holdsActive,
  descriptionId,
}: Readonly<{ group: TerminalGroup; holdsActive: boolean; descriptionId: string }>) {
  const { t } = useTranslation(["workspace"]);
  const label = useGroupLabel();
  const Icon = SPLIT_ICONS[group.direction];
  return (
    <div
      role="presentation"
      data-testid="dock-terminal-group"
      className={cn(
        "flex h-5.5 shrink-0 items-center gap-1 px-1.5 text-[0.6875rem]",
        holdsActive ? "text-foreground" : "text-muted-foreground",
      )}
    >
      <Icon aria-hidden className="size-3 shrink-0" />
      <span aria-hidden className="min-w-0 flex-1 truncate">
        {t(($) => $.workspace.terminal.group[group.direction])}
      </span>
      <span aria-hidden className="text-[0.625rem] tabular-nums text-muted-foreground/70">
        {group.terminalIds.length}
      </span>
      <span id={descriptionId} hidden>
        {label(group)}
      </span>
    </div>
  );
}

const NAVIGATION_KEYS: Readonly<Record<string, (index: number, count: number) => number>> = {
  ArrowDown: (index, count) => (index + 1) % count,
  ArrowUp: (index, count) => (index - 1 + count) % count,
  Home: () => 0,
  End: (_index, count) => count - 1,
};

export function TerminalList({
  groups,
  activeId,
  paneBar,
  badge,
}: Readonly<{
  groups: readonly TerminalGroup[];
  activeId: string | null;
  paneBar: PaneBarProps;
  badge: ReactNode;
}>) {
  const { t } = useTranslation(["workspace"]);
  const tabs = useTerminalsStore((state) => state.tabs);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const rows = useRef(new Map<string, HTMLButtonElement>());
  const byId = new Map(tabs.map((tab) => [tab.id, tab]));
  const entries: ListEntry[] = [];
  for (const group of groups) {
    for (const id of group.terminalIds) {
      const tab = byId.get(id);
      if (tab) entries.push({ tab, position: entries.length, group });
    }
  }
  const order = entries.map((entry) => entry.tab.id);
  const stop = focusedId !== null && order.includes(focusedId) ? focusedId : activeId;
  const register = (id: string, element: HTMLButtonElement | null) => {
    if (element) rows.current.set(id, element);
    else rows.current.delete(id);
  };
  const onRowKey = (event: KeyboardEvent<HTMLButtonElement>, id: string) => {
    const move = NAVIGATION_KEYS[event.key];
    if (!move || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    rows.current.get(order[move(order.indexOf(id), order.length)])?.focus();
  };
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocusedId(null);
  };
  return (
    <div
      {...paneBar}
      data-testid="dock-terminal-list"
      className={cn(
        "m-1.5 flex w-36 shrink-0 flex-col overflow-hidden rounded-md border border-border/70 bg-muted/10",
        PANE_BAR_CLASS,
      )}
    >
      <div className="flex h-6 shrink-0 items-center pl-1 pr-0.5">
        <TerminalActions withClose={false} lead={badge} />
      </div>
      <div
        role="tablist"
        aria-orientation="vertical"
        aria-label={t(($) => $.workspace.terminal.tabs)}
        data-testid="dock-terminal-tabs"
        onBlur={onBlur}
        className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-1"
      >
        {groups.map((group) => {
          const descriptionId = `terminal-group-${group.id}`;
          const split = group.terminalIds.length > 1;
          return (
            <div key={group.id} role="presentation" className="flex flex-col gap-0.5">
              {split && (
                <GroupHeading
                  group={group}
                  holdsActive={activeId !== null && group.terminalIds.includes(activeId)}
                  descriptionId={descriptionId}
                />
              )}
              {entries
                .filter((entry) => entry.group === group)
                .map((entry) => (
                  <TerminalListRow
                    key={entry.tab.id}
                    entry={entry}
                    count={entries.length}
                    active={entry.tab.id === activeId}
                    tabbable={entry.tab.id === stop}
                    describedBy={split ? descriptionId : undefined}
                    register={register}
                    onRowKey={onRowKey}
                    onFocusRow={setFocusedId}
                  />
                ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
