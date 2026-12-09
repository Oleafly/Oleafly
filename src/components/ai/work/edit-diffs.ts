import { commonAffixBounds } from "@/lib/myers-diff";
import type { ChatMessage, ToolDiff } from "@/store/chats";

const CONTEXT_LINES = 3;
const MAX_SIDE_CHARS = 20_000;

function lines(text: string): string[] {
  return text.replace(/\r\n?/g, "\n").split("\n");
}

export function compactToolDiff(path: string, before: string, after: string): ToolDiff {
  const oldLines = lines(before);
  const newLines = lines(after);
  const bounds = commonAffixBounds(oldLines, newLines);
  const start = Math.max(0, bounds.prefix - CONTEXT_LINES);
  const tail = Math.min(oldLines.length - bounds.oldEnd, CONTEXT_LINES);
  const oldText = oldLines.slice(start, bounds.oldEnd + tail).join("\n");
  const newText = newLines.slice(start, bounds.newEnd + tail).join("\n");
  if (oldText.length > MAX_SIDE_CHARS || newText.length > MAX_SIDE_CHARS) {
    return { path, oldText: null, newText: null, truncated: true };
  }
  return { path, oldText, newText };
}

export function withToolDiff(message: ChatMessage, toolId: string, diff: ToolDiff): ChatMessage {
  const calls = message.toolCalls;
  if (!calls?.some((call) => call.id === toolId)) return message;
  return { ...message, toolCalls: calls.map((call) => (call.id === toolId ? { ...call, diffs: [diff] } : call)) };
}
