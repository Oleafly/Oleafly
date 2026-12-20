import { activeDiff, diffKey, useDiffStore, type OpenDiff } from "@/store/diff";
import { useFilesStore } from "@/store/files";
import { activeLinkedTab, type LinkedTab, linkedTabsFor, useLinkedTabsStore } from "@/store/linked-tabs";
import { activeNoteTab, clearActiveNoteTab, noteTabsFor, useNoteTabsStore, type NoteTab } from "@/store/note-tabs";
import { useSettingsStore } from "@/store/settings";
import { nextTabSeq } from "@/store/tab-order";

export type EditorTab =
  | { kind: "file"; id: string; order: number }
  | { kind: "diff"; id: string; d: OpenDiff; order: number }
  | { kind: "note"; id: string; order: number }
  | { kind: "linked"; id: string; linked: LinkedTab; order: number };

const TAB_KEY_PREFIX: Record<EditorTab["kind"], string> = { file: "f", diff: "d", note: "n", linked: "l" };

export function editorTabs(
  openTabs: readonly string[],
  tabOrder: Readonly<Record<string, number>>,
  diffs: readonly OpenDiff[],
  notes: readonly NoteTab[] = [],
  linked: readonly LinkedTab[] = [],
): EditorTab[] {
  const fileTabs: EditorTab[] = openTabs.map((path) => ({
    kind: "file",
    id: path,
    order: tabOrder[path] ?? 0,
  }));
  const diffTabs: EditorTab[] = diffs.map((d) => ({
    kind: "diff",
    id: diffKey(d),
    d,
    order: d.order,
  }));
  const noteTabs: EditorTab[] = notes.map((note) => ({ kind: "note", id: note.id, order: note.order }));
  const linkedTabs: EditorTab[] = linked.map((tab) => ({ kind: "linked", id: tab.id, linked: tab, order: tab.order }));
  return [...fileTabs, ...diffTabs, ...noteTabs, ...linkedTabs].sort((a, b) => a.order - b.order);
}

export function openLinkedFile(rootId: string, relativePath: string): void {
  const { projectId } = useFilesStore.getState();
  if (!projectId) return;
  useDiffStore.getState().clearActiveDiff();
  clearActiveNoteTab();
  useLinkedTabsStore.getState().open(projectId, rootId, relativePath);
}

export function focusLinkedTab(id: string): void {
  useDiffStore.getState().clearActiveDiff();
  clearActiveNoteTab();
  useLinkedTabsStore.getState().setActive(id);
}

export function frontFilePath(): string | null {
  const { activePath, projectId } = useFilesStore.getState();
  if (useSettingsStore.getState().notes && activeNoteTab(useNoteTabsStore.getState(), projectId) !== null) return null;
  if (activeLinkedTab(useLinkedTabsStore.getState(), projectId) !== null) return null;
  return activeDiff(useDiffStore.getState())?.path ?? activePath;
}

export function editorTabKey(tab: Pick<EditorTab, "kind" | "id">): string {
  return `${TAB_KEY_PREFIX[tab.kind]}:${tab.id}`;
}

export function reorderEditorTabs(keys: readonly string[]): void {
  const sequence = new Map(keys.map((key) => [key, nextTabSeq()]));
  const orderOf = (kind: EditorTab["kind"], id: string) => sequence.get(editorTabKey({ kind, id }));
  useFilesStore.setState((s) => ({
    tabOrder: { ...s.tabOrder, ...Object.fromEntries(s.openTabs.map((path) => [path, orderOf("file", path) ?? s.tabOrder[path] ?? 0])) },
  }));
  useDiffStore.setState((s) => ({ diffs: s.diffs.map((d) => ({ ...d, order: orderOf("diff", diffKey(d)) ?? d.order })) }));
  useNoteTabsStore.setState((s) => ({ tabs: s.tabs.map((tab) => ({ ...tab, order: orderOf("note", tab.id) ?? tab.order })) }));
  useLinkedTabsStore.setState((s) => ({ tabs: s.tabs.map((tab) => ({ ...tab, order: orderOf("linked", tab.id) ?? tab.order })) }));
}

export function currentEditorTabs(): EditorTab[] {
  const { openTabs = [], tabOrder = {}, projectId = null } = useFilesStore.getState();
  const { diffs = [] } = useDiffStore.getState();
  return editorTabs(
    openTabs,
    tabOrder,
    diffs,
    noteTabsFor(useNoteTabsStore.getState(), projectId),
    linkedTabsFor(useLinkedTabsStore.getState(), projectId),
  );
}

export function closeEditorTab(tab: EditorTab): void {
  if (tab.kind === "file") useFilesStore.getState().closeTab(tab.id);
  else if (tab.kind === "diff") useDiffStore.getState().closeDiff(tab.id);
  else if (tab.kind === "linked") useLinkedTabsStore.getState().close(tab.id);
  else useNoteTabsStore.getState().close(tab.id);
}

export function closeEditorTabs(tabs: readonly EditorTab[]): void {
  const paths = tabs.flatMap((tab) => (tab.kind === "file" ? [tab.id] : []));
  const keys = tabs.flatMap((tab) => (tab.kind === "diff" ? [tab.id] : []));
  const notes = tabs.flatMap((tab) => (tab.kind === "note" ? [tab.id] : []));
  const linked = tabs.flatMap((tab) => (tab.kind === "linked" ? [tab.id] : []));
  if (notes.length > 0) useNoteTabsStore.getState().closeMany(notes);
  if (linked.length > 0) useLinkedTabsStore.getState().closeMany(linked);
  if (keys.length > 0) useDiffStore.getState().closeDiffs(keys);
  if (paths.length > 0) useFilesStore.getState().closeTabs(paths);
}

export function closeAllEditorTabs(): void {
  closeEditorTabs(currentEditorTabs());
}

export function openAssistantTabs(): string[] {
  const { openTabs = [], assistantTabs = [] } = useFilesStore.getState();
  return assistantTabs.filter((path) => openTabs.includes(path));
}

export function closeAssistantTabs(): void {
  useFilesStore.getState().closeTabs(openAssistantTabs());
}
