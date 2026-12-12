import { sessionModelName } from "@/components/ai/acp/acp-picker-source";
import { type AgentConversationRef, conversationKey } from "@/components/ai/tabs/agent-tabs";
import { i18n } from "@/i18n";
import type { AcpEvent, AcpSession } from "@/lib/acp";
import { formatRelativeTimeFrom } from "@/lib/intl";
import { addDays, startOfDay } from "@/lib/notes-periodic";
import { chatMessageCount, type StoredChat } from "@/store/chats";

interface EntryBase {
  readonly key: string;
  readonly ref: AgentConversationRef;
  readonly updatedAt: number;
}

export type HistoryEntry =
  | (EntryBase & { readonly kind: "builtin"; readonly chat: StoredChat })
  | (EntryBase & { readonly kind: "acp"; readonly session: AcpSession });

const HISTORY_GROUPS = ["today", "yesterday", "week", "older"] as const;

type HistoryGroupId = (typeof HISTORY_GROUPS)[number];

interface HistoryGroup {
  readonly id: HistoryGroupId;
  readonly entries: readonly HistoryEntry[];
}

function chatEntry(chat: StoredChat): HistoryEntry {
  const ref: AgentConversationRef = { kind: "builtin", chatId: chat.id };
  return { kind: "builtin", key: conversationKey(ref), ref, updatedAt: chat.updatedAt, chat };
}

function sessionEntry(session: AcpSession): HistoryEntry {
  const ref: AgentConversationRef = { kind: "acp", sessionId: session.id, agentId: session.agentId };
  return { kind: "acp", key: conversationKey(ref), ref, updatedAt: session.updatedAt, session };
}

export function mergeHistory(
  chats: readonly StoredChat[],
  sessions: readonly AcpSession[],
  oldest: number | null = null,
): HistoryEntry[] {
  return [...chats.map(chatEntry), ...sessions.map(sessionEntry)]
    .filter((entry) => oldest === null || entry.updatedAt >= oldest)
    .sort((a, b) => b.updatedAt - a.updatedAt || a.key.localeCompare(b.key));
}

export function historyGroupOf(at: number, now: number): HistoryGroupId {
  const today = startOfDay(new Date(now));
  if (at >= today.getTime()) return "today";
  if (at >= addDays(today, -1).getTime()) return "yesterday";
  if (at >= addDays(today, -7).getTime()) return "week";
  return "older";
}

export function groupHistory(entries: readonly HistoryEntry[], now: number): HistoryGroup[] {
  const byGroup = new Map<HistoryGroupId, HistoryEntry[]>();
  for (const entry of entries) {
    const id = historyGroupOf(entry.updatedAt, now);
    const list = byGroup.get(id);
    if (list) list.push(entry);
    else byGroup.set(id, [entry]);
  }
  return HISTORY_GROUPS.flatMap((id) => {
    const list = byGroup.get(id);
    return list ? [{ id, entries: list }] : [];
  });
}

export function historyGroupLabel(id: HistoryGroupId): string {
  if (id === "today") return i18n.t(($) => $.ai.history.groups.today);
  if (id === "yesterday") return i18n.t(($) => $.ai.history.groups.yesterday);
  if (id === "week") return i18n.t(($) => $.ai.history.groups.week);
  return i18n.t(($) => $.ai.history.groups.older);
}

export function historyTitle(entry: HistoryEntry): string {
  const title = entry.kind === "builtin" ? entry.chat.title : entry.session.title;
  return title.trim() || i18n.t(($) => $.ai.history.untitled);
}

export function historyDetail(entry: HistoryEntry, agentName: (agentId: string) => string): string {
  if (entry.kind === "builtin") {
    return [
      i18n.t(($) => $.ai.history.builtInRuntime),
      entry.chat.model?.name.trim(),
      i18n.t(($) => $.ai.history.messages, { count: chatMessageCount(entry.chat) }),
    ]
      .filter(Boolean)
      .join(" · ");
  }
  const count = entry.session.messageCount;
  return [
    agentName(entry.session.agentId),
    sessionModelName(entry.session.controls),
    count === undefined ? null : i18n.t(($) => $.ai.history.messages, { count }),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function historyTime(at: number, now: number): string {
  return formatRelativeTimeFrom(at, now, {
    largestUnit: "day",
    dateAfterDays: 7,
    justNow: i18n.t(($) => $.ai.history.relative.justNow),
    format: ({ unit, value: count }) => {
      if (unit === "minute") return i18n.t(($) => $.ai.history.relative.minutes, { count });
      if (unit === "hour") return i18n.t(($) => $.ai.history.relative.hours, { count });
      return i18n.t(($) => $.ai.history.relative.days, { count });
    },
  });
}

function chunkText(content: unknown): string {
  if (!content || typeof content !== "object") return "";
  const { type, text } = content as { type?: unknown; text?: unknown };
  return type === "text" && typeof text === "string" ? text : "";
}

export function sessionText(events: readonly AcpEvent[] | undefined): string {
  let text = "";
  for (const event of events ?? []) {
    if (event.kind === "user_message" && typeof event.data.text === "string") text += `\n${event.data.text}\n`;
    else if (event.kind === "agent_message_chunk") text += chunkText(event.data.content);
  }
  return text.toLowerCase();
}

export function chatMatches(chat: StoredChat, needle: string, contentHits: ReadonlySet<string>): boolean {
  return chat.title.toLowerCase().includes(needle) || contentHits.has(chat.id);
}

export function sessionMatches(session: AcpSession, needle: string, agentName: string, text: string): boolean {
  return (
    session.title.toLowerCase().includes(needle) ||
    session.agentId.toLowerCase().includes(needle) ||
    agentName.toLowerCase().includes(needle) ||
    text.includes(needle)
  );
}
