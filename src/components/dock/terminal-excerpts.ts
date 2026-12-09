import { SquareTerminal } from "lucide-react";
import { i18n } from "@/i18n";
import {
  type ComposerContextItem,
  composerContextBlock,
  registerComposerContextKind,
} from "@/lib/composer-context";
import { sourceHash } from "@/lib/project-intelligence/source";

export const TERMINAL_CONTEXT = "terminal";
export const TERMINAL_EXCERPT_MAX_CHARS = 20_000;
export const TERMINAL_EXCERPT_CUT = "[Earlier output was cut. Only the end of the selection is below.]";

const BLOCK_JOIN = 2;

interface TerminalExcerpt {
  readonly heading: string;
  readonly text: string;
}

const excerpts = new Map<string, TerminalExcerpt>();

export function cleanTerminalSelection(raw: string): string {
  const lines = raw.replaceAll("\r\n", "\n").split("\n");
  let start = 0;
  let end = lines.length;
  while (start < end && !lines[start].trim()) start += 1;
  while (end > start && !lines[end - 1].trim()) end -= 1;
  return lines.slice(start, end).join("\n");
}

export function terminalExcerptHeading(title: string, programTitle: string | null): string {
  const program = programTitle?.trim();
  return program && program !== title ? `Terminal output from ${title} (${program})` : `Terminal output from ${title}`;
}

function blockLength(heading: string, text: string): number {
  const item = { id: "", kind: TERMINAL_CONTEXT, refId: "", label: "" };
  return composerContextBlock([{ refId: "", path: null, heading, text, item }]).length;
}

export function clipTerminalExcerpt(text: string, heading: string, max: number = TERMINAL_EXCERPT_MAX_CHARS): string {
  const room = max - BLOCK_JOIN;
  const length = blockLength(heading, text);
  if (length <= room) return text;
  const budget = Math.max(0, room - (length - text.length) - TERMINAL_EXCERPT_CUT.length - 1);
  const from = text.length - budget;
  const lineEnd = text.indexOf("\n", from - 1);
  const cut = lineEnd >= 0 && lineEnd < text.length - 1 ? lineEnd + 1 : from;
  return `${TERMINAL_EXCERPT_CUT}\n${text.slice(cut)}`;
}

export interface TerminalExcerptSource {
  readonly terminalId: string;
  readonly title: string;
  readonly programTitle: string | null;
  readonly selection: string;
}

export function terminalExcerptItem(source: TerminalExcerptSource): ComposerContextItem | null {
  const text = cleanTerminalSelection(source.selection);
  if (!text.trim()) return null;
  const heading = terminalExcerptHeading(source.title, source.programTitle);
  const refId = sourceHash(`${source.terminalId}\u0000${text}`);
  excerpts.set(refId, { heading, text: clipTerminalExcerpt(text, heading) });
  return {
    id: `${TERMINAL_CONTEXT}:${refId}`,
    kind: TERMINAL_CONTEXT,
    refId,
    label: i18n.t(($) => $.workspace.terminal.excerpt, { title: source.title, count: text.split("\n").length }),
  };
}

export function terminalExcerptText(refId: string): string | null {
  const text = excerpts.get(refId)?.text;
  if (text === undefined) return null;
  const notice = `${TERMINAL_EXCERPT_CUT}\n`;
  return text.startsWith(notice) ? text.slice(notice.length) : text;
}

export function expandTerminalExcerpts(_projectId: string, refIds: readonly string[]) {
  return Promise.resolve(
    refIds.flatMap((refId) => {
      const excerpt = excerpts.get(refId);
      return excerpt ? [{ refId, path: null, heading: excerpt.heading, text: excerpt.text }] : [];
    }),
  );
}

export function forgetTerminalExcerptsForTest(): void {
  excerpts.clear();
}

registerComposerContextKind(TERMINAL_CONTEXT, {
  expand: expandTerminalExcerpts,
  icon: SquareTerminal,
  preview: terminalExcerptText,
});
