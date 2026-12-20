import {
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { lazy } from "@/lib/preloadable";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { FIRST_GROUP } from "@oleafly/workspace/groups";
import type { GroupNode } from "@oleafly/workspace/layout";
import { Link2, NotebookPen, Sparkles, X } from "lucide-react";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { type StripDock, useStripReorder, type StripItemProps } from "@/components/layout/strip-reorder";
import { PANE_BAR_CLASS, usePaneBar } from "@/components/layout/pane-reorder";
import { useSidebarTogglePane } from "@/components/layout/sidebar-toggle-pane";
import { SidebarCollapseToggle } from "@/components/layout/WorkspaceControls";
import { SIDEWAYS_FADE, type SidewaysScrollActive, useSidewaysScroll } from "@/hooks/use-sideways-scroll";
import { useFilesStore } from "@/store/files";
import { useDiffStore, type DiffSide, type OpenDiff } from "@/store/diff";
import { activeLinkedTab, type LinkedTab, linkedTabsFor, useLinkedTabsStore } from "@/store/linked-tabs";
import { activeNoteTab, editsAsMarkdown, noteTabsFor, useNoteTabsStore } from "@/store/note-tabs";
import { useSettingsStore } from "@/store/settings";
import { isMarkdownFile, noteFileFacts, noteFileStem } from "@/lib/project-notes";
import { logError } from "@/lib/log";
import { basename } from "@/lib/path-utils";
import { cn } from "@/lib/utils";
import { FileTabStatus } from "./FileTabStatus";
import {
  closeAssistantTabs,
  closeEditorTab,
  editorTabKey,
  editorTabs,
  focusLinkedTab,
  reorderEditorTabs,
  type EditorTab,
} from "./editor-tabs";

const DIFF_TAB_SIDE_LABEL = {
  working: "diffWorkingTree",
  staged: "diffIndex",
  disk: "diffOnDisk",
} as const satisfies Record<DiffSide, string>;

const MIDDLE_BUTTON = 1;

const ACTIVE_TAB: SidewaysScrollActive = { selector: "[data-active-tab]", attribute: "data-active-tab" };

const NoteTabIcon = lazy(() => import("@/components/notes/note-tab-icon"), { warm: () => useSettingsStore.getState().notes });

const loadNoteTabMenu = () => import("./note-tab-menu");
const EditorTabMenuItems = lazy(() => import("./editor-tab-menu"), { warm: true });

interface NoteLabel {
  title: string;
  icon?: string;
  color?: string;
}

function useNoteFileLabel(path: string): NoteLabel | null {
  const notesOn = useSettingsStore((s) => s.notes);
  const projectId = useFilesStore((s) => s.projectId);
  const markdown = useNoteTabsStore((s) => editsAsMarkdown(s, projectId, path));
  const facts = useFilesStore(
    useShallow((s) => {
      if (!notesOn || markdown || s.projectKind === "note" || !isMarkdownFile(path)) return null;
      const found = noteFileFacts(s.files[path]?.content);
      return found ? { title: found.title, icon: found.icon, color: found.color } : null;
    }),
  );
  return useMemo(
    () =>
      facts
        ? { title: facts.title ?? noteFileStem(path), icon: facts.icon ?? undefined, color: facts.color ?? undefined }
        : null,
    [facts, path],
  );
}

function NoteTabMark({ icon, color }: Readonly<{ icon?: string; color?: string }>) {
  useEffect(() => {
    loadNoteTabMenu().catch((error: unknown) => logError("load the note tab menu", error));
  }, []);
  return (
    <Suspense fallback={<NotebookPen aria-hidden className="size-3.5 shrink-0" />}>
      <NoteTabIcon icon={icon} color={color} />
    </Suspense>
  );
}

function preventMiddleScroll(event: ReactMouseEvent) {
  if (event.button === MIDDLE_BUTTON) event.preventDefault();
}

function EditorTabMenu({ tab }: Readonly<{ tab: EditorTab }>) {
  return (
    <ContextMenuContent className="w-60" data-testid="editor-tab-menu">
      <Suspense fallback={null}>
        <EditorTabMenuItems tab={tab} />
      </Suspense>
    </ContextMenuContent>
  );
}

interface TabDrag {
  reorderItem: (key: string) => StripItemProps;
  dragging: boolean;
}

function EditorTabItem({
  tab,
  active,
  dragging,
  reorderItem,
  closeLabel,
  onActivate,
  children,
}: Readonly<TabDrag & {
  tab: EditorTab;
  active: boolean;
  closeLabel: string;
  onActivate: () => void;
  children: ReactNode;
}>) {
  const onAuxClick = (event: ReactMouseEvent) => {
    if (event.button !== MIDDLE_BUTTON) return;
    event.preventDefault();
    closeEditorTab(tab);
  };
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild onMouseDown={preventMiddleScroll} onAuxClick={onAuxClick}>
        <div
          {...reorderItem(editorTabKey(tab))}
          data-active-tab={active ? "" : undefined}
          className={cn(
            "group flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs",
            active || dragging
              ? "bg-muted text-foreground"
              : "text-muted-foreground hover:bg-accent"
          )}
        >
          <button
            type="button"
            onClick={onActivate}
            className="flex items-center gap-1.5"
          >
            {children}
          </button>
          <button
            type="button"
            aria-label={closeLabel}
            onClick={(e) => {
              e.stopPropagation();
              closeEditorTab(tab);
            }}
            className="ml-0.5 cursor-pointer rounded p-0.5 hover:bg-accent"
          >
            <X className="size-3" />
          </button>
        </div>
      </ContextMenuTrigger>
      <EditorTabMenu tab={tab} />
    </ContextMenu>
  );
}

function AssistantTabMark() {
  const { t } = useTranslation(["editor"]);
  const label = t(($) => $.editor.shell.assistantTab);
  return (
    <span title={label} data-testid="editor-tab-assistant-mark" className="inline-flex text-primary">
      <Sparkles aria-hidden="true" className="size-3" />
      <span className="sr-only">{label}</span>
    </span>
  );
}

const FileTab = memo(function FileTab({
  path,
  order,
  active,
  assistant,
  closeLabel,
  ...drag
}: Readonly<TabDrag & {
  path: string;
  order: number;
  active: boolean;
  assistant: boolean;
  closeLabel: string;
}>) {
  const tab = useMemo<EditorTab>(() => ({ kind: "file", id: path, order }), [path, order]);
  const note = useNoteFileLabel(path);
  return (
    <EditorTabItem
      {...drag}
      tab={tab}
      active={active}
      closeLabel={closeLabel}
      onActivate={() => useFilesStore.getState().setActive(path)}
    >
      {note ? (
        <>
          <NoteTabMark icon={note.icon} color={note.color} />
          <span data-testid="editor-note-tab-title" className="max-w-48 truncate">
            {note.title}
          </span>
        </>
      ) : (
        basename(path)
      )}
      {assistant ? <AssistantTabMark /> : null}
      <FileTabStatus path={path} />
    </EditorTabItem>
  );
});

const DiffTab = memo(function DiffTab({
  id,
  diff,
  active,
  closeLabel,
  sideLabel,
  ...drag
}: Readonly<TabDrag & {
  id: string;
  diff: OpenDiff;
  active: boolean;
  closeLabel: string;
  sideLabel: string;
}>) {
  const tab = useMemo<EditorTab>(
    () => ({ kind: "diff", id, d: diff, order: diff.order }),
    [id, diff],
  );
  return (
    <EditorTabItem
      {...drag}
      tab={tab}
      active={active}
      closeLabel={closeLabel}
      onActivate={() => useDiffStore.getState().setActiveDiff(id)}
    >
      {basename(diff.path)}
      <span className="text-muted-foreground">{sideLabel}</span>
    </EditorTabItem>
  );
});

const LinkedFileTab = memo(function LinkedFileTab({
  linked,
  active,
  closeLabel,
  ...drag
}: Readonly<TabDrag & { linked: LinkedTab; active: boolean; closeLabel: string }>) {
  const tab = useMemo<EditorTab>(() => ({ kind: "linked", id: linked.id, linked, order: linked.order }), [linked]);
  return (
    <EditorTabItem {...drag} tab={tab} active={active} closeLabel={closeLabel} onActivate={() => focusLinkedTab(linked.id)}>
      <Link2 aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      {basename(linked.relativePath)}
    </EditorTabItem>
  );
});

const PersonalNoteTab = memo(function PersonalNoteTab({
  id,
  order,
  active,
  ...drag
}: Readonly<TabDrag & {
  id: string;
  order: number;
  active: boolean;
}>) {
  const { t } = useTranslation(["common", "editor"]);
  const tab = useMemo<EditorTab>(() => ({ kind: "note", id, order }), [id, order]);
  const title = useFilesStore((s) => s.projects.find((project) => project.id === id)?.name ?? "");
  const look = useNoteTabsStore(
    useShallow((s) => {
      const found = s.tabs.find((entry) => entry.id === id);
      return { icon: found?.icon, color: found?.color };
    }),
  );
  return (
    <EditorTabItem
      {...drag}
      tab={tab}
      active={active}
      closeLabel={t(($) => $.editor.shell.closeFile, { name: title })}
      onActivate={() => useNoteTabsStore.getState().setActive(id)}
    >
      <NoteTabMark icon={look.icon} color={look.color} />
      <span data-testid="editor-personal-note-tab-title" className="max-w-48 truncate">
        {title}
      </span>
    </EditorTabItem>
  );
});

export function EditorTabStrip({
  diffFocused,
  group,
  dock,
  onReorder = reorderEditorTabs,
}: Readonly<{
  diffFocused: boolean;
  group?: GroupNode;
  dock?: () => StripDock | null;
  onReorder?: (keys: string[]) => void;
}>) {
  const { t } = useTranslation(["common", "editor"]);
  const openTabs = useFilesStore((s) => s.openTabs);
  const tabOrder = useFilesStore((s) => s.tabOrder);
  const activePath = useFilesStore((s) => s.activePath);
  const assistantTabs = useFilesStore((s) => s.assistantTabs);
  const projectId = useFilesStore((s) => s.projectId);
  const diffs = useDiffStore((s) => s.diffs);
  const activeKey = useDiffStore((s) => s.activeKey);
  const notesOn = useSettingsStore((s) => s.notes);
  const allNotes = useNoteTabsStore((s) => s.tabs);
  const activeNote = useNoteTabsStore((s) => (notesOn ? activeNoteTab(s, projectId) : null));
  const notes = useMemo(
    () => (notesOn ? noteTabsFor({ tabs: allNotes }, projectId) : []),
    [allNotes, notesOn, projectId],
  );
  const allLinked = useLinkedTabsStore((s) => s.tabs);
  const activeLinked = useLinkedTabsStore((s) => activeLinkedTab(s, projectId)?.id ?? null);
  const linked = useMemo(() => linkedTabsFor({ tabs: allLinked }, projectId), [allLinked, projectId]);
  const all = useMemo(
    () => editorTabs(openTabs, tabOrder, diffs, notes, linked),
    [openTabs, tabOrder, diffs, notes, linked],
  );
  const tabs = useMemo(() => {
    if (!group) return all;
    const byKey = new Map(all.map((tab) => [editorTabKey(tab), tab]));
    return group.views.flatMap((key) => byKey.get(key) ?? []);
  }, [all, group]);
  let front: string | null = null;
  if (group) front = group.active;
  else if (activeNote !== null) front = editorTabKey({ kind: "note", id: activeNote });
  else if (activeLinked !== null) front = editorTabKey({ kind: "linked", id: activeLinked });
  else if (diffFocused && activeKey !== null) front = editorTabKey({ kind: "diff", id: activeKey });
  else if (activePath !== null) front = editorTabKey({ kind: "file", id: activePath });
  const keys = useMemo(() => tabs.map(editorTabKey), [tabs]);
  const reorder = useStripReorder(keys, onReorder, group || tabs.length > 1 ? dock : undefined);
  const [strip, setStrip] = useState<HTMLDivElement | null>(null);
  const stripRef = reorder.strip.ref;
  const attachStrip = useCallback(
    (node: HTMLDivElement | null) => {
      stripRef.current = node;
      setStrip(node);
    },
    [stripRef],
  );
  useSidewaysScroll(strip, ACTIVE_TAB);
  const drag = (tab: EditorTab): TabDrag => ({ reorderItem: reorder.item, dragging: reorder.dragging === editorTabKey(tab) });
  const renderTab = (tab: EditorTab) => {
    const active = editorTabKey(tab) === front;
    if (tab.kind === "file") {
      return (
        <FileTab
          {...drag(tab)}
          key={`f:${tab.id}`}
          path={tab.id}
          order={tab.order}
          active={active}
          assistant={assistantTabs.includes(tab.id)}
          closeLabel={t(($) => $.editor.shell.closeFile, { name: basename(tab.id) })}
        />
      );
    }
    if (tab.kind === "note") {
      return <PersonalNoteTab {...drag(tab)} key={`n:${tab.id}`} id={tab.id} order={tab.order} active={active} />;
    }
    if (tab.kind === "linked") {
      return (
        <LinkedFileTab
          {...drag(tab)}
          key={`l:${tab.id}`}
          linked={tab.linked}
          active={active}
          closeLabel={t(($) => $.editor.shell.closeFile, { name: basename(tab.linked.relativePath) })}
        />
      );
    }
    return (
      <DiffTab
        {...drag(tab)}
        key={`d:${tab.id}`}
        id={tab.id}
        diff={tab.d}
        active={active}
        closeLabel={t(($) => $.editor.shell.closeDiffTab, { name: basename(tab.d.path) })}
        sideLabel={t(($) => $.editor.shell[DIFF_TAB_SIDE_LABEL[tab.d.side]])}
      />
    );
  };

  return (
    <div
      {...reorder.strip}
      ref={attachStrip}
      data-dock-strip={group?.id ?? FIRST_GROUP}
      className={cn("relative flex min-w-0 flex-1 items-center gap-1 overflow-x-auto px-2 no-scrollbar", SIDEWAYS_FADE)}
    >
      {tabs.map((tab) => renderTab(tab))}
      {reorder.indicator}
    </div>
  );
}

export function EditorTabRow({
  toggle,
  actions,
  children,
}: Readonly<{ toggle: boolean; actions: ReactNode; children: ReactNode }>) {
  const paneBar = usePaneBar();
  const togglePane = useSidebarTogglePane();
  return (
    <div {...paneBar} className={cn("flex h-9 shrink-0 items-center border-b", PANE_BAR_CLASS)}>
      {toggle && togglePane === "editor" ? (
        <div className="flex shrink-0 items-center border-r border-border pl-2 pr-1">
          <SidebarCollapseToggle />
        </div>
      ) : null}
      {children}
      {actions ? <div className="flex shrink-0 items-center gap-1 border-l border-border pl-0.5 pr-1">{actions}</div> : null}
    </div>
  );
}

export function CloseAssistantTabsButton() {
  const { t } = useTranslation(["editor"]);
  const count = useFilesStore((s) => s.assistantTabs.length);
  if (count === 0) return null;
  const label = t(($) => $.editor.shell.closeAssistantTabsCount, { count });
  return (
    <Tooltip label={label} side="bottom">
      <button
        type="button"
        aria-label={label}
        data-testid="editor-close-assistant-tabs"
        onClick={closeAssistantTabs}
        className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground"
      >
        <Sparkles className="size-3.5" aria-hidden />
        <span aria-hidden>{count}</span>
        <X className="size-3" aria-hidden />
      </button>
    </Tooltip>
  );
}
