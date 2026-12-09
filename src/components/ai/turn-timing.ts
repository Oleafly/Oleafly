import type { ChatMessage, TurnRunStatus, TurnTiming } from "@/store/chats";
import { STOPPED_MARKER } from "@/lib/chat-markers";

function stamp(value: number | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function promptBefore(messages: readonly ChatMessage[], index: number): ChatMessage | undefined {
  for (let at = Math.min(index, messages.length) - 1; at >= 0; at--) {
    if (messages[at].role === "user") return messages[at];
  }
  return undefined;
}

function statusOf(msg: ChatMessage | undefined, live: boolean): TurnRunStatus {
  if (msg?.content.trimEnd().endsWith(STOPPED_MARKER)) return "stopped";
  if (msg?.failed) return "failed";
  return live ? "running" : "done";
}

export function turnTiming(messages: readonly ChatMessage[], index: number, live: boolean): TurnTiming {
  const msg = messages[index];
  const prompt = promptBefore(messages, index);
  const startedAt = stamp(prompt?.createdAt);
  const next = messages[index + 1];
  const ender = next?.role === "user" && next.steered ? next : msg;
  const endedAt = live ? null : stamp(ender?.createdAt);
  const timing: TurnTiming = { startedAt, status: statusOf(msg, live) };
  if (endedAt !== null) timing.endedAt = endedAt;
  if (startedAt !== null && endedAt !== null && endedAt > startedAt) timing.workMs = endedAt - startedAt;
  if (prompt?.steered) timing.continued = true;
  return timing;
}
