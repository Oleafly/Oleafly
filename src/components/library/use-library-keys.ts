import { pressedKey } from "@oleafly/editor/pressed-key";
import { useEffect, useRef } from "react";
import { folderIdOf } from "@/components/library/library-items";
import { startFolderRename, startMoveOf } from "@/components/library/library-organize";
import { LIBRARY_ITEM, LIBRARY_ITEM_LOCKED } from "@/components/library/marquee-selection";
import { isDialogOpen } from "@/components/ui/use-modal-accessibility";
import { inPlainField, ownHistory } from "@/lib/field-history";
import { folderById, folderHome } from "@/lib/library-layout";
import { isMac } from "@/lib/utils";
import { useLibraryDragStore } from "@/store/library-drag";
import { useLibraryLayoutStore } from "@/store/library-layout";
import { useLibrarySelectionStore } from "@/store/library-selection";

const OPEN_LAYER = '[role="dialog"][data-state="open"], [role="alertdialog"], [role="menu"]';
const DIGIT_KEY = /^Digit([1-9])$/;
const NUMBER = /^[1-9]$/;

function covered(): boolean {
  return isDialogOpen() || document.querySelector(OPEN_LAYER) !== null || useLibraryDragStore.getState().keys.size > 0;
}

function focusedItem(): string | null {
  const item = document.activeElement?.closest(`[${LIBRARY_ITEM}]:not([${LIBRARY_ITEM_LOCKED}])`);
  return item?.getAttribute(LIBRARY_ITEM) ?? null;
}

function digitOf({ code, key }: KeyboardEvent): string | undefined {
  return code.startsWith("Numpad") ? NUMBER.exec(key)?.[0] : DIGIT_KEY.exec(code)?.[1];
}

function isPlain(event: KeyboardEvent): boolean {
  return !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.repeat;
}

function workspaceFor(event: KeyboardEvent): string | null {
  const mod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  const digit = mod && !event.altKey && !event.shiftKey ? digitOf(event) : undefined;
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
  if (keys.length > 0) startMoveOf(keys);
  return keys.length > 0;
}

function renameHere(): boolean {
  const { layout, place } = useLibraryLayoutStore.getState();
  const folder = folderById(layout, folderIdOf(focusedItem() ?? "") ?? place.folder);
  if (folder) startFolderRename(folder.id);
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
      if (event.key === "Escape") return event.repeat || stepBack(latest.current.leaveSearch);
      if (event.key === "F2") return isPlain(event) && renameHere();
      const workspace = workspaceFor(event);
      if (workspace !== null) {
        latest.current.openWorkspace(workspace);
        return true;
      }
      return isPlain(event) && pressedKey(event) === "m" && openMove();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || inPlainField(document.activeElement) || covered()) return;
      if (handled(event)) event.preventDefault();
    };
    const release = ownHistory(document.body, (redo) => {
      if (redo || covered() || !useLibraryLayoutStore.getState().undo()) return false;
    });
    window.addEventListener("keydown", onKeyDown);
    return () => {
      release();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [enabled]);
}
