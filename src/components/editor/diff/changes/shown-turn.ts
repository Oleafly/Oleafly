import type { ChatTurnChanges, StoredChat, useChatsStore } from "@/store/chats";

export function shownTurn(changes: ChatTurnChanges | undefined): changes is ChatTurnChanges & { snapshotId: string } {
  return !!changes?.snapshotId && changes.files.length + changes.moreFiles > 0;
}

function chatIn(chats: readonly StoredChat[], chatId: string): StoredChat | undefined {
  return chats.find((chat) => chat.id === chatId);
}

export function storedChat(state: ReturnType<typeof useChatsStore.getState>, chatId: string): StoredChat | undefined {
  return chatIn(state.chats, chatId) ?? Object.values(state.shownByScope).map((shown) => chatIn(shown.chats, chatId)).find(Boolean);
}
