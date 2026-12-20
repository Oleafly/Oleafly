import { Columns2, Rows2 } from "lucide-react";
import { Suspense, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { FilePathMenuItems } from "@/components/files/FilePathMenuItems";
import { type SplitZone, useSplitChoices } from "@/components/layout/tab-group-room";
import { ContextMenuItem, ContextMenuSeparator } from "@/components/ui/context-menu";
import { DropdownMenuItemText } from "@/components/ui/dropdown-menu";
import { MENU_ICON } from "@/components/ui/toolbar-overflow";
import { logError } from "@/lib/log";
import { lazy } from "@/lib/preloadable";
import { isMarkdownFile, noteFileFacts } from "@/lib/project-notes";
import { useDiffStore } from "@/store/diff";
import { selectEditorGroups, useEditorGroups } from "@/store/editor-groups";
import { useFilesStore } from "@/store/files";
import { linkedTabsFor, useLinkedTabsStore } from "@/store/linked-tabs";
import { noteTabsFor, useNoteTabsStore } from "@/store/note-tabs";
import { useSettingsStore } from "@/store/settings";
import { type CloseScope, closeEditorTabsAround, tabGroupOf } from "./editor-tab-actions";
import { closeAssistantTabs, closeEditorTab, type EditorTab, editorTabKey, editorTabs } from "./editor-tabs";
import { loadEditorGroups } from "./groups/load-editor-groups";

const NoteTabMenuItems = lazy(() => import("./note-tab-menu"), { warm: () => useSettingsStore.getState().notes });

interface ScopeItem {
  scope: CloseScope;
  label: string;
  disabled: boolean;
}

function useNoteTabMenu(tab: EditorTab): boolean {
  const notesOn = useSettingsStore((s) => s.notes);
  return useFilesStore(
    (s) =>
      tab.kind === "note" ||
      (tab.kind === "file" &&
        notesOn &&
        s.projectKind !== "note" &&
        isMarkdownFile(tab.id) &&
        noteFileFacts(s.files[tab.id]?.content) !== null),
  );
}

function useEditorTabPlacement(tab: EditorTab): { position: number; total: number } {
  const openTabs = useFilesStore((s) => s.openTabs);
  const tabOrder = useFilesStore((s) => s.tabOrder);
  const projectId = useFilesStore((s) => s.projectId);
  const diffs = useDiffStore((s) => s.diffs);
  const allNotes = useNoteTabsStore((s) => s.tabs);
  const allLinked = useLinkedTabsStore((s) => s.tabs);
  const groups = useEditorGroups(selectEditorGroups(projectId));
  return useMemo(() => {
    const key = editorTabKey(tab);
    const all = editorTabs(
      openTabs,
      tabOrder,
      diffs,
      noteTabsFor({ tabs: allNotes }, projectId),
      linkedTabsFor({ tabs: allLinked }, projectId),
    );
    const tabs = tabGroupOf(all, key, groups);
    return { position: tabs.findIndex((entry) => editorTabKey(entry) === key), total: tabs.length };
  }, [allLinked, allNotes, diffs, groups, openTabs, projectId, tab, tabOrder]);
}

function SplitItems({ tabKey }: Readonly<{ tabKey: string }>) {
  const { t } = useTranslation(["editor"]);
  const choices = useSplitChoices(tabKey);
  const split = (zone: SplitZone) => {
    loadEditorGroups()
      .then((groups) => groups.splitEditorTab(tabKey, zone))
      .catch((error: unknown) => logError("split the editor group", error));
  };
  if (!choices) return null;
  return (
    <>
      <ContextMenuSeparator />
      <ContextMenuItem
        data-testid="editor-tab-split-right"
        className="gap-2"
        disabled={choices.right.disabled}
        onClick={() => split("right")}
      >
        <Columns2 className={MENU_ICON} />
        <DropdownMenuItemText label={t(($) => $.editor.shell.splitRight)} detail={choices.right.reason} />
      </ContextMenuItem>
      <ContextMenuItem
        data-testid="editor-tab-split-down"
        className="gap-2"
        disabled={choices.bottom.disabled}
        onClick={() => split("bottom")}
      >
        <Rows2 className={MENU_ICON} />
        <DropdownMenuItemText label={t(($) => $.editor.shell.splitDown)} detail={choices.bottom.reason} />
      </ContextMenuItem>
    </>
  );
}

export default function EditorTabMenuItems({ tab }: Readonly<{ tab: EditorTab }>) {
  const { t } = useTranslation(["common", "editor"]);
  const assistantCount = useFilesStore((s) => s.assistantTabs.length);
  const { position, total } = useEditorTabPlacement(tab);
  const noteMenu = useNoteTabMenu(tab);
  const items: ScopeItem[] = [
    { scope: "others", label: t(($) => $.editor.shell.closeOthers), disabled: total < 2 },
    { scope: "left", label: t(($) => $.editor.shell.closeLeft), disabled: position === 0 },
    { scope: "right", label: t(($) => $.editor.shell.closeRight), disabled: position >= total - 1 },
    { scope: "all", label: t(($) => $.editor.shell.closeAll), disabled: false },
  ];
  return (
    <>
      {noteMenu ? (
        <Suspense fallback={null}>
          <NoteTabMenuItems tab={tab} />
        </Suspense>
      ) : null}
      <ContextMenuItem data-testid="editor-tab-menu-close" onClick={() => closeEditorTab(tab)}>
        {t(($) => $.common.actions.close)}
      </ContextMenuItem>
      {items.map((item) => (
        <ContextMenuItem
          key={item.scope}
          data-testid={`editor-tab-menu-close-${item.scope}`}
          disabled={item.disabled}
          onClick={() => closeEditorTabsAround(editorTabKey(tab), item.scope)}
        >
          {item.label}
        </ContextMenuItem>
      ))}
      <SplitItems tabKey={editorTabKey(tab)} />
      {tab.kind === "file" && (
        <>
          <ContextMenuSeparator />
          <FilePathMenuItems path={tab.id} />
        </>
      )}
      <ContextMenuSeparator />
      <ContextMenuItem
        data-testid="editor-tab-menu-close-assistant"
        disabled={assistantCount === 0}
        onClick={closeAssistantTabs}
      >
        {t(($) => $.editor.shell.closeAssistantTabs)}
      </ContextMenuItem>
    </>
  );
}
