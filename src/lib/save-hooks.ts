import { createEmitter } from "@/lib/emitter";

export const savedByHand = createEmitter<[path: string]>();

export function announceSave(path: string | null, saved: Promise<unknown>): void {
  if (path) saved.then(() => savedByHand.emit(path), () => {});
}
