import { groupsOf } from "@oleafly/workspace/groups";
import type { TabGroups } from "@oleafly/workspace/tab-groups";
import { activeDiff, diffKey, useDiffStore } from "@/store/diff";
import { selectEditorGroups, useEditorGroups } from "@/store/editor-groups";
import { useFilesStore } from "@/store/files";
import { activeLinkedTab, useLinkedTabsStore } from "@/store/linked-tabs";
import { activeNoteTab, useNoteTabsStore } from "@/store/note-tabs";
import { closeEditorTabs, currentEditorTabs, type EditorTab, editorTabKey, focusLinkedTab } from "./editor-tabs";

export type CloseScope = "others" | "left" | "right" | "all";

const IN_SCOPE: Record<CloseScope, (position: number, anchor: number) => boolean> = {
  others: (position, anchor) => position !== anchor,
  left: (position, anchor) => position < anchor,
  right: (position, anchor) => position > anchor,
  all: () => true,
};

const TAB_KIND: Readonly<Record<string, EditorTab["kind"]>> = { f: "file", d: "diff", n: "note", l: "linked" };

export function frontTabKey(): string | null {
  const { activePath, projectId } = useFilesStore.getState();
  const note = activeNoteTab(useNoteTabsStore.getState(), projectId);
  if (note !== null) return editorTabKey({ kind: "note", id: note });
  const linked = activeLinkedTab(useLinkedTabsStore.getState(), projectId);
  if (linked) return editorTabKey({ kind: "linked", id: linked.id });
  const diff = activeDiff(useDiffStore.getState());
  if (diff) return editorTabKey({ kind: "diff", id: diffKey(diff) });
  return activePath === null ? null : editorTabKey({ kind: "file", id: activePath });
}

export function closeFrontEditorTab(): void {
  const key = frontTabKey();
  const tab = key === null ? undefined : currentEditorTabs().find((entry) => editorTabKey(entry) === key);
  if (tab) closeEditorTabs([tab]);
}

function focusEditorTab(tab: Pick<EditorTab, "kind" | "id">): void {
  if (tab.kind === "file") useFilesStore.getState().setActive(tab.id);
  else if (tab.kind === "diff") useDiffStore.getState().setActiveDiff(tab.id);
  else if (tab.kind === "linked") focusLinkedTab(tab.id);
  else useNoteTabsStore.getState().setActive(tab.id);
}

export function focusEditorTabKey(key: string): void {
  const kind = TAB_KIND[key.charAt(0)];
  if (kind) focusEditorTab({ kind, id: key.slice(2) });
}

export function tabGroupOf(tabs: readonly EditorTab[], key: string, groups: TabGroups | null): readonly EditorTab[] {
  const views = groups ? groupsOf(groups.layout.root).find((group) => group.views.includes(key))?.views : undefined;
  if (!views) return tabs;
  const byKey = new Map(tabs.map((tab) => [editorTabKey(tab), tab]));
  return views.flatMap((view) => byKey.get(view) ?? []);
}

/** Shows the tab after or before the one in front, going round at the ends of its group. */
export function stepEditorTab(step: 1 | -1): void {
  const front = frontTabKey();
  if (front === null) return;
  const groups = selectEditorGroups(useFilesStore.getState().projectId)(useEditorGroups.getState());
  const tabs = tabGroupOf(currentEditorTabs(), front, groups);
  const index = tabs.findIndex((tab) => editorTabKey(tab) === front);
  if (index >= 0 && tabs.length > 1) focusEditorTab(tabs[(index + step + tabs.length) % tabs.length]);
}

export function tabsToClose(
  tabs: readonly EditorTab[],
  anchorKey: string,
  scope: CloseScope,
): EditorTab[] {
  const anchor = tabs.findIndex((tab) => editorTabKey(tab) === anchorKey);
  if (anchor < 0) return [];
  const inScope = IN_SCOPE[scope];
  return tabs.filter((_, position) => inScope(position, anchor));
}

export function closeEditorTabsAround(anchorKey: string, scope: CloseScope): void {
  const groups = selectEditorGroups(useFilesStore.getState().projectId)(useEditorGroups.getState());
  const tabs = tabGroupOf(currentEditorTabs(), anchorKey, groups);
  const anchor = tabs.find((tab) => editorTabKey(tab) === anchorKey);
  if (!anchor) return;
  const closing = tabsToClose(tabs, anchorKey, scope);
  const front = frontTabKey();
  const refocus = !closing.includes(anchor) && closing.some((tab) => editorTabKey(tab) === front);
  closeEditorTabs(closing);
  if (refocus) focusEditorTab(anchor);
}
