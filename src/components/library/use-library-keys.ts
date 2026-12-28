import { pressedKey } from "@oleafly/editor/pressed-key";
import { useEffect, useRef } from "react";
import { folderIdOf } from "@/components/library/library-items";
import { LIBRARY_ITEM } from "@/components/library/marquee-selection";
import { isDialogOpen } from "@/components/ui/use-modal-accessibility";
import { inPlainField, ownHistory } from "@/lib/field-history";
import { folderById, folderHome } from "@/lib/library-layout";
import { isMac } from "@/lib/utils";
import { useLibraryLayoutStore } from "@/store/library-layout";
import { useLibraryOrganizeStore } from "@/store/library-organize";
import { useLibrarySelectionStore } from "@/store/library-selection";

const OPEN_LAYER = '[role="dialog"][data-state="open"], [role="alertdialog"], [role="menu"]';
const DIGIT = /^(?:Digit|Numpad)([1-9])$/;

function covered(): boolean {
  return isDialogOpen() || document.querySelector(OPEN_LAYER) !== null;
}

function focusedItem(): string | null {
  return document.activeElement?.closest(`[${LIBRARY_ITEM}]`)?.getAttribute(LIBRARY_ITEM) ?? null;
}

function workspaceFor(event: KeyboardEvent): string | null {
  const mod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  const digit = mod && !event.altKey && !event.shiftKey ? DIGIT.exec(event.code)?.[1] : undefined;
  const { workspaces } = useLibraryLayoutStore.getState().layout;
  return digit === undefined ? null : (workspaces[Number(digit) - 1]?.id ?? null);
}

function stepBack(leaveSearch: (() => void) | null): boolean {
  const selection = useLibrarySelectionStore.getState();
  if (selection.ids.size > 0) {
    selection.clear();
    return true;
  }
  if (leaveSearch) {
    leaveSearch();
    return true;
  }
  const { layout, place, open } = useLibraryLayoutStore.getState();
  const folder = folderById(layout, place.folder);
  if (folder) open(folderHome(folder));
  return folder !== undefined;
}

function openMove(): boolean {
  const { ids } = useLibrarySelectionStore.getState();
  const focused = focusedItem();
  const keys = ids.size > 0 || focused === null ? [...ids] : [focused];
  if (keys.length > 0) useLibraryOrganizeStore.getState().move(keys);
  return keys.length > 0;
}

function renameHere(): boolean {
  const { layout, place } = useLibraryLayoutStore.getState();
  const folder = folderById(layout, folderIdOf(focusedItem() ?? "") ?? place.folder);
  if (folder) useLibraryOrganizeStore.getState().rename(folder.id);
  return folder !== undefined;
}

export function useLibraryKeys({
  enabled,
  leaveSearch,
  openWorkspace,
}: Readonly<{ enabled: boolean; leaveSearch: (() => void) | null; openWorkspace: (id: string) => void }>): void {
  const latest = useRef({ leaveSearch, openWorkspace });
  latest.current = { leaveSearch, openWorkspace };
  useEffect(() => {
    if (!enabled) return;
    const handled = (event: KeyboardEvent): boolean => {
      if (event.key === "Escape") return stepBack(latest.current.leaveSearch);
      if (event.key === "F2") return renameHere();
      const workspace = workspaceFor(event);
      if (workspace !== null) {
        latest.current.openWorkspace(workspace);
        return true;
      }
      const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
      return plain && !event.repeat && pressedKey(event) === "m" && openMove();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || inPlainField(document.activeElement) || covered()) return;
      if (handled(event)) event.preventDefault();
    };
    const release = ownHistory(document.body, (redo) => {
      if (!redo && !covered()) useLibraryLayoutStore.getState().undo();
    });
    window.addEventListener("keydown", onKeyDown);
    return () => {
      release();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [enabled]);
}
