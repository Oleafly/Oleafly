import { diffWords } from "@/lib/diff-words";

export type DecoSpan = {
  from: number;
  to: number;
  kind: "del" | "add";
  text?: string;
};

export function buildDecoSpans(original: string, proposed: string, base: number): DecoSpan[] {
  const spans: DecoSpan[] = [];
  let cursor = base;
  for (const t of diffWords(original, proposed)) {
    if (t.kind === "same") {
      cursor += t.text.length;
    } else if (t.kind === "del") {
      spans.push({ from: cursor, to: cursor + t.text.length, kind: "del" });
      cursor += t.text.length;
    } else {
      spans.push({ from: cursor, to: cursor, kind: "add", text: t.text });
    }
  }
  return spans;
}

const LONG_EDIT_LINES = 2;
const LONG_EDIT_CHARS = 240;

function wordCount(text: string): number {
  return text.split(/\s+/u).filter(Boolean).length;
}

export function wordChanges(original: string, proposed: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const part of diffWords(original, proposed)) {
    if (part.kind === "add") added += wordCount(part.text);
    else if (part.kind === "del") removed += wordCount(part.text);
  }
  return { added, removed };
}

export function isLongEdit(original: string, proposed: string): boolean {
  const lines = (text: string) => text.split("\n").length;
  return (
    Math.max(lines(original), lines(proposed)) > LONG_EDIT_LINES ||
    Math.max(original.length, proposed.length) > LONG_EDIT_CHARS
  );
}
