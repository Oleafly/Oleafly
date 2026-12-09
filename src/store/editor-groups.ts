import type { TabGroups } from "@oleafly/workspace/tab-groups";
import { create } from "zustand";
import { readString } from "@/lib/local-storage";

interface EditorGroupsState {
  readonly projectId: string | null;
  readonly groups: TabGroups | null;
}

export const useEditorGroups = create<EditorGroupsState>()(() => ({ projectId: null, groups: null }));

export function editorGroupsStorageKey(projectId: string): string {
  return `oleafly.editor.groups.${projectId}`;
}

export function hasStoredEditorGroups(projectId: string): boolean {
  return readString(editorGroupsStorageKey(projectId)) !== null;
}

export function selectEditorGroups(projectId: string | null) {
  return (state: EditorGroupsState): TabGroups | null => (state.projectId === projectId ? state.groups : null);
}
