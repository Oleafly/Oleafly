import { create } from "zustand";
import { getEditorDocumentPath, getEditorView, subscribeEditorDocument } from "@oleafly/editor";
import {
  commentsTabOpen,
  noteCommentsUnseen,
  openCommentThread,
  showCommentsTab,
  useCommentsRail,
  type CommentRequest,
} from "@/components/collab/comments-rail";
import { setCommentsEditorExtension } from "@/components/editor/cm/editor-slots";
import { type CommentFilter, keepsThread } from "@/components/ui/comments/comment-filter";
import {
  collabDocumentSession,
  installNoteCommentOpener,
  type NoteCommentSurface,
  type NoteCommentView,
  noteCommentSurface,
  onNoteCommentSurfaces,
  requestNoteComments,
  useCollabLiveNote,
} from "@/lib/collab-live-bridge";
import { NOTE_FILE } from "@/lib/project-notes";
import { logError } from "@/lib/log";
import type {
  CollabCommentCount,
  CollabCommentMember,
  CollabCommentMessage,
  CollabCommentsChanged,
  CollabCommentsStatus,
  CollabCommentThread,
  CollabErrorCode,
  CollabLiveState,
  CollabProjectMember,
  CollabProjectRole,
} from "@/lib/tauri";
import {
  collabCommentCounts,
  collabCommentCreate,
  collabCommentDelete,
  collabCommentEdit,
  collabCommentReact,
  collabCommentRemove,
  collabCommentReopen,
  collabCommentReply,
  collabCommentResolve,
  collabCommentsStatus,
  collabCommentThreadDelete,
  collabCommentThreadList,
  isCollabCommentError,
  onCollabCommentsChanged,
  onCollabCommentsStatus,
} from "@/lib/tauri-collab";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { collabErrorCode } from "../errors";
import { canCommentProjectRole } from "../roles";
import {
  type CollabLiveStoreState,
  liveJoinedProjectId,
  liveReviewProjectId,
  liveSelfId,
  useCollabLiveStore,
} from "../live/live-store";
import { onRoster } from "../people";
import { useCollabActivity } from "../sharing/activity-store";
import { commentFailure, refusedOutright, reported } from "./refusals";
import {
  commentDraftIn,
  editorComments,
  revealComment,
  type CommentDraftRange,
  type CommentOpenedFrom,
  type AnchorChange,
  type CommentSpan,
  type EditorCommentsSource,
} from "./editor-comments";

export type CommentsPhase = "idle" | "loading" | "ready" | "failed";

export interface FileThreads {
  phase: CommentsPhase;
  threads: CollabCommentThread[];
  error: CollabErrorCode | null;
}

export interface RefusedComment {
  key: string;
  threadId: string;
  fileId: string;
  body: string;
  at: number;
  reason: string;
  quote?: string;
  path?: string;
}

export interface CommentChoice {
  threadIds: readonly string[];
  marker: HTMLElement;
  open: (threadId: string) => void;
}

export interface CommentsState {
  projectId: string | null;
  status: CollabCommentsStatus | null;
  path: string | null;
  threads: CollabCommentThread[];
  phase: CommentsPhase;
  error: CollabErrorCode | null;
  selectedId: string | null;
  jumped: string | null;
  filter: CommentFilter;
  refused: readonly RefusedComment[];
  draft: CommentRequest | null;
  emptied: readonly string[];
  counts: readonly CollabCommentCount[] | null;
  elsewhere: Readonly<Record<string, FileThreads>>;
  choice: CommentChoice | null;
}

const RELOAD_DELAY_MS = 150;
const SETTLE_LIMIT_MS = 1_500;
const RETRY_REVEAL_MS = 120;
const LIST_ATTEMPTS = 5;
const CREATE_ATTEMPTS = 3;
const CATCH_UP_MS = 250;
const ANCHOR_RELOAD_MS = 800;

function blank(projectId: string | null): Omit<CommentsState, "filter"> {
  return {
    projectId,
    status: null,
    path: null,
    threads: [],
    phase: "idle",
    error: null,
    selectedId: null,
    jumped: null,
    refused: [],
    draft: null,
    emptied: [],
    counts: null,
    elsewhere: {},
    choice: null,
  };
}

export const useComments = create<CommentsState>(() => ({ ...blank(null), filter: "open" }));

const SEEN_KEY = "oleafly.comments.seen.";

export function commentsSeenKey(projectId: string): string {
  return SEEN_KEY + projectId;
}

function seenSince(projectId: string): number {
  try {
    const at = Number(localStorage.getItem(commentsSeenKey(projectId)));
    return Number.isFinite(at) ? at : 0;
  } catch {
    return 0;
  }
}

function markCommentsSeen(): void {
  const { projectId } = useComments.getState();
  if (!projectId) return;
  try {
    localStorage.setItem(commentsSeenKey(projectId), String(Date.now()));
  } catch {
    return;
  }
}

export function unseenSince(threads: readonly CollabCommentThread[], since: number, self: string | null): boolean {
  const other = (who: string, verified: boolean) => !verified || who !== self;
  return threads.some(
    (thread) =>
      (thread.resolved !== null && thread.resolved.at > since && other(thread.resolved.by, thread.resolved.verified)) ||
      thread.messages.some(
        (message) =>
          !message.deleted && other(message.author, message.verified) && Math.max(message.at, message.editedAt ?? 0) > since,
      ),
  );
}

function noteUnseen(threads: readonly CollabCommentThread[]): void {
  const { projectId } = useComments.getState();
  if (!projectId) return;
  if (commentsTabOpen()) markCommentsSeen();
  else if (unseenSince(threads, seenSince(projectId), commentSelf())) noteCommentsUnseen();
}

export function commentsShown(status: CollabCommentsStatus | null): boolean {
  return status?.serverAllowed === true && status.projectEnabled;
}

export function trackedChangesOnly(
  status: CollabCommentsStatus | null,
  live: Pick<CollabLiveStoreState, "backend" | "status">,
): boolean {
  return (
    status !== null &&
    !status.serverAllowed &&
    status.projectEnabled &&
    live.backend === "overleaf" &&
    live.status !== null &&
    live.status.state !== "ended"
  );
}

function statusFor(status: CollabCommentsStatus, restricted: boolean): CollabCommentsStatus {
  return restricted ? { ...status, projectEnabled: false, canComment: false } : status;
}

export function commentSelf(): string | null {
  return liveSelfId(useCollabLiveStore.getState());
}

export function canWriteComments(
  status: CollabCommentsStatus | null,
  role: string | null,
  live: CollabLiveState["state"] | null,
): boolean {
  return (
    commentsShown(status) &&
    status?.canComment === true &&
    canCommentProjectRole(role as CollabProjectRole | null) &&
    live !== null &&
    live !== "ended"
  );
}

export function commentMember(member: CollabProjectMember): CollabCommentMember {
  return { accountId: member.person.account_id, displayName: member.person.display_name, login: member.person.login };
}

export function commentMembers(): CollabCommentMember[] {
  return useCollabLiveStore.getState().members.filter(onRoster).map(commentMember);
}

export function byDocument(threads: readonly CollabCommentThread[]): CollabCommentThread[] {
  return [...threads].sort((left, right) => {
    const a = left.anchor.range;
    const b = right.anchor.range;
    if (a && b) return a.from - b.from || a.to - b.to || left.createdAt - right.createdAt;
    if (a) return -1;
    if (b) return 1;
    return left.createdAt - right.createdAt;
  });
}

const spanCache = new WeakMap<CollabCommentThread[], readonly CommentSpan[]>();
const draftCache = new WeakMap<CommentRequest, CommentDraftRange>();

function spansOf(threads: CollabCommentThread[]): readonly CommentSpan[] {
  const cached = spanCache.get(threads);
  if (cached) return cached;
  const spans = threads.flatMap((thread) =>
    thread.anchor.range
      ? [{ id: thread.id, from: thread.anchor.range.from, to: thread.anchor.range.to, resolved: thread.resolved !== null }]
      : [],
  );
  spanCache.set(threads, spans);
  return spans;
}

function draftRangeOf(draft: CommentRequest): CommentDraftRange {
  const cached = draftCache.get(draft);
  if (cached) return cached;
  const range = { from: draft.from, to: draft.to };
  draftCache.set(draft, range);
  return range;
}

export interface Settles {
  settled(): Promise<void>;
}

function settles(session: unknown): session is Settles {
  return typeof (session as Partial<Settles> | null)?.settled === "function";
}

export interface Revisioned extends Settles {
  readonly phase: string;
  readonly synchronized: boolean;
  readonly revision: number;
  subscribe(listener: () => void): () => void;
}

function revisioned(session: unknown): session is Revisioned {
  const candidate = session as Partial<Revisioned> | null;
  return (
    settles(session) &&
    typeof candidate?.revision === "number" &&
    typeof candidate.synchronized === "boolean" &&
    typeof candidate.subscribe === "function"
  );
}

function noteSurface(path: string | null): NoteCommentSurface | null {
  return noteCommentSurface(useComments.getState().projectId, path);
}

function documentSession(path: string): unknown {
  return noteSurface(path)?.session ?? collabDocumentSession(path);
}

export function openSession(path: string): Revisioned | null {
  const session = documentSession(path);
  return revisioned(session) && session.phase === "open" ? session : null;
}

export type Freshness = "current" | "behind" | "stale";

export function freshness(session: Revisioned | null, rev: number | null): Freshness {
  if (!session) return "current";
  if (!session.synchronized || rev === null || rev < session.revision) return "stale";
  return rev === session.revision ? "current" : "behind";
}

export async function currentList<L extends { rev: number | null }>(
  path: string,
  fetch: () => Promise<L>,
  stale: () => boolean,
): Promise<L | null> {
  for (let attempt = 1; ; attempt += 1) {
    const listed = await fetch();
    if (stale()) return null;
    const session = openSession(path);
    const verdict = freshness(session, listed.rev);
    if (!session || verdict === "current" || attempt >= LIST_ATTEMPTS) return listed;
    await catchUp(path, session, verdict);
    if (stale()) return null;
  }
}

export async function catchUp(path: string, session: Revisioned, verdict: Freshness): Promise<void> {
  await settled(path);
  if (verdict !== "behind") return;
  await new Promise<void>((resolve) => {
    let stop: () => void = () => undefined;
    const done = () => {
      clearTimeout(timer);
      stop();
      resolve();
    };
    const timer = setTimeout(done, CATCH_UP_MS);
    stop = session.subscribe(done);
  });
}

async function settled(path: string): Promise<void> {
  noteSurface(path)?.flush();
  const session = documentSession(path);
  if (!settles(session)) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      session.settled(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, SETTLE_LIMIT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function revealInEditor(id: string): boolean {
  const { path } = useComments.getState();
  const note = noteSurface(path);
  if (note) return note.reveal(id);
  const view = getEditorView();
  if (!view || !path || getEditorDocumentPath() !== path) return false;
  return revealComment(view, id);
}

export function revealSoon(reveal: () => boolean): void {
  queueMicrotask(() => {
    if (!reveal()) setTimeout(reveal, RETRY_REVEAL_MS);
  });
}

export function selectThread(id: string | null, options: { reveal?: boolean; focus?: boolean } = {}): void {
  useComments.setState({ selectedId: id, jumped: options.focus ? id : null });
  if (id && options.reveal) revealSoon(() => revealInEditor(id));
}

export function chooseComment(threadIds: readonly string[], marker: HTMLElement, open: (threadId: string) => void): void {
  const shown = useComments.getState().choice?.marker === marker;
  useComments.setState({ choice: shown ? null : { threadIds, marker, open } });
}

export function closeCommentChoice(): void {
  if (useComments.getState().choice) useComments.setState({ choice: null });
}

export function pickComment(threadId: string): void {
  const choice = useComments.getState().choice;
  closeCommentChoice();
  choice?.open(threadId);
  revealSoon(() => revealInEditor(threadId));
}

export function openCommentFromEditor(id: string, from: CommentOpenedFrom): void {
  selectThread(id, { focus: true });
  if (from === "marker") {
    showCommentsTab();
    return;
  }
  const settings = useSettingsStore.getState();
  if (settings.showTree && settings.railTab !== "comments") settings.setRailTab("comments");
}

function applyReveal(): void {
  const reveal = useCommentsRail.getState().reveal;
  const state = useComments.getState();
  if (!reveal || state.path !== reveal.path || state.phase !== "ready") return;
  useCommentsRail.setState({ reveal: null });
  if (state.threads.some((thread) => thread.id === reveal.threadId)) {
    selectThread(reveal.threadId, { reveal: true, focus: true });
  }
}

let loadToken = 0;

export function sameData(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const keys = Object.keys(leftRecord);
  return (
    keys.length === Object.keys(rightRecord).length &&
    keys.every((key) => Object.hasOwn(rightRecord, key) && sameData(leftRecord[key], rightRecord[key]))
  );
}

export function keepUnchanged<T extends { id: string }>(previous: T[], next: T[]): T[] {
  const known = new Map(previous.map((entry) => [entry.id, entry]));
  const kept = next.map((entry) => {
    const old = known.get(entry.id);
    return old && sameData(old, entry) ? old : entry;
  });
  const same = kept.length === previous.length && kept.every((entry, index) => entry === previous[index]);
  return same ? previous : kept;
}

export function without<T>(elsewhere: Readonly<Record<string, T>>, path: string): Readonly<Record<string, T>> {
  if (!Object.hasOwn(elsewhere, path)) return elsewhere;
  return Object.fromEntries(Object.entries(elsewhere).filter(([key]) => key !== path));
}

let countToken = 0;

async function refreshCounts(): Promise<void> {
  const projectId = useComments.getState().projectId;
  const token = ++countToken;
  if (!projectId) return;
  let counts: CollabCommentCount[];
  try {
    counts = await collabCommentCounts(projectId);
  } catch (error) {
    if (token !== countToken) return;
    if (collabErrorCode(error) !== "not_found") void logError("collab comment counts", error);
    useComments.setState((state) => (state.counts === null ? { counts: [] } : state));
    return;
  }
  if (token !== countToken || useComments.getState().projectId !== projectId) return;
  useComments.setState((state) => {
    const listed = new Set(counts.map((count) => count.path));
    const kept = Object.entries(state.elsewhere).filter(([path]) => listed.has(path));
    const same = sameData(state.counts, counts);
    const trimmed = kept.length !== Object.keys(state.elsewhere).length;
    if (same && !trimmed) return state;
    return {
      counts: same ? state.counts : counts,
      elsewhere: trimmed ? Object.fromEntries(kept) : state.elsewhere,
    };
  });
}

const elsewhereTokens = new Map<string, number>();
let elsewhereToken = 0;

function setElsewhere(path: string, change: (entry: FileThreads) => FileThreads): void {
  useComments.setState((state) => {
    const entry = state.elsewhere[path];
    if (!entry) return state;
    const next = change(entry);
    if (next.phase === entry.phase && next.error === entry.error && next.threads === entry.threads) return state;
    return { elsewhere: { ...state.elsewhere, [path]: next } };
  });
}

async function loadElsewhere(path: string): Promise<void> {
  const projectId = useComments.getState().projectId;
  if (!projectId) return;
  const token = ++elsewhereToken;
  elsewhereTokens.set(path, token);
  const stale = () => elsewhereTokens.get(path) !== token || useComments.getState().projectId !== projectId;
  try {
    const listed = await collabCommentThreadList(projectId, path);
    if (stale()) return;
    setElsewhere(path, (entry) => ({
      phase: "ready",
      error: null,
      threads: keepUnchanged(entry.threads, byDocument(listed.threads)),
    }));
    noteUnseen(listed.threads);
  } catch (error) {
    if (stale()) return;
    const code = collabErrorCode(error);
    if (code !== "not_found") void logError("collab comments load", error);
    setElsewhere(path, (entry) =>
      code === "not_found" ? { phase: "ready", error: null, threads: [] } : { ...entry, phase: "failed", error: code },
    );
  }
}

export function expandFile(path: string): void {
  useComments.setState((state) => {
    const entry = state.elsewhere[path];
    if (entry && entry.phase !== "failed") return state;
    return { elsewhere: { ...state.elsewhere, [path]: { phase: "loading", threads: entry?.threads ?? [], error: null } } };
  });
  void loadElsewhere(path);
}

export function collapseFile(path: string): void {
  useComments.setState((state) => {
    const elsewhere = without(state.elsewhere, path);
    return elsewhere === state.elsewhere ? state : { elsewhere };
  });
}

export function openThreadIn(path: string, id: string): void {
  if (path === useComments.getState().path) {
    selectThread(id, { reveal: true });
    return;
  }
  openCommentThread(path, id);
}

async function load(path: string | null): Promise<CollabCommentThread[] | null> {
  const projectId = useComments.getState().projectId;
  const token = ++loadToken;
  if (!projectId || !path) {
    useComments.setState({ path, threads: [], phase: "idle", error: null, selectedId: null, emptied: [] });
    return null;
  }
  if (useComments.getState().path === path) {
    if (useComments.getState().phase !== "ready") useComments.setState({ phase: "loading", error: null });
  } else {
    useComments.setState((state) => ({
      path,
      threads: [],
      phase: "loading",
      error: null,
      selectedId: null,
      emptied: [],
      elsewhere: without(state.elsewhere, path),
    }));
  }
  let listed: CollabCommentThread[] | null;
  try {
    const found = await currentList(path, () => collabCommentThreadList(projectId, path), () => token !== loadToken);
    listed = found?.threads ?? null;
  } catch (error) {
    if (token !== loadToken) return null;
    const code = collabErrorCode(error);
    if (code === "not_found") {
      useComments.setState({ threads: [], phase: "ready", error: null, selectedId: null });
      applyReveal();
      return [];
    }
    void logError("collab comments load", error);
    useComments.setState({ phase: "failed", error: code });
    return null;
  }
  if (token !== loadToken || listed === null) return null;
  const threads = keepUnchanged(useComments.getState().threads, byDocument(listed));
  useComments.setState((state) => ({
    threads,
    phase: "ready",
    error: null,
    selectedId: threads.some((thread) => thread.id === state.selectedId) ? state.selectedId : null,
  }));
  noteUnseen(threads);
  applyReveal();
  return threads;
}

function othersWrote(before: readonly CollabCommentThread[], after: readonly CollabCommentThread[], self: string | null) {
  const messages = new Map<string, CollabCommentMessage>();
  for (const thread of before) for (const message of thread.messages) messages.set(message.id, message);
  const resolved = new Map(before.map((thread) => [thread.id, thread.resolved !== null]));
  return after.some((thread) => {
    const resolvedByOther = thread.resolved && (thread.resolved.by !== self || !thread.resolved.verified);
    if (resolvedByOther && !resolved.get(thread.id)) return true;
    return thread.messages.some((message) => {
      if (message.author === self && message.verified) return false;
      const old = messages.get(message.id);
      return old?.editedAt !== message.editedAt || old.deleted !== message.deleted;
    });
  });
}

function notePath(projectId: string): string | null {
  if (useCollabLiveNote.getState().noteId !== projectId) return null;
  return useFilesStore.getState().projects.find((project) => project.id === projectId)?.main_doc ?? NOTE_FILE;
}

function currentPath(): string | null {
  const projectId = useComments.getState().projectId;
  if (projectId === null) return null;
  const note = notePath(projectId);
  if (note !== null) return note;
  const files = useFilesStore.getState();
  return files.projectId === projectId ? files.activePath : null;
}

export function reloadThreads(): void {
  void load(currentPath());
}

export function cancelDraft(): void {
  useComments.setState({ draft: null });
}

export function setCommentFilter(filter: CommentFilter): void {
  useComments.setState((state) => {
    const selected = state.threads.find((thread) => thread.id === state.selectedId);
    const hidden = selected !== undefined && !keepsThread(filter, selected.resolved !== null);
    return { filter, selectedId: hidden ? null : state.selectedId };
  });
}

let refusedKeys = 0;

export function discardRefused(key: string): void {
  useComments.setState((state) => ({ refused: state.refused.filter((entry) => entry.key !== key) }));
}

export function liveProject(projectId: string | null): string {
  if (!projectId) throw new Error("This project is not shared.");
  return projectId;
}

function requireProject(): string {
  return liveProject(useComments.getState().projectId);
}

function patched(
  threads: CollabCommentThread[],
  id: string,
  change: (thread: CollabCommentThread) => CollabCommentThread | null,
): CollabCommentThread[] {
  return byDocument(
    threads.flatMap((thread) => {
      if (thread.id !== id) return [thread];
      const next = change(thread);
      return next ? [next] : [];
    }),
  );
}

function patchThread(id: string, change: (thread: CollabCommentThread) => CollabCommentThread | null): void {
  useComments.setState((state) => {
    const holds = (threads: readonly CollabCommentThread[]) => threads.some((thread) => thread.id === id);
    const here = holds(state.threads);
    const touched = Object.entries(state.elsewhere).filter(([, entry]) => holds(entry.threads));
    if (!here && touched.length === 0) return state;
    const next: Partial<CommentsState> = {};
    if (here) {
      const threads = patched(state.threads, id, change);
      next.threads = threads;
      next.selectedId = threads.some((thread) => thread.id === state.selectedId) ? state.selectedId : null;
    }
    if (touched.length > 0) {
      next.elsewhere = {
        ...state.elsewhere,
        ...Object.fromEntries(
          touched.map(([path, entry]) => [path, { ...entry, threads: patched(entry.threads, id, change) }]),
        ),
      };
    }
    return next;
  });
}

function withMessage(thread: CollabCommentThread, message: CollabCommentMessage): CollabCommentThread {
  const exists = thread.messages.some((entry) => entry.id === message.id);
  return {
    ...thread,
    messages: exists
      ? thread.messages.map((entry) => (entry.id === message.id ? message : entry))
      : [...thread.messages, message],
  };
}

function draftRangeInEditor(draft: CommentRequest): CommentDraftRange {
  const note = noteSurface(draft.path);
  if (note) return note.draft() ?? draft;
  const view = getEditorView();
  if (!view || getEditorDocumentPath() !== draft.path) return draft;
  return commentDraftIn(view.state) ?? draft;
}

function selectionMoved(error: unknown): boolean {
  return isCollabCommentError(error) && error.code === "comment_selection_changed";
}

async function createAtEditor(
  projectId: string,
  draft: CommentRequest,
  body: string,
  attempt = 1,
): Promise<CollabCommentThread> {
  await settled(draft.path);
  const range = draftRangeInEditor(draft);
  const session = openSession(draft.path);
  const rev = session?.synchronized ? session.revision : null;
  try {
    return await collabCommentCreate(projectId, draft.path, range.from, range.to, rev, body, commentMembers());
  } catch (error) {
    if (!session || !selectionMoved(error) || attempt >= CREATE_ATTEMPTS) throw error;
    await catchUp(draft.path, session, "behind");
  }
  return createAtEditor(projectId, draft, body, attempt + 1);
}

function refuse(entry: Omit<RefusedComment, "key" | "at">): void {
  refusedKeys += 1;
  const refused: RefusedComment = { ...entry, key: `refused-${refusedKeys}`, at: Date.now() };
  useComments.setState((state) => ({ refused: [...state.refused, refused] }));
}

export async function createThread(body: string): Promise<void> {
  const projectId = requireProject();
  const draft = useComments.getState().draft;
  if (!draft) return;
  let thread: CollabCommentThread;
  try {
    thread = await reported("collab comment create", () => createAtEditor(projectId, draft, body));
  } catch (error) {
    if (!refusedOutright(error)) throw error;
    refuse({ threadId: "", fileId: "", body, reason: commentFailure(error), quote: draft.quote, path: draft.path });
    useComments.setState((state) => ({ draft: state.draft === draft ? null : state.draft }));
    return;
  }
  useComments.setState((state) => ({
    draft: state.draft === draft ? null : state.draft,
    selectedId: thread.id,
    threads:
      state.path === draft.path
        ? byDocument([...state.threads.filter((entry) => entry.id !== thread.id), thread])
        : state.threads,
  }));
}

export async function replyToThread(thread: CollabCommentThread, body: string): Promise<void> {
  try {
    const projectId = requireProject();
    const message = await reported("collab comment reply", () =>
      collabCommentReply(projectId, thread.fileId, thread.id, body, commentMembers()),
    );
    patchThread(thread.id, (current) => withMessage(current, message));
  } catch (error) {
    if (!refusedOutright(error)) throw error;
    refuse({ threadId: thread.id, fileId: thread.fileId, body, reason: commentFailure(error) });
  }
}

export async function editMessage(thread: CollabCommentThread, messageId: string, body: string): Promise<void> {
  const projectId = requireProject();
  const message = await reported("collab comment edit", () =>
    collabCommentEdit(projectId, thread.fileId, thread.id, messageId, body, commentMembers()),
  );
  patchThread(thread.id, (current) => withMessage(current, message));
}

export async function deleteMessage(thread: CollabCommentThread, messageId: string): Promise<void> {
  const projectId = requireProject();
  await reported("collab comment delete", () => collabCommentDelete(projectId, thread.fileId, thread.id, messageId));
  patchThread(thread.id, (current) => ({
    ...current,
    messages: current.messages.map((entry) => (entry.id === messageId ? { ...entry, body: "", deleted: true } : entry)),
  }));
}

export async function removeMessage(thread: CollabCommentThread, messageId: string): Promise<void> {
  const projectId = requireProject();
  await reported("collab comment remove", () => collabCommentRemove(projectId, thread.fileId, thread.id, messageId));
  patchThread(thread.id, (current) => ({
    ...current,
    messages: current.messages.map((entry) =>
      entry.id === messageId ? { ...entry, body: "", mentions: [], deleted: true, removed: true } : entry,
    ),
  }));
}

export async function resolveThread(thread: CollabCommentThread): Promise<void> {
  const projectId = requireProject();
  const next = await reported("collab comment resolve", () => collabCommentResolve(projectId, thread.fileId, thread.id));
  patchThread(thread.id, () => next);
}

export async function reactToComment(
  thread: CollabCommentThread,
  messageId: string,
  emoji: string,
  on: boolean,
): Promise<void> {
  const projectId = requireProject();
  const next = await reported("collab comment react", () =>
    collabCommentReact(projectId, thread.fileId, thread.id, messageId, emoji, on),
  );
  patchThread(thread.id, () => next);
}

export async function reopenThread(thread: CollabCommentThread): Promise<void> {
  const projectId = requireProject();
  const next = await reported("collab comment reopen", () => collabCommentReopen(projectId, thread.fileId, thread.id));
  patchThread(thread.id, () => next);
}

export async function deleteThread(thread: CollabCommentThread): Promise<void> {
  const projectId = requireProject();
  await reported("collab comment thread delete", () => collabCommentThreadDelete(projectId, thread.fileId, thread.id));
  patchThread(thread.id, () => null);
}

function memberName(accountId: string): string {
  return (
    useCollabLiveStore.getState().members.find((member) => member.person.account_id === accountId)?.person
      .display_name ?? ""
  );
}

function noteMentions(payload: CollabCommentsChanged): void {
  for (const mention of payload.mentioned) {
    const known = useCollabActivity
      .getState()
      .entries.some((entry) => entry.kind === "mentioned" && entry.messageId === mention.messageId);
    if (known) continue;
    useCollabActivity.getState().add({
      kind: "mentioned",
      at: Date.now(),
      accountId: mention.author,
      name: memberName(mention.author),
      path: mention.path,
      threadId: mention.threadId,
      messageId: mention.messageId,
    });
  }
}

let anchorListener: ((change: AnchorChange) => void) | null = null;

const NO_NOTE_COMMENTS: NoteCommentView = { spans: [], selected: null, draft: null };

function noteViewOf(state: CommentsState): NoteCommentView {
  return {
    spans: spansOf(state.threads),
    selected: state.selectedId,
    draft: state.draft?.path === state.path && state.draft ? draftRangeOf(state.draft) : null,
  };
}

function sameNoteView(left: NoteCommentView, right: NoteCommentView): boolean {
  return left.spans === right.spans && left.selected === right.selected && left.draft === right.draft;
}

function noteMarks(): { sync: () => void; clear: () => void } {
  let shown: { surface: NoteCommentSurface; view: NoteCommentView } | null = null;
  const clear = () => {
    shown?.surface.show(NO_NOTE_COMMENTS);
    shown = null;
  };
  const sync = () => {
    const state = useComments.getState();
    const surface = commentsShown(state.status) ? noteSurface(state.path) : null;
    if (shown && shown.surface !== surface) clear();
    if (!surface) return;
    const view = noteViewOf(state);
    if (shown && sameNoteView(shown.view, view)) return;
    surface.show(view);
    shown = { surface, view };
  };
  return { sync, clear };
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

const source: EditorCommentsSource = {
  snapshot: () => {
    const state = useComments.getState();
    return {
      path: state.path,
      spans: spansOf(state.threads),
      selected: state.selectedId,
      draft: state.draft && state.draft.path === state.path ? draftRangeOf(state.draft) : null,
    };
  },
  documentPath: getEditorDocumentPath,
  subscribe: (listener) => {
    const stopStore = useComments.subscribe(() => listener());
    const stopDocument = subscribeEditorDocument(() => listener());
    return () => {
      stopStore();
      stopDocument();
    };
  },
  open: openCommentFromEditor,
  choose: (threadIds, marker) => chooseComment(threadIds, marker, (id) => openCommentFromEditor(id, "marker")),
  anchorsChanged: (change) => anchorListener?.(change),
};

export function startComments(): () => void {
  let release: (() => void) | null = null;
  let reloadTimer: ReturnType<typeof setTimeout> | null = null;
  let anchorTimer: ReturnType<typeof setTimeout> | null = null;
  let elsewhereTimer: ReturnType<typeof setTimeout> | null = null;
  let touched = new Set<string>();
  let statusToken = 0;

  const install = () => {
    release ??= setCommentsEditorExtension(editorComments(source));
  };
  const uninstall = () => {
    release?.();
    release = null;
  };
  const cancelReload = () => {
    if (reloadTimer !== null) clearTimeout(reloadTimer);
    reloadTimer = null;
    if (anchorTimer !== null) clearTimeout(anchorTimer);
    anchorTimer = null;
  };
  const forgetElsewhere = () => {
    if (elsewhereTimer !== null) clearTimeout(elsewhereTimer);
    elsewhereTimer = null;
    touched = new Set();
    countToken += 1;
    elsewhereTokens.clear();
  };

  const syncRail = () => {
    const state = useComments.getState();
    const live = useCollabLiveStore.getState();
    const visible = commentsShown(state.status) || trackedChangesOnly(state.status, live);
    const canCompose = canWriteComments(state.status, live.role, live.status?.state ?? null);
    const rail = useCommentsRail.getState();
    if (rail.visible === visible && rail.canCompose === canCompose) return;
    useCommentsRail.setState(visible ? { visible, canCompose } : { visible, canCompose, unread: false, request: null });
  };

  let heard: CollabCommentsStatus | null = null;

  const applyStatus = (raw: CollabCommentsStatus) => {
    heard = raw;
    const status = statusFor(raw, useCollabLiveStore.getState().restricted);
    const wasShown = commentsShown(useComments.getState().status);
    useComments.setState({ status });
    const shown = commentsShown(status);
    if (shown && !wasShown) {
      install();
      void load(currentPath());
      void refreshCounts();
    } else if (!shown && wasShown) {
      uninstall();
      cancelReload();
      forgetElsewhere();
      loadToken += 1;
      useComments.setState({
        path: null,
        threads: [],
        phase: "idle",
        error: null,
        selectedId: null,
        draft: null,
        emptied: [],
        counts: null,
        elsewhere: {},
      });
    }
    syncRail();
  };

  const refreshStatus = async () => {
    const projectId = useComments.getState().projectId;
    if (!projectId || liveJoinedProjectId(useCollabLiveStore.getState()) !== projectId) return;
    const token = ++statusToken;
    try {
      const status = await collabCommentsStatus(projectId);
      if (token === statusToken && useComments.getState().projectId === projectId) applyStatus(status);
    } catch (error) {
      void logError("collab comments status", error);
    }
  };

  const openProject = () => {
    const projectId = liveReviewProjectId(useCollabLiveStore.getState());
    if (projectId === useComments.getState().projectId) {
      syncRail();
      return;
    }
    uninstall();
    cancelReload();
    forgetElsewhere();
    loadToken += 1;
    statusToken += 1;
    heard = null;
    useComments.setState(blank(projectId));
    useCommentsRail.setState({ visible: false, canCompose: false, unread: false, request: null, reveal: null });
    if (projectId) void refreshStatus();
  };

  const reload = async (local: boolean) => {
    reloadTimer = null;
    const before = useComments.getState().threads;
    const after = await load(useComments.getState().path);
    if (!local && after && othersWrote(before, after, commentSelf())) noteCommentsUnseen();
  };

  const marks = noteMarks();
  const stopNoteMarks = useComments.subscribe(() => marks.sync());
  const stopNoteSurfaces = onNoteCommentSurfaces(() => marks.sync());
  const openFromNote = (id: string) => {
    selectThread(id, { focus: true });
    requestNoteComments();
  };
  const stopNoteOpener = installNoteCommentOpener((threadIds, _from, marker) => {
    if (threadIds.length > 1 && marker) chooseComment(threadIds, marker, openFromNote);
    else if (threadIds[0]) openFromNote(threadIds[0]);
  });

  anchorListener = ({ emptied, edited }) => {
    const state = useComments.getState();
    if (!commentsShown(state.status) || state.path === null) return;
    if (!sameIds(state.emptied, emptied)) useComments.setState({ emptied: [...emptied] });
    if (!edited) return;
    if (anchorTimer !== null) clearTimeout(anchorTimer);
    anchorTimer = setTimeout(() => {
      anchorTimer = null;
      if (reloadTimer === null) void reload(true);
    }, ANCHOR_RELOAD_MS);
  };

  const scheduleElsewhere = (payload: CollabCommentsChanged) => {
    for (const path of payload.paths) touched.add(path);
    for (const [path, entry] of Object.entries(useComments.getState().elsewhere)) {
      if (entry.threads.some((thread) => payload.fileIds.includes(thread.fileId))) touched.add(path);
    }
    if (elsewhereTimer !== null) clearTimeout(elsewhereTimer);
    elsewhereTimer = setTimeout(() => {
      elsewhereTimer = null;
      const paths = touched;
      touched = new Set();
      void refreshCounts();
      for (const path of Object.keys(useComments.getState().elsewhere)) {
        if (paths.has(path)) void loadElsewhere(path);
      }
    }, RELOAD_DELAY_MS);
  };

  const onChanged = (payload: CollabCommentsChanged) => {
    const state = useComments.getState();
    if (payload.projectId !== state.projectId) return;
    if (state.status === null || commentsShown(state.status)) noteMentions(payload);
    if (!commentsShown(state.status)) return;
    const here =
      state.path !== null &&
      (payload.paths.includes(state.path) || state.threads.some((thread) => payload.fileIds.includes(thread.fileId)));
    if (here) {
      const local = payload.local && reloadTimer === null;
      cancelReload();
      reloadTimer = setTimeout(() => void reload(local), RELOAD_DELAY_MS);
    } else if (!payload.local && (payload.fileIds.length > 0 || payload.paths.length > 0)) {
      noteCommentsUnseen();
    }
    scheduleElsewhere(payload);
  };

  const stopLive = useCollabLiveStore.subscribe((live, previous) => {
    if (liveReviewProjectId(live) !== liveReviewProjectId(previous)) openProject();
    if (live.restricted !== previous.restricted && heard) applyStatus(heard);
    if (live.commentsNotSent && live.commentsNotSent !== previous.commentsNotSent) void refreshStatus();
    const joined = liveJoinedProjectId(live) !== null && liveJoinedProjectId(previous) === null;
    if (joined || live.role !== previous.role || (live.status?.state === "online" && previous.status?.state !== "online")) {
      syncRail();
      void refreshStatus();
    } else if (live.status?.state !== previous.status?.state) {
      syncRail();
    }
  });
  const stopFiles = useFilesStore.subscribe((files, previous) => {
    if (files.activePath === previous.activePath && files.projectId === previous.projectId) return;
    if (!commentsShown(useComments.getState().status)) return;
    void load(currentPath());
    void refreshCounts();
  });
  const stopRail = useCommentsRail.subscribe((rail, previous) => {
    if (rail.request && rail.request !== previous.request) {
      const request = rail.request;
      useCommentsRail.setState({ request: null });
      if (rail.canCompose) useComments.setState({ draft: request, selectedId: null });
    }
    if (rail.reveal && rail.reveal !== previous.reveal) applyReveal();
  });
  const stopSettings = useSettingsStore.subscribe((settings, previous) => {
    if (settings.railTab === previous.railTab && settings.showTree === previous.showTree) return;
    const open = commentsTabOpen();
    if (open || (previous.railTab === "comments" && previous.showTree)) markCommentsSeen();
    if (open && useCommentsRail.getState().unread) useCommentsRail.setState({ unread: false });
  });
  const listening = [
    onCollabCommentsChanged(onChanged),
    onCollabCommentsStatus((payload) => {
      if (payload.projectId === useComments.getState().projectId) applyStatus(payload.status);
    }),
  ].map((pending) =>
    pending.catch((error: unknown) => {
      void logError("collab comments listen", error);
      return () => undefined;
    }),
  );

  openProject();

  return () => {
    anchorListener = null;
    stopNoteMarks();
    stopNoteSurfaces();
    stopNoteOpener();
    marks.clear();
    stopLive();
    stopFiles();
    stopRail();
    stopSettings();
    for (const pending of listening) void pending.then((unlisten) => unlisten());
    uninstall();
    cancelReload();
    forgetElsewhere();
    loadToken += 1;
    statusToken += 1;
    heard = null;
    useComments.setState(blank(null));
    useCommentsRail.setState({ visible: false, canCompose: false, unread: false, request: null, reveal: null });
  };
}
