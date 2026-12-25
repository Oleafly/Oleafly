import { createEmitter } from "@/lib/emitter";

/** Fires when the user saves a file themselves and it has reached the disk. Autosave stays out. */
export const savedByHand = createEmitter<[path: string]>();

/** Announces a save the user asked for once it is done. */
export function announceSave(path: string | null, saved: Promise<unknown>): void {
  if (path) saved.then(() => savedByHand.emit(path), () => {});
}
