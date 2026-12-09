import { SKILL_LEAD } from "@/lib/composer-tokens";
import { carriesFiles } from "@/lib/external-drop-guard";
import { carriesTreePath } from "@/lib/tree-drag";
import { isLinux } from "@/lib/utils";
import type { SlashItem } from "./types";

export const COMPOSER_MIN_REM = 4.25;
export const COMPOSER_DEFAULT_HEIGHT = 68;
export const COMPOSER_MAX_PANEL_SHARE = 0.6;
const COMPOSER_GROW_MAX_REM = 13;
export const COMPOSER_KEY_STEP = 20;

const FROST = "backdrop-blur-lg backdrop-saturate-[1.08]";
const FILLS = {
  raised: [
    "bg-surface-raised",
    `bg-surface-raised/80 ${FROST} supports-[not(backdrop-filter:blur(0))]:bg-surface-raised [@media(prefers-reduced-transparency:reduce)]:bg-surface-raised`,
  ],
} as const;

export function composerSurface(fill: keyof typeof FILLS): string {
  const [solid, frosted] = FILLS[fill];
  return isLinux ? solid : frosted;
}

export function clampComposerHeight(height: number, panelHeight: number, rootFontPx = 16): number {
  const min = Math.round(COMPOSER_MIN_REM * rootFontPx);
  const max = Math.max(min, Math.round(panelHeight * COMPOSER_MAX_PANEL_SHARE));
  const value = Number.isFinite(height) ? height : COMPOSER_DEFAULT_HEIGHT;
  return Math.round(Math.min(max, Math.max(min, value)));
}

export function composerGrowMax(resting: number, rootFontPx = 16): number {
  return Math.max(resting, Math.round(COMPOSER_GROW_MAX_REM * rootFontPx));
}

export function composerIsEmpty(value: string, attachments: readonly unknown[], context: readonly unknown[]): boolean {
  return value.trim() === "" && attachments.length === 0 && context.length === 0;
}

export type ComposerKeyAction = "submit" | "queue" | "block" | "historyPrev" | "historyNext" | "default";

interface ComposerKeyState {
  key: string;
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  busy: boolean;
  canQueue: boolean;
  canSubmit: boolean;
  empty: boolean;
  recalling: boolean;
  caretOnFirstLine?: boolean;
  caretOnLastLine?: boolean;
}

function enterAction(state: Pick<ComposerKeyState, "shiftKey" | "busy" | "canQueue" | "canSubmit">): ComposerKeyAction {
  if (state.shiftKey) return "default";
  if (state.busy) return state.canQueue ? "queue" : "block";
  return state.canSubmit ? "submit" : "block";
}

export function composerKeyAction(state: ComposerKeyState): ComposerKeyAction {
  if (state.key === "Enter") return enterAction(state);
  const modified = Boolean(state.shiftKey || state.altKey || state.ctrlKey || state.metaKey);
  if (state.key === "ArrowUp" && !modified && (state.empty || state.recalling)) {
    return state.caretOnFirstLine === false ? "default" : "historyPrev";
  }
  if (state.key === "ArrowDown" && !modified && state.recalling) {
    return state.caretOnLastLine === false ? "default" : "historyNext";
  }
  return "default";
}

export function caretLines(
  value: string,
  selectionStart: number,
  selectionEnd: number,
): { onFirstLine: boolean; onLastLine: boolean } {
  return {
    onFirstLine: !value.slice(0, selectionStart).includes("\n"),
    onLastLine: !value.slice(selectionEnd).includes("\n"),
  };
}

export function historyStep(
  history: readonly string[],
  index: number | null,
  direction: "prev" | "next",
): { index: number | null; value: string } | null {
  if (history.length === 0) return null;
  if (direction === "prev") {
    if (index === null) {
      const last = history.length - 1;
      return { index: last, value: history[last] };
    }
    if (index <= 0) return null;
    return { index: index - 1, value: history[index - 1] };
  }
  if (index === null) return null;
  if (index >= history.length - 1) return { index: null, value: "" };
  return { index: index + 1, value: history[index + 1] };
}

export function isSlashCommandInput(value: string): boolean {
  return value.startsWith("/") && !value.includes("\n");
}

export function slashCommandQuery(value: string): string {
  return isSlashCommandInput(value) ? value.slice(1).trim() : "";
}

function slashCommandOf(item: Pick<SlashItem, "command" | "insertText">): string | undefined {
  if (item.command !== undefined) return item.command;
  const token = item.insertText?.trim() ?? "";
  return token.startsWith("/") && token.length > 1 ? token.slice(1) : undefined;
}

export function slashMenuQuery(
  value: string,
  items: readonly Pick<SlashItem, "command" | "insertText">[],
  dismissedFor: string | null,
): string | null {
  if (!isSlashCommandInput(value) || value === dismissedFor) return null;
  const typed = value.slice(1);
  const known = items.some((item) => {
    const command = slashCommandOf(item);
    return command !== undefined && typed.startsWith(command) && /^\s/.test(typed.slice(command.length));
  });
  if (known) return null;
  return slashCommandQuery(value);
}

const SKILL_WORD = /^\p{Sc}([\p{L}\p{N}_-]*)$/u;
const MONEY = /^\d+(?:[kmbt]|e\d+)?$/iu;
const WHITESPACE = /\s/u;

function skillQuery(word: string): string | null {
  const match = SKILL_WORD.exec(word);
  return match && !MONEY.test(match[1]) ? match[1] : null;
}

function insideCode(value: string, index: number): boolean {
  const before = value.slice(0, index);
  if ((before.match(/^[^\S\n\r\u2028\u2029]*```/gmu)?.length ?? 0) % 2 === 1) return true;
  const line = before.slice(before.lastIndexOf("\n") + 1);
  return (line.match(/`+/gu)?.length ?? 0) % 2 === 1;
}

export interface SkillToken {
  readonly start: number;
  readonly end: number;
  readonly query: string;
}

export function skillTokenAt(value: string, caret: number): SkillToken | null {
  const at = Math.max(0, Math.min(caret, value.length));
  let start = at;
  while (start > 0 && !WHITESPACE.test(value.charAt(start - 1))) start -= 1;
  const query = skillQuery(value.slice(start, at));
  if (query === null || insideCode(value, start)) return null;
  let end = at;
  while (end < value.length && !WHITESPACE.test(value.charAt(end))) end += 1;
  return { start, end, query };
}

function withTrigger(token: string, trigger: string): string {
  return SKILL_LEAD.test(trigger) && token.startsWith("/") ? `${trigger}${token.slice(1)}` : token;
}

function withoutLeadingToken(body: string, tokens: readonly string[]): { body: string; cut: number } {
  const token = tokens
    .map((known) => withTrigger(known, body.charAt(0)))
    .find((known) => body === known || (body.startsWith(known) && WHITESPACE.test(body.charAt(known.length))));
  if (!token) return { body, cut: 0 };
  const cut = token.length + (body.charAt(token.length) === " " ? 1 : 0);
  return { body: body.slice(cut), cut };
}

export function placeSkill(
  value: string,
  token: Pick<SkillToken, "start" | "end">,
  insertText: string,
  leadingTokens: readonly string[],
): { value: string; caret: number } {
  const raw = insertText.trim();
  const text = withTrigger(raw, value.charAt(token.start));
  const before = value.slice(0, token.start);
  const rest = value.slice(token.end).replace(/^ /u, "");
  if (!raw.startsWith("/")) {
    const placed = text ? `${text} ` : "";
    return { value: before + placed + rest, caret: before.length + placed.length };
  }
  const joined = before + rest;
  const lead = joined.length - joined.trimStart().length;
  const { body, cut } = withoutLeadingToken(joined.slice(lead), leadingTokens);
  return { value: `${text} ${body}`, caret: text.length + 1 + before.length - lead - cut };
}

const STRAIGHT_QUOTE: Readonly<Record<string, string>> = {
  "“": '"',
  "”": '"',
  "‘": "'",
  "’": "'",
};

export function straightTypedQuotes(previous: string, next: string, typed: string | null): string {
  if (typed !== '"' && typed !== "'") return next;
  let start = 0;
  while (start < previous.length && start < next.length && previous[start] === next[start]) start += 1;
  let end = 0;
  while (
    end < previous.length - start &&
    end < next.length - start &&
    previous[previous.length - 1 - end] === next[next.length - 1 - end]
  ) {
    end += 1;
  }
  const changed = next.slice(start, next.length - end);
  const straight = changed.replace(/[“”‘’]/gu, (quote) => (STRAIGHT_QUOTE[quote] === typed ? typed : quote));
  return straight === changed ? next : next.slice(0, start) + straight + next.slice(next.length - end);
}

export function isSubsequence(haystack: string, needle: string): boolean {
  let cursor = 0;
  for (const character of needle) {
    cursor = haystack.indexOf(character, cursor);
    if (cursor < 0) return false;
    cursor += 1;
  }
  return true;
}

export function cutMiddle(text: string, max: number, keepEnd: number): string {
  const characters = [...text];
  if (characters.length <= max) return text;
  const tail = Math.min(keepEnd, max - 2);
  return `${characters.slice(0, max - tail - 1).join("")}…${characters.slice(characters.length - tail).join("")}`;
}

export type ComposerDropKind = "files" | "native" | "tree";

export function composerDropKind(
  transfer: DataTransfer | null | undefined,
  linux: boolean = isLinux,
): ComposerDropKind | null {
  if (!transfer) return null;
  if (carriesTreePath(transfer)) return "tree";
  if (carriesFiles(transfer)) return "files";
  const types = new Set(transfer.types ?? []);
  if (linux && types.has("text/uri-list") && !types.has("text/plain")) return "native";
  return null;
}

export function dropEffectFor(effectAllowed: string | undefined): "copy" | "move" | "link" | "none" {
  switch (effectAllowed) {
    case undefined:
    case "copy":
    case "copyLink":
    case "copyMove":
    case "all":
    case "uninitialized":
      return "copy";
    case "move":
    case "linkMove":
      return "move";
    case "link":
      return "link";
    default:
      return "none";
  }
}

export function pastedFiles(data: Pick<DataTransfer, "types" | "files"> | null | undefined): File[] {
  if (!data) return [];
  const types = Array.from(data.types ?? []);
  if (types.includes("text/plain")) return [];
  return Array.from(data.files ?? []);
}
