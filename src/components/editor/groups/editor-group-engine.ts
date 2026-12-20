import { dockGesture } from "@oleafly/workspace/dock";
import type { Rect } from "@oleafly/workspace/geometry";
import { groupOfView, type DropTarget } from "@oleafly/workspace/layout";
import {
  activateTab,
  addTab,
  closeTab,
  focusedTab,
  focusGroup,
  moveTab,
  parseTabGroups,
  reconcileTabGroups,
  reorderTab,
  resizeGroups,
  soleGroup,
  tabGroups,
  tabsInOrder,
  type TabGroups,
} from "@oleafly/workspace/tab-groups";
import type { StripDock } from "@/components/layout/strip-reorder";
import { groupMinimum, type SplitZone } from "@/components/layout/tab-group-room";
import { readJson, removeKey, writeJson } from "@/lib/local-storage";
import { useDiffStore } from "@/store/diff";
import { useLinkedTabsStore } from "@/store/linked-tabs";
import { editorGroupsStorageKey, selectEditorGroups, useEditorGroups } from "@/store/editor-groups";
import { useFilesStore } from "@/store/files";
import { useNoteTabsStore } from "@/store/note-tabs";
import { useSettingsStore } from "@/store/settings";
import { focusEditorTabKey, frontTabKey } from "../editor-tab-actions";
import { currentEditorTabs, editorTabKey, reorderEditorTabs } from "../editor-tabs";

export const EDITOR_GROUPS_VERSION = 1;

let lastFront: string | null = frontTabKey();
let restoring = false;
let writing = false;

export function openEditorTabKeys(): string[] {
  const notes = useSettingsStore.getState().notes;
  return currentEditorTabs().flatMap((tab) => (tab.kind !== "note" || notes ? [editorTabKey(tab)] : []));
}

export function storedEditorGroups(projectId: string): TabGroups | null {
  return readJson(editorGroupsStorageKey(projectId), null, (value) => {
    if (typeof value !== "object" || value === null) return null;
    const stored = value as Record<string, unknown>;
    return stored.v === EDITOR_GROUPS_VERSION ? parseTabGroups(stored.groups) : null;
  });
}

function commit(projectId: string, next: TabGroups): void {
  const sole = soleGroup(next);
  const groups = sole ? null : next;
  if (groups) writeJson(editorGroupsStorageKey(projectId), { v: EDITOR_GROUPS_VERSION, groups });
  else removeKey(editorGroupsStorageKey(projectId));
  useEditorGroups.setState({ projectId, groups });
  if (sole) reorderEditorTabs(sole.views);
  const want = sole ? sole.active : focusedTab(next);
  if (want !== null && want !== frontTabKey()) {
    writing = true;
    try {
      focusEditorTabKey(want);
    } finally {
      writing = false;
    }
  }
  lastFront = frontTabKey();
}

function renameTab(groups: TabGroups, from: string, to: string): TabGroups {
  const owner = groupOfView(groups.layout, from);
  if (!owner) return groups;
  let next = reorderTab(addTab(focusGroup(groups, owner.id), to), to, owner.views.indexOf(from));
  next = closeTab(next, from);
  if (owner.active !== from && owner.active !== null) next = activateTab(next, owner.active);
  return focusGroup(next, groups.focused);
}

export function syncEditorGroups(): void {
  if (writing) return;
  const files = useFilesStore.getState();
  const state = useEditorGroups.getState();
  if (files.loading || files.projectId !== state.projectId) {
    if (state.groups !== null || state.projectId !== files.projectId) useEditorGroups.setState({ projectId: files.projectId, groups: null });
    lastFront = null;
    return;
  }
  const front = frontTabKey();
  const previous = lastFront;
  lastFront = front;
  const { groups } = state;
  if (!groups || files.projectId === null) return;
  const open = openEditorTabKeys();
  const placed = tabsInOrder(groups);
  const gone = placed.filter((key) => !open.includes(key));
  const added = open.filter((key) => !placed.includes(key));
  const base = gone.length === 1 && added.length === 1 ? renameTab(groups, gone[0], added[0]) : groups;
  const fresh = front !== null && !placed.includes(front);
  const closed = !fresh && previous !== null && previous !== front && !open.includes(previous);
  const next = reconcileTabGroups(base, open, closed ? null : front);
  if (next !== groups) commit(files.projectId, next);
}

function change(edit: (groups: TabGroups) => TabGroups): void {
  const { projectId } = useFilesStore.getState();
  if (projectId === null) return;
  const groups = selectEditorGroups(projectId)(useEditorGroups.getState()) ?? tabGroups(openEditorTabKeys(), frontTabKey());
  const next = edit(groups);
  if (next !== groups) commit(projectId, next);
}

export function dockEditorTab(key: string, target: DropTarget): void {
  change((groups) => moveTab(groups, key, target));
}

export function splitEditorTab(key: string, zone: SplitZone): void {
  change((groups) => {
    const owner = groupOfView(groups.layout, key);
    return owner ? moveTab(groups, key, { groupId: owner.id, zone }) : groups;
  });
}

export function reorderEditorGroupTab(key: string, to: number): void {
  change((groups) => reorderTab(groups, key, to));
}

export function focusEditorGroup(groupId: string): void {
  change((groups) => focusGroup(groups, groupId));
}

export function resizeEditorGroups(splitId: string, weights: number[]): void {
  change((groups) => resizeGroups(groups, splitId, weights));
}

export function editorTabDock(root: HTMLElement, show: (indicator: Rect | null) => void): StripDock {
  return {
    start: (key) => dockGesture(root, key, { minimum: groupMinimum(), show, land: (target) => dockEditorTab(key, target) }),
  };
}

export async function restoreEditorGroups(projectId: string): Promise<void> {
  const stored = storedEditorGroups(projectId);
  if (!stored || restoring) return;
  restoring = true;
  try {
    const present = new Set(useFilesStore.getState().tree.flatMap((entry) => (entry.is_dir ? [] : [entry.path])));
    for (const key of tabsInOrder(stored)) {
      const files = useFilesStore.getState();
      if (files.projectId !== projectId || files.loading) return;
      const path = key.slice(2);
      if (key.startsWith("f:") && present.has(path) && !files.openTabs.includes(path)) await files.openFile(path);
    }
    const files = useFilesStore.getState();
    if (files.projectId !== projectId || files.loading || selectEditorGroups(projectId)(useEditorGroups.getState())) return;
    commit(projectId, reconcileTabGroups(stored, openEditorTabKeys(), null));
  } finally {
    restoring = false;
  }
}

useFilesStore.subscribe((state, previous) => {
  if (
    state.openTabs !== previous.openTabs ||
    state.activePath !== previous.activePath ||
    state.projectId !== previous.projectId ||
    state.loading !== previous.loading
  ) {
    syncEditorGroups();
  }
});
useDiffStore.subscribe((state, previous) => {
  if (state.diffs !== previous.diffs || state.activeKey !== previous.activeKey) syncEditorGroups();
});
useNoteTabsStore.subscribe((state, previous) => {
  if (state.tabs !== previous.tabs || state.active !== previous.active) syncEditorGroups();
});
useLinkedTabsStore.subscribe((state, previous) => {
  if (state.tabs !== previous.tabs || state.active !== previous.active) syncEditorGroups();
});
useSettingsStore.subscribe((state, previous) => {
  if (state.notes !== previous.notes) syncEditorGroups();
});
