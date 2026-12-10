import { OUTPUT_LIMIT_MARKER, STEP_LIMIT_MARKER, STOPPED_MARKER, TOKEN_LIMIT_MARKER } from "@/lib/chat-markers";
import type { ChatMessage, InterimTextRun } from "@/store/chats";

const MARKERS: ReadonlySet<string> = new Set([STOPPED_MARKER, STEP_LIMIT_MARKER, TOKEN_LIMIT_MARKER, OUTPUT_LIMIT_MARKER]);

export function withTextMark(message: ChatMessage, beforeTool: number): ChatMessage {
  const marks = message.textMarks ?? [];
  const content = message.content ?? "";
  if (!content.slice(marks.at(-1)?.end ?? 0).trim()) return message;
  return { ...message, textMarks: [...marks, { end: content.length, beforeTool }] };
}

function textRuns(message: ChatMessage): InterimTextRun[] {
  const { content } = message;
  const tools = message.toolCalls?.length ?? 0;
  const runs: InterimTextRun[] = [];
  let from = 0;
  const marks = [...(message.textMarks ?? []), { end: content.length, beforeTool: tools }];
  marks.forEach((mark, index) => {
    const end = Math.min(Math.max(mark.end, from), content.length);
    const text = content.slice(from, end).trim();
    from = end;
    if (text) runs.push({ id: `text:${index}`, text, beforeTool: Math.min(mark.beforeTool, tools) });
  });
  return runs;
}

export function messageInOrder(message: ChatMessage): ChatMessage {
  if (!message.textMarks?.length) return message;
  const runs = textRuns(message);
  const marker = runs.length > 1 && MARKERS.has(runs.at(-1)?.text ?? "") ? runs.pop() : undefined;
  const answer = runs.pop();
  if (!answer) return message;
  const tools = message.toolCalls?.length ?? 0;
  return {
    ...message,
    content: marker ? `${answer.text}\n\n${marker.text}` : answer.text,
    ...(runs.length > 0 ? { interimText: runs } : {}),
    ...(tools > answer.beforeTool ? { answerBeforeTool: answer.beforeTool } : {}),
  };
}
