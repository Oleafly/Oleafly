import { useSyncExternalStore } from "react";

export type ChatStorageNotice = "quota" | "saveFailed";

export type ChatStorageNotices = Readonly<Record<ChatStorageNotice, boolean>>;

const EVENTS: Readonly<Record<ChatStorageNotice, string>> = {
  quota: "oleafly:chats-quota-exceeded",
  saveFailed: "oleafly:chat-save-failed",
};
const KINDS: readonly ChatStorageNotice[] = ["quota", "saveFailed"];
const NONE: ChatStorageNotices = { quota: false, saveFailed: false };

let raised = NONE;
const listeners = new Set<() => void>();

function change(kind: ChatStorageNotice, on: boolean): void {
  if (raised[kind] === on) return;
  raised = { ...raised, [kind]: on };
  for (const listener of [...listeners]) listener();
}

const HANDLERS: Readonly<Record<ChatStorageNotice, () => void>> = {
  quota: () => change("quota", true),
  saveFailed: () => change("saveFailed", true),
};

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) for (const kind of KINDS) window.addEventListener(EVENTS[kind], HANDLERS[kind]);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    for (const kind of KINDS) window.removeEventListener(EVENTS[kind], HANDLERS[kind]);
    raised = NONE;
  };
}

export function useChatStorageNotices(): ChatStorageNotices {
  return useSyncExternalStore(subscribe, () => raised, () => NONE);
}

export function dismissChatStorageNotice(kind: ChatStorageNotice): void {
  change(kind, false);
}
