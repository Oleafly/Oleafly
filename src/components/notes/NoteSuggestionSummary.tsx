import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { FileDiff } from "lucide-react";
import { useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DiffStat } from "@/components/ui/diff-stat";
import { useCopyStatus } from "@/components/ui/use-copy-status";
import { createEmitter } from "@/lib/emitter";
import { openNoteEditor, waitForNoteEditor } from "@/lib/open-note-editors";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import type { ChatMessage, ToolEntry } from "@/store/chats";
import { NoteDockContext } from "./NoteDock";
import { agentBusy, replyEdits, turnReplyText } from "./note-acp";
import { editsStat, planNoteEdits } from "./note-assistant-tools";
import type { NoteEdit } from "./note-edits";
import { noteEditorLink, type NoteEditorLink } from "./note-pending-suggestions";
import { hasPending, isReviewNavigation, moveReview, reviewSummary } from "./note-suggestions";

interface SuggestionTotals {
  readonly placed: number;
  readonly added: number;
  readonly removed: number;
  readonly unplaced: number;
}

export interface SuggestionOutcome {
  readonly accepted: number;
  readonly total: number;
}

interface RememberedSuggestions {
  readonly noteId: string;
  readonly edits: readonly NoteEdit[];
  readonly unplaced: number;
  readonly missed?: readonly NoteEdit[];
  readonly outcome?: SuggestionOutcome;
}

interface TurnSuggestions {
  readonly totals: SuggestionTotals;
  readonly batches: readonly string[];
}

const PROPOSE_TOOL = "propose_note_edits";
const REVIEW_ACCEPT = '[data-note-review] button[aria-keyshortcuts~="Control+Enter"]';
const MAX_REMEMBERED = 200;
const remembered = new Map<string, RememberedSuggestions>();
const rememberedChanged = createEmitter();
let rememberedVersion = 0;

function changed(): void {
  rememberedVersion += 1;
  rememberedChanged.emit();
}

export function agentTurnKey(sessionId: string, turnId: string): string {
  return `${sessionId}:${turnId}`;
}

export function rememberSuggestions(key: string, suggestions: RememberedSuggestions): void {
  remembered.delete(key);
  remembered.set(key, suggestions);
  for (const oldest of remembered.keys()) {
    if (remembered.size <= MAX_REMEMBERED) break;
    remembered.delete(oldest);
  }
  changed();
}

export function forgetSuggestionsForTest(): void {
  remembered.clear();
  changed();
}

type Found = readonly RememberedSuggestions[] | null;

function lookup(keys: readonly string[]): Found {
  if (keys.length === 0) return null;
  const found = keys.map((key) => remembered.get(key));
  return found.every((entry) => entry !== undefined) ? found : null;
}

function sameEntries(left: Found, right: Found): boolean {
  if (left === right) return true;
  return left !== null && right !== null && left.length === right.length && left.every((entry, index) => entry === right[index]);
}

function useRemembered(keys: readonly string[]): Found {
  const joined = keys.join("\n");
  const snapshot = useMemo(() => {
    const wanted = joined ? joined.split("\n") : [];
    let seen = -1;
    let value: Found = null;
    return () => {
      if (seen === rememberedVersion) return value;
      seen = rememberedVersion;
      const next = lookup(wanted);
      if (!sameEntries(value, next)) value = next;
      return value;
    };
  }, [joined]);
  return useSyncExternalStore(rememberedChanged.subscribe, snapshot);
}

function settledOutcome(found: Found): SuggestionOutcome | null {
  let accepted = 0;
  let total = 0;
  for (const entry of found ?? []) {
    if (!entry.outcome) return null;
    accepted += entry.outcome.accepted;
    total += entry.outcome.total;
  }
  return found ? { accepted, total } : null;
}

function flat(text: string): string {
  return text.replaceAll(/\s+/gu, " ").trim();
}

function landed(edit: NoteEdit, note: string): boolean {
  const before = flat(edit.find);
  const after = flat(edit.replace);
  if (!after) return before !== "" && !note.includes(before);
  if (!note.includes(after)) return false;
  return !before || after.includes(before) || !note.includes(before);
}

export function suggestionOutcome(edits: readonly NoteEdit[], source: string): SuggestionOutcome {
  const note = flat(source);
  return { accepted: edits.filter((edit) => landed(edit, note)).length, total: edits.length };
}

export function suggestReplyEdits(
  noteId: string,
  key: string,
  edits: readonly NoteEdit[],
  link: NoteEditorLink | null,
  had: readonly NoteEdit[] = [],
): void {
  const rest = edits.filter((edit) => !had.includes(edit));
  const valid = link ? planNoteEdits(link.readSource(), rest).valid : [];
  if (valid.length > 0) link?.propose(valid);
  const missed = rest.filter((edit) => !valid.includes(edit));
  const settled = had.length > 0 && valid.length === 0 && link?.pending() === 0;
  rememberSuggestions(key, {
    noteId,
    edits: [...had, ...valid],
    unplaced: missed.length,
    missed,
    outcome: settled ? { accepted: had.length, total: had.length } : undefined,
  });
}

function bringBack(noteId: string, key: string, edits: readonly NoteEdit[], viewOnly: boolean): void {
  const link = viewOnly ? null : noteEditorLink(noteId);
  const note = link ? flat(link.readSource()) : null;
  suggestReplyEdits(noteId, key, edits, link, note === null ? [] : edits.filter((edit) => landed(edit, note)));
}

function unsettled(noteId: string): string[] {
  const keys: string[] = [];
  for (const [key, entry] of remembered) if (entry.noteId === noteId && !entry.outcome) keys.push(key);
  return keys;
}

export function watchSuggestionOutcomes(noteId: string, editor: Editor): () => void {
  const armed = new Set<string>();
  let settledLast: readonly string[] = [];
  let pending = false;
  let armedAt = -1;
  const reopen = () => {
    for (const key of settledLast) {
      const entry = remembered.get(key);
      if (entry?.outcome) remembered.set(key, { ...entry, outcome: undefined });
    }
    settledLast = [];
    changed();
  };
  const settle = () => {
    const source = noteEditorLink(noteId)?.readSource();
    if (source === undefined) return;
    for (const key of armed) {
      const entry = remembered.get(key);
      if (entry && !entry.outcome) remembered.set(key, { ...entry, outcome: suggestionOutcome(entry.edits, source) });
    }
    settledLast = [...armed];
    armed.clear();
    changed();
  };
  const check = (event?: { transaction?: Transaction }) => {
    if (editor.isDestroyed) return;
    const was = pending;
    pending = hasPending(editor, "agent");
    if (!pending) {
      if (armed.size > 0) settle();
      return;
    }
    if (!was && event?.transaction && isReviewNavigation(event.transaction) && settledLast.length > 0) reopen();
    if (armedAt === rememberedVersion) return;
    armedAt = rememberedVersion;
    for (const key of unsettled(noteId)) armed.add(key);
  };
  check();
  editor.on("transaction", check);
  const stop = rememberedChanged.subscribe(() => check());
  return () => {
    stop();
    editor.off("transaction", check);
  };
}

function record(text: string | undefined): Record<string, unknown> | null {
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function proposal(call: ToolEntry): (SuggestionTotals & { batch: string | null }) | null {
  if (call.name !== PROPOSE_TOOL || call.status === "running") return null;
  const output = record(call.output);
  if (output?.success !== true) {
    return { placed: 0, added: 0, removed: 0, unplaced: count(record(call.input)?.edits), batch: null };
  }
  return {
    placed: count(output.placed),
    added: count(output.added),
    removed: count(output.removed),
    unplaced: Array.isArray(output.skipped) ? output.skipped.length : 0,
    batch: typeof output.batch === "string" ? output.batch : null,
  };
}

export function turnSuggestions(message: Pick<ChatMessage, "toolCalls">): TurnSuggestions | null {
  const proposals = (message.toolCalls ?? []).flatMap((call) => proposal(call) ?? []);
  const last = proposals.at(-1);
  if (!last) return null;
  const totals = {
    placed: proposals.reduce((sum, entry) => sum + entry.placed, 0),
    added: proposals.reduce((sum, entry) => sum + entry.added, 0),
    removed: proposals.reduce((sum, entry) => sum + entry.removed, 0),
    unplaced: last.unplaced,
  };
  if (totals.placed === 0 && totals.unplaced === 0) return null;
  return { totals, batches: proposals.flatMap((entry) => (entry.batch && entry.placed > 0 ? [entry.batch] : [])) };
}

export function onNoteEditor(noteId: string, attach: (editor: Editor) => () => void): () => void {
  const controller = new AbortController();
  let detach = () => {};
  void waitForNoteEditor(noteId, controller.signal).then((open) => {
    if (open && !controller.signal.aborted) detach = attach(open.editor);
  });
  return () => {
    controller.abort();
    detach();
  };
}

function agentPending(editor: Editor | undefined): boolean {
  return editor !== undefined && !editor.isDestroyed && hasPending(editor, "agent");
}

function useAgentPending(noteId: string): boolean {
  const [pending, setPending] = useState(() => agentPending(openNoteEditor(noteId)?.editor));
  useEffect(
    () =>
      onNoteEditor(noteId, (editor) => {
        const check = () => setPending(agentPending(editor));
        check();
        editor.on("transaction", check);
        return () => editor.off("transaction", check);
      }),
    [noteId],
  );
  return pending;
}

function reviewNoteSuggestions(noteId: string): void {
  const open = openNoteEditor(noteId);
  if (!open || open.editor.isDestroyed) return;
  moveReview(open.editor, -reviewSummary(open.editor).index);
  requestAnimationFrame(() => {
    open.root?.querySelector<HTMLElement>(REVIEW_ACCEPT)?.focus({ preventScroll: true });
  });
}

function OutcomeBadge({ outcome }: Readonly<{ outcome: SuggestionOutcome }>) {
  const { t } = useTranslation(["notes"]);
  if (outcome.accepted === outcome.total) {
    return (
      <Badge variant="success" size="sm" data-suggestion-outcome="accepted">
        {t(($) => $.notes.assistant.suggestionsAccepted)}
      </Badge>
    );
  }
  if (outcome.accepted === 0) {
    return (
      <Badge variant="muted" size="sm" data-suggestion-outcome="rejected">
        {t(($) => $.notes.assistant.suggestionsRejected)}
      </Badge>
    );
  }
  return (
    <Badge variant="muted" size="sm" data-suggestion-outcome="partial">
      {t(($) => $.notes.assistant.suggestionsSettled, { accepted: outcome.accepted, total: outcome.total })}
    </Badge>
  );
}

export function NoteSuggestionSummary({
  noteId,
  totals,
  outcome,
  missed = [],
  onReview,
}: Readonly<{
  noteId: string;
  totals: SuggestionTotals;
  outcome: SuggestionOutcome | null;
  missed?: readonly NoteEdit[];
  onReview?: () => void;
}>) {
  const { t } = useTranslation(["common", "notes"]);
  const pending = useAgentPending(noteId);
  const { copied, copy } = useCopyStatus();
  if (totals.placed === 0 && totals.unplaced === 0) return null;
  return (
    <div data-suggestion-summary className="mx-1 mt-1.5 min-w-0 space-y-1">
      {totals.placed > 0 && (
        <div className="flex h-8 min-w-0 items-center gap-1.5 rounded-md border bg-muted/40 pl-2.5 pr-1 text-xs text-muted-foreground">
          <FileDiff aria-hidden className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate font-medium text-foreground">
            {t(($) => $.notes.assistant.suggested, { count: totals.placed })}
          </span>
          <DiffStat added={totals.added} removed={totals.removed} className="text-[0.6875rem]" />
          <span aria-hidden className="flex-1" />
          {outcome && <OutcomeBadge outcome={outcome} />}
          {!outcome && (pending || onReview) && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => {
                onReview?.();
                reviewNoteSuggestions(noteId);
              }}
            >
              {t(($) => $.notes.assistant.reviewSuggestions)}
            </Button>
          )}
        </div>
      )}
      {totals.unplaced > 0 && (
        <div className="flex min-w-0 items-center gap-1.5 px-1 text-[0.6875rem] text-muted-foreground">
          <p className="min-w-0">{t(($) => $.notes.assistant.suggestionsUnplaced, { count: totals.unplaced })}</p>
          {missed.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => void copy(missed.map((edit) => edit.replace || edit.find).join("\n\n"))}
            >
              {copied ? t(($) => $.common.actions.copied) : t(($) => $.common.actions.copy)}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function ChatTurnSuggestions({ turn }: Readonly<{ turn: TurnSuggestions }>) {
  const noteId = useContext(NoteDockContext)?.noteId;
  const found = useRemembered(turn.batches);
  const outcome = useMemo(() => settledOutcome(found), [found]);
  return noteId ? <NoteSuggestionSummary noteId={noteId} totals={turn.totals} outcome={outcome} /> : null;
}

export function AgentTurnSuggestions({
  noteId,
  slot,
  turnId,
}: Readonly<{ noteId: string; slot: string; turnId: string }>) {
  const sessionId = useAcpSessionsStore((state) => state.activeByProject[slot] ?? null);
  const keys = useMemo(() => (sessionId ? [agentTurnKey(sessionId, turnId)] : []), [sessionId, turnId]);
  const known = useRemembered(keys)?.[0];
  const busy = useAcpSessionsStore((state) => sessionId !== null && agentBusy(state, sessionId));
  const viewOnly = useContext(NoteDockContext)?.viewOnly ?? false;
  const edits = useMemo(() => {
    void busy;
    if (known) return known.edits;
    const events = sessionId ? (useAcpSessionsStore.getState().events[sessionId] ?? []) : [];
    return replyEdits(turnReplyText(events, turnId));
  }, [busy, known, sessionId, turnId]);
  const totals = useMemo(
    () => ({ placed: edits.length, ...editsStat(edits), unplaced: known?.unplaced ?? 0 }),
    [edits, known],
  );
  return (
    <NoteSuggestionSummary
      noteId={noteId}
      totals={totals}
      outcome={known?.outcome ?? null}
      missed={known?.missed}
      onReview={known || busy ? undefined : () => bringBack(noteId, keys[0], edits, viewOnly)}
    />
  );
}
