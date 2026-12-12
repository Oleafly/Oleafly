import { useRef } from "react";
import { create } from "zustand";
import type { DraftAttachment } from "@/components/ai/composer/types";
import { i18n } from "@/i18n";
import { decodeAppError } from "@/lib/app-error";
import {
  composerContextBlock, expandComposerContext, markComposerContextSent, MAX_COMPOSER_CONTEXT_CHARS,
  type ComposerContextItem,
} from "@/lib/composer-context";
import { refreshOpenFilesFromDisk } from "@/lib/external-file-changes";
import { sharedReads } from "@/lib/shared-read";
import { syncPdfReviewFlag } from "@/lib/pdf-review-flag";
import { withoutFunctionKeyText } from "@oleafly/wysiwyg/function-key-text";
import { useChatTreesStore } from "@/store/chat-trees";
import { registerAttachmentHolder, useComposerDrafts } from "@/store/composer-drafts";
import {
  acpBufferReply, acpCancel, acpCancelStart, acpCatalog, acpDisconnect, acpError, acpEvents, acpPrompt, acpPromptDelivered,
  acpSessionDelete, acpSessionPage, acpSessions, acpSnapshot, acpStart, acpSteer, onAcpBufferRequest, onAcpEvent, onAcpResync, onAcpSession,
  type AcpAgentStatus, type AcpBufferRequest, type AcpCommand, type AcpElicitation, type AcpEvent, type AcpPermission,
  type AcpSession, type AcpSessionSummary, type AcpSessionUsage, type AcpSnapshot, type AcpTurnCommit,
} from "@/lib/acp";

export interface AcpComposerSkill { id: string; name: string }
export interface AcpSelection { id: string; path: string | null; text: string; label: string }
export interface AcpComposer { agentId: string | null; skill?: AcpComposerSkill | null; selections?: AcpSelection[] }
export interface AcpQueuedPrompt {
  id: string;
  text: string;
  attachments: DraftAttachment[];
  mentions: string[];
  selections: AcpSelection[];
  skill: AcpComposerSkill | null;
  context?: ComposerContextItem[];
  sending?: boolean;
  failed?: boolean;
  gatedBy?: string[];
}
export type AcpPromptDraft = Omit<AcpQueuedPrompt, "id" | "sending" | "failed" | "gatedBy">;

export const EMPTY_COMPOSER: AcpComposer = { agentId: null };
export const MAX_VISIBLE_EVENTS = 2000;
const MAX_PINNED_EVENTS = 3 * MAX_VISIBLE_EVENTS;
const TRIM_SLACK = 250;

export function acpSlot(projectId: string, owner?: string): string {
  return owner ? `${projectId}#${owner}` : projectId;
}

export function acpSlotProject(slot: string): string {
  const mark = slot.indexOf("#");
  return mark < 0 ? slot : slot.slice(0, mark);
}

const NOTE_SURFACE = "#note-";

export function acpSlotSurface(slot: string): string {
  return slot.includes(NOTE_SURFACE) ? slot : acpSlotProject(slot);
}

export type AcpPromptGate = (session: AcpSession) => Promise<boolean>;

const promptGates = new Map<string, Set<AcpPromptGate>>();

export function setAcpPromptGate(slot: string, gate: AcpPromptGate): () => void {
  const gates = promptGates.get(slot) ?? new Set<AcpPromptGate>();
  gates.add(gate);
  promptGates.set(slot, gates);
  return () => {
    gates.delete(gate);
    if (gates.size === 0 && promptGates.get(slot) === gates) promptGates.delete(slot);
  };
}

function gatedSlots(sessionId: string): string[] {
  return Object.entries(useAcpSessionsStore.getState().activeByProject)
    .filter(([slot, id]) => id === sessionId && (promptGates.get(slot)?.size ?? 0) > 0)
    .map(([slot]) => slot);
}

async function passesPromptGates(sessionId: string, required: ReadonlySet<string>): Promise<boolean> {
  const shown = Object.entries(useAcpSessionsStore.getState().activeByProject)
    .filter(([, id]) => id === sessionId)
    .map(([slot]) => slot);
  for (const slot of new Set([...required, ...shown])) {
    const gates = [...(promptGates.get(slot) ?? [])];
    if (required.has(slot) && gates.length === 0) return false;
    for (const gate of gates) {
      const session = useAcpSessionsStore.getState().sessions[sessionId];
      if (!session) return false;
      try {
        if (!(await gate(session))) return false;
      } catch {
        return false;
      }
    }
  }
  return true;
}

export function acpComposerId(projectId: string, agentId: string | null, sessionId: string | null = null): string {
  const base = `${projectId}:acp:${agentId ?? "none"}`;
  return sessionId ? `${base}:${sessionId}` : base;
}

interface AcpState {
  catalog: AcpAgentStatus[];
  sessions: Record<string, AcpSession>;
  activeByProject: Record<string, string | null>;
  events: Record<string, AcpEvent[]>;
  permissions: Record<string, AcpPermission[]>;
  elicitations: Record<string, AcpElicitation[]>;
  composers: Record<string, AcpComposer>;
  queues: Record<string, AcpQueuedPrompt[]>;
  watched: Record<string, number>;
  sending: Record<string, number>;
  earlierLoaded: Record<string, number>;
  errors: Record<string, string | null>;
  setError: (projectId: string, message: string | null) => void;
  sessionErrors: Record<string, string | null>;
  setSessionError: (sessionId: string, message: string | null) => void;
  refreshCatalog: (probe?: boolean) => Promise<boolean>;
  loadProject: (projectId: string) => Promise<void>;
  loadSaved: (slot: string) => Promise<void>;
  open: (projectId: string, id: string) => Promise<void>;
  start: (projectId: string, agentId: string, workProjectId?: string | null) => Promise<void>;
  starting: Record<string, boolean>;
  warm: Record<string, string>;
  loadEarlier: (projectId: string, id: string) => Promise<void>;
  resync: (projectId: string, id: string) => Promise<void>;
  setSnapshot: (snapshot: AcpSnapshot) => void;
  setActive: (projectId: string, id: string | null) => void;
  setComposer: (projectId: string, patch: Partial<AcpComposer>) => void;
  ingest: (events: AcpEvent[]) => void;
  watch: (sessionId: string) => () => void;
  enqueue: (sessionId: string, draft: AcpPromptDraft) => string;
  removeQueued: (sessionId: string, id: string) => void;
  retryQueued: (projectId: string, sessionId: string, id: string) => Promise<void>;
  forgetSession: (projectId: string, sessionId: string) => void;
  sendPrompt: (projectId: string, sessionId: string, draft: AcpPromptDraft, gatedBy?: readonly string[]) => Promise<boolean>;
  startWithPrompt: (projectId: string, agentId: string, draft: AcpPromptDraft, workProjectId?: string | null) => Promise<void>;
  dispatchQueued: (projectId: string, sessionId: string) => Promise<void>;
  steerQueued: (projectId: string, sessionId: string, id: string) => Promise<void>;
  applySummary: (summary: AcpSessionSummary) => void;
  releaseProject: (projectId: string, left?: () => boolean) => Promise<void>;
  releaseSlot: (slot: string, left?: () => boolean) => Promise<void>;
  closeSlot: (slot: string) => Promise<void>;
}

export function isDelegatedSession(session: AcpSession): boolean {
  return !!session.taskId || !!session.parentSessionId;
}

function appendsInOrder(current: readonly AcpEvent[], incoming: readonly AcpEvent[]): boolean {
  let last = current.at(-1)?.sequence ?? Number.NEGATIVE_INFINITY;
  for (const event of incoming) {
    if (event.sequence <= last) return false;
    last = event.sequence;
  }
  return true;
}

export function mergeAcpEvents(
  current: readonly AcpEvent[],
  incoming: readonly AcpEvent[],
  cap: number = MAX_VISIBLE_EVENTS,
): AcpEvent[] {
  const merged = appendsInOrder(current, incoming)
    ? [...current, ...incoming]
    : (() => {
        const bySequence = new Map(current.map((event) => [event.sequence, event]));
        for (const event of incoming) if (!bySequence.has(event.sequence)) bySequence.set(event.sequence, event);
        return [...bySequence.values()].sort((a, b) => a.sequence - b.sequence);
      })();
  return merged.length > cap + TRIM_SLACK ? merged.slice(merged.length - cap) : merged;
}

function withoutEvents(
  state: Pick<AcpState, "events" | "earlierLoaded">,
  sessionId: string,
): Pick<AcpState, "events" | "earlierLoaded"> {
  const { [sessionId]: _events, ...events } = state.events;
  const { [sessionId]: _earlier, ...earlierLoaded } = state.earlierLoaded;
  return { events, earlierLoaded };
}

function turnCommitFrom({ data, timestamp }: AcpEvent): AcpTurnCommit {
  return {
    turnId: typeof data.turnId === "string" ? data.turnId : "",
    commit: typeof data.commit === "string" ? data.commit : "",
    paths: Array.isArray(data.paths) ? (data.paths as string[]) : [],
    message: "",
    createdAt: timestamp,
  };
}

function applySessionEvent(sessions: Record<string, AcpSession>, event: AcpEvent): void {
  const session = sessions[event.sessionId];
  if (!session || event.sequence <= session.lastSequence) return;
  const next: AcpSession = {
    ...session,
    status: statusForEvent(event, session.status),
    turnId: event.turnId,
    updatedAt: event.timestamp,
    lastSequence: event.sequence,
  };
  const data = event.data;
  switch (event.kind) {
    case "usage":
      if (data.session && typeof data.session === "object") {
        const incoming = data.session as AcpSessionUsage;
        next.usage = {
          ...incoming,
          planMarkdown: incoming.planMarkdown ?? session.usage?.planMarkdown,
          planMarkdownAt: incoming.planMarkdownAt ?? session.usage?.planMarkdownAt,
        };
      }
      break;
    case "available_commands":
      if (Array.isArray(data.commands)) next.availableCommands = data.commands as AcpCommand[];
      break;
    case "session_info":
      if (typeof data.title === "string" && !session.titleLocked) next.title = data.title;
      break;
    case "controls":
      if (data.controls && typeof data.controls === "object" && !Array.isArray(data.controls)) {
        next.controls = { ...session.controls, ...(data.controls as AcpSession["controls"]) };
      }
      break;
    case "turn_commit":
      next.commits = [...(session.commits ?? []), turnCommitFrom(event)];
      break;
  }
  sessions[event.sessionId] = next;
}

function keepsPermissions(status: unknown): boolean {
  return status === "running" || status === "ready";
}

function clearsPermissions(event: AcpEvent): boolean {
  if (event.kind === "turn_complete") return true;
  return event.kind === "status" && !keepsPermissions(event.data.status);
}

function nextPermissions(current: AcpPermission[], event: AcpEvent): AcpPermission[] {
  if (event.kind === "permission") {
    const permission = event.data as unknown as AcpPermission;
    if (permission.expiresAt <= Date.now() || current.some((value) => value.id === permission.id)) return current;
    return [...current, permission];
  }
  if (event.kind === "permission_resolved") return current.filter((value) => value.id !== event.data.id);
  return clearsPermissions(event) ? [] : current;
}

function applyPermissionEvent(
  permissions: Record<string, AcpPermission[]>,
  event: AcpEvent,
): Record<string, AcpPermission[]> {
  const current = permissions[event.sessionId] ?? [];
  const next = nextPermissions(current, event);
  return next === current ? permissions : { ...permissions, [event.sessionId]: next };
}

function nextElicitations(current: AcpElicitation[], event: AcpEvent): AcpElicitation[] {
  if (event.kind === "elicitation") {
    const request = event.data as unknown as AcpElicitation;
    if (request.expiresAt <= Date.now() || current.some((value) => value.id === request.id)) return current;
    return [...current, request];
  }
  if (event.kind === "elicitation_resolved") return current.filter((value) => value.id !== event.data.id);
  if (event.kind === "status" && (event.data.status === "disconnected" || event.data.status === "failed")) return [];
  return current;
}

function applyElicitationEvent(
  elicitations: Record<string, AcpElicitation[]>,
  event: AcpEvent,
): Record<string, AcpElicitation[]> {
  const current = elicitations[event.sessionId] ?? [];
  const next = nextElicitations(current, event);
  return next === current ? elicitations : { ...elicitations, [event.sessionId]: next };
}

const VOLATILE_SESSION_FIELDS: ReadonlySet<string> = new Set(["updatedAt", "lastSequence", "turnId"]);

export function sameSessionView(shown: AcpSession | undefined, next: AcpSession | undefined): boolean {
  if (shown === next) return true;
  if (!shown || !next) return false;
  const keys = new Set([...Object.keys(shown), ...Object.keys(next)]);
  for (const key of keys) {
    if (VOLATILE_SESSION_FIELDS.has(key)) continue;
    if (shown[key as keyof AcpSession] !== next[key as keyof AcpSession]) return false;
  }
  return true;
}

const QUEUE_FLUSHES_ITSELF: ReadonlySet<string> = new Set(["ready", "connecting", "running", "cancelling"]);

function leftQueue(
  state: Pick<AcpState, "queues" | "sessions">,
  sessionId: string,
): Partial<Pick<AcpState, "queues">> {
  if (QUEUE_FLUSHES_ITSELF.has(state.sessions[sessionId]?.status ?? "")) return {};
  return unsentQueue(state, sessionId);
}

function unsentQueue(state: Pick<AcpState, "queues">, sessionId: string): Partial<Pick<AcpState, "queues">> {
  const queue = state.queues[sessionId];
  if (!queue?.some((item) => !item.failed && !item.sending)) return {};
  return {
    queues: {
      ...state.queues,
      [sessionId]: queue.map((item) => (item.failed || item.sending ? item : { ...item, failed: true })),
    },
  };
}

function withLoaded(current: Record<string, AcpSession>, loaded: readonly AcpSession[]): Record<string, AcpSession> {
  const fresh = loaded.filter((session) => (current[session.id]?.lastSequence ?? -1) <= session.lastSequence);
  return { ...current, ...Object.fromEntries(fresh.map((session) => [session.id, session])) };
}

function withSessionAgent(
  state: Pick<AcpState, "composers" | "sessions">,
  slot: string,
  id: string | null,
): Record<string, AcpComposer> {
  const agentId = id ? state.sessions[id]?.agentId : undefined;
  const composer = state.composers[slot];
  if (!agentId || composer?.agentId === agentId) return state.composers;
  return { ...state.composers, [slot]: { ...EMPTY_COMPOSER, ...composer, agentId } };
}

export function acpPickComposerId(slot: string, agentId: string): string {
  const state = useAcpSessionsStore.getState();
  const active = state.sessions[state.activeByProject[slot] ?? ""];
  return acpComposerId(slot, agentId, active?.agentId === agentId ? active.id : null);
}

function visibleIds(state: Pick<AcpState, "activeByProject" | "watched">): Set<string> {
  const ids = new Set<string>();
  for (const id of Object.values(state.activeByProject)) if (id) ids.add(id);
  for (const [id, count] of Object.entries(state.watched)) if (count > 0) ids.add(id);
  return ids;
}

let catalogRequest = 0;
let queueCounter = 0;

function sentUserMessage(before: number, sessionId: string): boolean {
  const events = useAcpSessionsStore.getState().events[sessionId] ?? [];
  return events.some((event) => event.sequence > before && event.kind === "user_message");
}

const QUIET_KINDS: ReadonlySet<string> = new Set([
  "status", "usage", "usage_update", "session_info", "controls", "available_commands", "notice", "diagnostics",
]);

function droppedAfter(events: readonly AcpEvent[], before: number): boolean | null {
  let prompted = false;
  for (const event of events) {
    if (event.sequence <= before) continue;
    if (event.kind === "turn_complete") return event.data.promptDropped === true;
    if (event.kind === "status" && event.data.status === "disconnected") return true;
    if (event.kind === "user_message" && !prompted) prompted = true;
    else if (!QUIET_KINDS.has(event.kind)) return false;
  }
  return null;
}

async function promptDropped(projectId: string, sessionId: string, before: number): Promise<boolean> {
  flushEventBatch();
  const state = useAcpSessionsStore.getState();
  const events = state.events[sessionId] ?? [];
  const known = droppedAfter(events, before);
  if (known !== null) return known;
  if ((events.at(-1)?.sequence ?? before) >= (state.sessions[sessionId]?.lastSequence ?? before)) return false;
  try {
    return droppedAfter((await acpEvents(projectId, sessionId, before, 100)).events, before) === true;
  } catch {
    return false;
  }
}

async function deliveredDespite(error: unknown, projectId: string, sessionId: string, before: number): Promise<boolean> {
  if (!(acpPromptDelivered(error) ?? sentUserMessage(before, sessionId))) return false;
  return !(await promptDropped(projectId, sessionId, before));
}

function contextError(sessionId: string, message: string): null {
  useAcpSessionsStore.getState().setSessionError(sessionId, message);
  return null;
}

async function promptContext(
  projectId: string,
  sessionId: string,
  draft: AcpPromptDraft,
): Promise<{ context: ComposerContextItem[]; selections: AcpSelection[] } | null> {
  const context = draft.context ?? [];
  if (context.length === 0) return { context, selections: draft.selections };
  let expanded: Awaited<ReturnType<typeof expandComposerContext>>;
  try {
    expanded = await expandComposerContext(projectId, context);
  } catch {
    return contextError(sessionId, i18n.t(($) => $.ai.composer.contextFailed));
  }
  const found = new Set(expanded.map((entry) => entry.item.id));
  const kept = context.filter((item) => found.has(item.id));
  const block = composerContextBlock(expanded);
  if (block.length > MAX_COMPOSER_CONTEXT_CHARS) return contextError(sessionId, i18n.t(($) => $.ai.composer.contextTooLarge));
  if (!block && !draft.text.trim() && draft.attachments.length === 0 && draft.selections.length === 0) {
    return contextError(sessionId, i18n.t(($) => $.ai.composer.contextFailed));
  }
  if (!block) return { context: kept, selections: draft.selections };
  const single = expanded.length === 1 ? expanded[0] : null;
  const label = single?.item.label ?? expanded.map((entry) => entry.item.label).join(", ");
  const selection = { id: single?.item.id ?? "composer-context", path: single?.path ?? null, text: block, label };
  return { context: kept, selections: [...draft.selections, selection] };
}

export function acpStartInSlot(slot: string, workspace: string, agentId: string): Promise<AcpSnapshot> {
  const project = acpSlotProject(slot);
  if (slot === project) return acpStart(workspace, agentId);
  const surface = acpSlotSurface(slot);
  return acpStart(workspace, agentId, surface === project ? undefined : surface, slot);
}

export function acpCancelStartInSlot(slot: string): Promise<boolean> {
  const project = acpSlotProject(slot);
  return slot === project ? acpCancelStart(project) : acpCancelStart(project, slot);
}

let promptPrep: ((sessionId: string) => Promise<boolean>) | null = null;

export function setAcpPromptPrep(prep: (sessionId: string) => Promise<boolean>): void {
  promptPrep = prep;
}

export async function removeAcpSession(projectId: string, sessionId: string): Promise<void> {
  await acpSessionDelete(projectId, sessionId, false)
    .catch(() => acpDisconnect(projectId, sessionId))
    .catch(() => {});
  useAcpSessionsStore.getState().forgetSession(projectId, sessionId);
}

export async function stopAcpSession(slot: string, sessionId: string): Promise<void> {
  const project = acpSlotProject(slot);
  const status = () => useAcpSessionsStore.getState().sessions[sessionId]?.status;
  const elsewhere = () =>
    Object.entries(useAcpSessionsStore.getState().activeByProject).some(([key, id]) => key !== slot && id === sessionId);
  if (status() === "running" || status() === "cancelling") await acpCancel(project, sessionId).catch(() => {});
  if (status() === "disconnected" || status() === "failed" || elsewhere()) return;
  await acpDisconnect(project, sessionId).catch(() => {});
}

const slotLives = new Map<string, AbortController>();

export function acpSlotLife(slot: string): AbortSignal {
  const life = slotLives.get(slot) ?? new AbortController();
  slotLives.set(slot, life);
  return life.signal;
}

const startsUnderWay = new Map<string, { agentId: string; done: Promise<void> }>();

function singleStart(projectId: string, agentId: string, launch: () => Promise<void>): Promise<void> {
  const current = startsUnderWay.get(projectId);
  if (current?.agentId === agentId) return current.done;
  const done: Promise<void> = (current?.done ?? Promise.resolve())
    .catch(() => {})
    .then(launch)
    .finally(() => {
      if (startsUnderWay.get(projectId)?.done === done) startsUnderWay.delete(projectId);
    });
  startsUnderWay.set(projectId, { agentId, done });
  return done;
}

const sessionReads = sharedReads<AcpSession[]>();
const savedReads = sharedReads<Awaited<ReturnType<typeof acpSessionPage>>>();

export const useAcpSessionsStore = create<AcpState>((set, get) => ({
  catalog: [], sessions: {}, activeByProject: {}, events: {}, permissions: {}, elicitations: {}, composers: {},
  queues: {}, watched: {}, sending: {}, earlierLoaded: {}, errors: {}, sessionErrors: {}, starting: {}, warm: {},
  setError: (projectId, message) => set((state) => state.errors[projectId] === message ? state : ({ errors: { ...state.errors, [projectId]: message } })),
  setSessionError: (sessionId, message) => set((state) => (state.sessionErrors[sessionId] ?? null) === message
    ? state
    : ({ sessionErrors: { ...state.sessionErrors, [sessionId]: message } })),
  refreshCatalog: async (probe = false) => {
    const request = ++catalogRequest;
    try {
      const catalog = await acpCatalog(probe);
      if (request !== catalogRequest) return false;
      if (JSON.stringify(catalog) !== JSON.stringify(get().catalog)) set({ catalog });
      return true;
    } catch (error) {
      if (request === catalogRequest) throw error;
      return false;
    }
  },
  loadProject: async (projectId) => {
    const project = acpSlotProject(projectId);
    const sessions = await sessionReads(project, () => acpSessions(project));
    set((state) => ({ sessions: withLoaded(state.sessions, sessions) }));
  },
  loadSaved: async (slot) => {
    const project = acpSlotProject(slot);
    const surface = acpSlotSurface(slot);
    const page = await savedReads(`${project}\u0000${surface}`, () => acpSessionPage(project, { surface, limit: 1 }));
    set((state) => ({ sessions: withLoaded(state.sessions, page.sessions) }));
  },
  setSnapshot: (snapshot) => set((state) => (state.sessions[snapshot.session.id]?.lastSequence ?? -1) > snapshot.session.lastSequence ? state : ({
    sessions: { ...state.sessions, [snapshot.session.id]: snapshot.session },
    permissions: { ...state.permissions, [snapshot.session.id]: keepsPermissions(snapshot.session.status) ? snapshot.permissions : [] },
    elicitations: { ...state.elicitations, [snapshot.session.id]: snapshot.elicitations ?? [] },
  })),
  setActive: (projectId, id) => set((state) => {
    const previous = state.activeByProject[projectId];
    const activeByProject = { ...state.activeByProject, [projectId]: id };
    const composers = withSessionAgent(state, projectId, id);
    if (!previous || previous === id) return { activeByProject, composers };
    if (visibleIds({ activeByProject, watched: state.watched }).has(previous)) return { activeByProject, composers };
    return { activeByProject, composers, ...withoutEvents(state, previous), ...leftQueue(state, previous) };
  }),
  setComposer: (projectId, patch) => set((state) => ({ composers: { ...state.composers, [projectId]: { ...EMPTY_COMPOSER, ...state.composers[projectId], ...patch } } })),
  start: (projectId, agentId, workProjectId) => {
    const life = acpSlotLife(projectId);
    return singleStart(projectId, agentId, async () => {
      if (life.aborted) return;
      const project = acpSlotProject(projectId);
      const workspace = workProjectId ?? project;
      set((state) => ({ starting: { ...state.starting, [projectId]: true } }));
      try {
        const openId = get().activeByProject[projectId];
        const open = openId ? get().sessions[openId] : undefined;
        if (openId && open && ["ready", "auth_required"].includes(open.status)) {
          await acpDisconnect(project, openId);
        }
        const snapshot = await acpStartInSlot(projectId, workspace, agentId);
        const id = snapshot.session.id;
        if (life.aborted) {
          await removeAcpSession(project, id);
          return;
        }
        get().setSnapshot(snapshot);
        get().setActive(projectId, id);
        try {
          const page = await acpEvents(project, id, Math.max(0, snapshot.session.lastSequence - 300));
          set((state) => ({ events: { ...state.events, [id]: mergeAcpEvents(state.events[id] ?? [], page.events) } }));
        } catch {
          return;
        }
      } catch (error) {
        if (!life.aborted) throw error;
      } finally {
        set((state) => ({ starting: { ...state.starting, [projectId]: false } }));
      }
    });
  },
  open: async (projectId, id) => {
    const project = acpSlotProject(projectId);
    get().setActive(projectId, id);
    const snapshot = await acpSnapshot(project, id);
    get().setSnapshot(snapshot);
    if (get().activeByProject[projectId] === id) set((state) => ({ composers: withSessionAgent(state, projectId, id) }));
    const after = Math.max(0, snapshot.session.lastSequence - 300);
    const page = await acpEvents(project, id, after);
    set((state) => ({ events: { ...state.events, [id]: mergeAcpEvents(state.events[id] ?? [], page.events) } }));
  },
  loadEarlier: async (projectId, id) => {
    const first = get().events[id]?.[0]?.sequence ?? 1;
    if (first <= 1) return;
    const page = await acpEvents(acpSlotProject(projectId), id, Math.max(0, first - 301), Math.min(300, first - 1));
    set((state) => {
      const earlier = page.events.filter((event) => event.sequence < first);
      const all = [...earlier, ...(state.events[id] ?? [])];
      return {
        events: { ...state.events, [id]: all },
        earlierLoaded: { ...state.earlierLoaded, [id]: (state.earlierLoaded[id] ?? 0) + earlier.length },
      };
    });
  },
  resync: async (projectId, id) => {
    const project = acpSlotProject(projectId);
    const snapshot = await acpSnapshot(project, id);
    get().setSnapshot(snapshot);
    let after = get().events[id]?.at(-1)?.sequence ?? Math.max(0, snapshot.session.lastSequence - 300);
    for (let pageIndex = 0; pageIndex < 20; pageIndex++) {
      const page = await acpEvents(project, id, after);
      get().ingest(page.events);
      after = page.events.at(-1)?.sequence ?? after;
      if (!page.hasMore) break;
    }
  },
  ingest: (incoming) => set((state) => {
    const visible = visibleIds(state);
    const events = { ...state.events };
    const sessions = { ...state.sessions };
    let permissions = state.permissions;
    let elicitations = state.elicitations;
    const grouped = new Map<string, AcpEvent[]>();
    for (const event of incoming) {
      applySessionEvent(sessions, event);
      permissions = applyPermissionEvent(permissions, event);
      elicitations = applyElicitationEvent(elicitations, event);
      if (!visible.has(event.sessionId)) continue;
      const group = grouped.get(event.sessionId) ?? [];
      group.push(event);
      grouped.set(event.sessionId, group);
    }
    for (const [id, group] of grouped) {
      const pinned = (state.earlierLoaded[id] ?? 0) > 0;
      events[id] = mergeAcpEvents(events[id] ?? [], group, pinned ? MAX_PINNED_EVENTS : MAX_VISIBLE_EVENTS);
    }
    return { events, sessions, permissions, elicitations };
  }),
  watch: (sessionId) => {
    set((state) => ({ watched: { ...state.watched, [sessionId]: (state.watched[sessionId] ?? 0) + 1 } }));
    let released = false;
    return () => {
      if (released) return;
      released = true;
      set((state) => {
        const count = (state.watched[sessionId] ?? 1) - 1;
        const watched = { ...state.watched };
        if (count > 0) watched[sessionId] = count;
        else delete watched[sessionId];
        if (visibleIds({ activeByProject: state.activeByProject, watched }).has(sessionId)) return { watched };
        return { watched, ...withoutEvents(state, sessionId), ...leftQueue(state, sessionId) };
      });
    };
  },
  enqueue: (sessionId, draft) => {
    const id = `queued-${Date.now()}-${++queueCounter}`;
    const gatedBy = gatedSlots(sessionId);
    const item: AcpQueuedPrompt = gatedBy.length > 0 ? { ...draft, id, gatedBy } : { ...draft, id };
    set((state) => ({ queues: { ...state.queues, [sessionId]: [...(state.queues[sessionId] ?? []), item] } }));
    return id;
  },
  removeQueued: (sessionId, id) => set((state) => {
    const queue = state.queues[sessionId] ?? [];
    const next = queue.filter((item) => item.id !== id);
    return next.length === queue.length ? state : { queues: { ...state.queues, [sessionId]: next } };
  }),
  retryQueued: async (projectId, sessionId, id) => {
    set((state) => ({
      queues: {
        ...state.queues,
        [sessionId]: (state.queues[sessionId] ?? []).map((item) => (item.id === id ? { ...item, failed: false } : item)),
      },
    }));
    get().setSessionError(sessionId, null);
    await get().dispatchQueued(projectId, sessionId);
  },
  forgetSession: (projectId, sessionId) => {
    const session = get().sessions[sessionId];
    set((state) => {
      const drop = <T,>(record: Record<string, T>): Record<string, T> => {
        const { [sessionId]: _gone, ...rest } = record;
        return rest;
      };
      return {
        sessions: drop(state.sessions),
        permissions: drop(state.permissions),
        elicitations: drop(state.elicitations),
        queues: drop(state.queues),
        sending: drop(state.sending),
        watched: drop(state.watched),
        sessionErrors: drop(state.sessionErrors),
        warm: drop(state.warm),
        ...withoutEvents(state, sessionId),
        activeByProject: Object.values(state.activeByProject).includes(sessionId)
          ? Object.fromEntries(
            Object.entries(state.activeByProject).map(([key, id]) => [key, id === sessionId ? null : id]),
          )
          : state.activeByProject,
      };
    });
    const composerId = acpComposerId(projectId, session?.agentId ?? null, sessionId);
    const drafts = useComposerDrafts.getState();
    drafts.setText(composerId, "");
    drafts.setAttachments(composerId, []);
    drafts.clearContext(composerId);
  },
  sendPrompt: async (slot, sessionId, draft, gatedBy = []) => {
    const projectId = acpSlotProject(slot);
    const required = new Set([...gatedBy, ...gatedSlots(sessionId)]);
    const adjust = (delta: number) => set((state) => {
      const count = Math.max(0, (state.sending[sessionId] ?? 0) + delta);
      const sending = { ...state.sending };
      if (count > 0) sending[sessionId] = count;
      else delete sending[sessionId];
      return { sending };
    });
    adjust(1);
    try {
      const [{ flushOpenFilesToDisk }, { SaveFlushError }] = await Promise.all([
        import("@/lib/external-file-changes"),
        import("@/store/save-flush-error"),
      ]);
      try {
        await flushOpenFilesToDisk(projectId, "save before agent prompt");
      } catch (error) {
        if (error instanceof SaveFlushError) return false;
        throw error;
      }
      if (!get().sessions[sessionId] || !(await passesPromptGates(sessionId, required))) return false;
      get().setSessionError(sessionId, null);
      if (promptPrep && !(await promptPrep(sessionId))) return false;
      const session = get().sessions[sessionId];
      if (!session) return false;
      await syncPdfReviewFlag();
      const before = session.lastSequence;
      const prompt = await promptContext(projectId, sessionId, draft);
      if (!prompt) return false;
      const { context, selections } = prompt;
      let delivered = false;
      try {
        const [{ toPromptInput }, { useFilesStore }] = await Promise.all([
          import("@/components/ai/acp/acp-attachments"),
          import("@/store/files"),
        ]);
        const files = useFilesStore.getState();
        const input = await toPromptInput({ ...draft, selections }, session, files.projectId === projectId ? files.tree : null);
        get().setSnapshot(await acpPrompt(projectId, sessionId, input));
        for (const [key, id] of Object.entries(get().activeByProject)) {
          if (id === sessionId) get().setError(key, null);
        }
        delivered = !(await promptDropped(projectId, sessionId, before));
      } catch (error) {
        await get().resync(projectId, sessionId).catch(() => {});
        const status = get().sessions[sessionId]?.status;
        if (status !== "auth_required") {
          const { promptErrorMessage } = await import("@/components/ai/acp/acp-attachments");
          get().setSessionError(sessionId, promptErrorMessage(error) ?? acpError(error));
        }
        delivered = await deliveredDespite(error, projectId, sessionId, before);
      }
      if (delivered) markComposerContextSent(projectId, context);
      return delivered;
    } finally {
      adjust(-1);
      if (!get().sending[sessionId]) void get().dispatchQueued(projectId, sessionId);
    }
  },
  startWithPrompt: async (projectId, agentId, draft, workProjectId) => {
    const life = acpSlotLife(projectId);
    await get().start(projectId, agentId, workProjectId);
    const id = get().activeByProject[projectId];
    if (!id || life.aborted) return;
    get().enqueue(id, draft);
    if (get().sessions[id]?.status === "ready") await get().dispatchQueued(projectId, id);
  },
  dispatchQueued: async (projectId, sessionId) => {
    const queue = get().queues[sessionId] ?? [];
    const head = queue[0];
    if (!head || head.failed || queue.some((item) => item.sending)) return;
    if (get().sessions[sessionId]?.status !== "ready") return;
    const mark = (patch: Partial<AcpQueuedPrompt>) => set((state) => ({
      queues: { ...state.queues, [sessionId]: (state.queues[sessionId] ?? []).map((item) => item.id === head.id ? { ...item, ...patch } : item) },
    }));
    mark({ sending: true });
    const { id: _id, sending: _sending, failed: _failed, gatedBy, ...draft } = head;
    const sent = await get().sendPrompt(projectId, sessionId, draft, gatedBy);
    if (sent) {
      get().removeQueued(sessionId, head.id);
      await get().dispatchQueued(projectId, sessionId);
    } else {
      mark({ sending: false, failed: true });
    }
  },
  steerQueued: async (projectId, sessionId, id) => {
    const item = get().queues[sessionId]?.find((entry) => entry.id === id);
    const session = get().sessions[sessionId];
    if (!item || item.sending || item.failed || session?.status !== "running" || !session.capabilities.steering) return;
    if (item.attachments.length > 0 || item.selections.length > 0 || item.skill || item.context?.length) return;
    const mark = (patch: Partial<AcpQueuedPrompt>) => set((state) => ({
      queues: { ...state.queues, [sessionId]: (state.queues[sessionId] ?? []).map((entry) => entry.id === id ? { ...entry, ...patch } : entry) },
    }));
    mark({ sending: true });
    try {
      const outcome = await acpSteer(acpSlotProject(projectId), sessionId, withoutFunctionKeyText(item.text));
      if (outcome === "injected") get().removeQueued(sessionId, id);
      else mark({ sending: false });
      await get().resync(projectId, sessionId).catch(() => {});
      await get().dispatchQueued(projectId, sessionId);
    } catch (error) {
      const unsettled = steerUnsettled(error);
      mark(unsettled ? { sending: false, failed: true } : { sending: false });
      get().setSessionError(sessionId, acpError(error));
      if (!unsettled) void get().dispatchQueued(projectId, sessionId);
    }
  },
  applySummary: (summary) => set((state) => {
    const session = state.sessions[summary.sessionId];
    if (!session || summary.lastSequence <= session.lastSequence) return state;
    return {
      sessions: {
        ...state.sessions,
        [summary.sessionId]: {
          ...session,
          title: session.titleLocked ? session.title : summary.title,
          status: summary.status,
          updatedAt: summary.updatedAt,
          lastSequence: summary.lastSequence,
        },
      },
    };
  }),
  releaseProject: async (projectId, left) => {
    const starting = [...startsUnderWay.keys()].filter((slot) => acpSlotProject(slot) === projectId);
    const started = starting.map((slot) => get().releaseSlot(slot, left));
    const state = get();
    const idle = Object.values(state.sessions).filter((session) =>
      session.projectId === projectId
      && !isDelegatedSession(session)
      && (session.status === "ready" || session.status === "auth_required")
      && !state.sending[session.id]
      && !state.queues[session.id]?.some((item) => !item.failed));
    await Promise.all([...started, ...idle.map((session) => acpDisconnect(projectId, session.id).catch(() => {}))]);
  },
  releaseSlot: async (slot, left) => {
    const start = startsUnderWay.get(slot);
    if (start) {
      await start.done.catch(() => {});
      if (left && !left()) return;
    }
    const state = get();
    const id = state.activeByProject[slot];
    const session = id ? state.sessions[id] : undefined;
    if (!id || !session) return;
    const idle = (session.status === "ready" || session.status === "auth_required")
      && !state.sending[id]
      && !state.queues[id]?.some((item) => !item.failed);
    if (idle) await acpDisconnect(acpSlotProject(slot), id).catch(() => {});
  },
  closeSlot: async (slot) => {
    slotLives.get(slot)?.abort();
    slotLives.delete(slot);
    if (startsUnderWay.delete(slot)) void acpCancelStartInSlot(slot).catch(() => {});
    const id = get().activeByProject[slot];
    if (!id) return;
    set((state) => unsentQueue(state, id));
    await stopAcpSession(slot, id);
    if (get().activeByProject[slot] === id) get().setActive(slot, null);
  },
}));

registerAttachmentHolder(() => {
  const refs = new Set<string>();
  for (const queue of Object.values(useAcpSessionsStore.getState().queues)) {
    for (const prompt of queue) {
      for (const attachment of prompt.attachments) {
        if (attachment.sha256) refs.add(attachment.sha256);
        for (const page of attachment.pageImages ?? []) refs.add(page.sha256);
      }
    }
  }
  return refs;
});

export function useAcpSessionView(sessionId: string | null): AcpSession | undefined {
  const shown = useRef<AcpSession | undefined>(undefined);
  return useAcpSessionsStore((state) => {
    const next = sessionId ? state.sessions[sessionId] : undefined;
    if (sameSessionView(shown.current, next)) return shown.current;
    shown.current = next;
    return next;
  });
}

function mayHaveChangedFiles(event: AcpEvent): boolean {
  return event.kind === "turn_complete" || (event.kind === "tool_call_update" && event.data.status === "completed");
}

function steerUnsettled(error: unknown): boolean {
  const code = decodeAppError(error)?.code;
  return code === "acp.steer.refused" || code === "acp.steer.unanswered";
}

function endsTurn(event: AcpEvent): boolean {
  return event.kind === "turn_complete" || (event.kind === "status" && event.data.status === "ready");
}

let listenerCount = 0;
let stopListeners: (() => void) | undefined;
let listenerPromise: Promise<void> | undefined;
let queued: AcpEvent[] = [];
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let stopWhenSent: (() => void) | undefined;

function statusForEvent(
  event: AcpEvent,
  current: AcpSession["status"],
): AcpSession["status"] {
  if (event.kind === "user_message" && event.data.steered !== true) return "running";
  if (event.kind === "turn_complete") return "ready";
  if (event.kind === "status" && typeof event.data.status === "string") {
    return event.data.status as AcpSession["status"];
  }
  return current;
}

async function answerBufferRequest({ requestId, projectId, path }: AcpBufferRequest): Promise<void> {
  try {
    const { bufferContent } = await import("@/components/ai/acp/acp-buffers");
    await acpBufferReply(requestId, bufferContent(projectId, path));
  } catch {
    await acpBufferReply(requestId, null).catch(() => {});
  }
}

function worksInChatTree(sessionId: string): boolean {
  const path = useAcpSessionsStore.getState().sessions[sessionId]?.projectPath;
  return !!path && Object.values(useChatTreesStore.getState().trees).some((trees) => trees.some((tree) => tree.root === path));
}

function applyEventBatch(batch: AcpEvent[]): void {
  const store = useAcpSessionsStore.getState();
  store.ingest(batch);
  const refreshed = new Set<string>();
  for (const event of batch) if (event.kind === "status" || event.kind === "turn_complete") {
    if (refreshed.has(event.sessionId)) continue;
    refreshed.add(event.sessionId);
    void acpSnapshot(event.projectId, event.sessionId).then(useAcpSessionsStore.getState().setSnapshot).catch(() => {});
  }
  const ended = new Map<string, string>();
  for (const event of batch) if (endsTurn(event)) ended.set(event.sessionId, event.projectId);
  for (const [sessionId, projectId] of ended) {
    if (store.queues[sessionId]?.length) void useAcpSessionsStore.getState().dispatchQueued(projectId, sessionId);
  }
  const changed = batch.filter((event) => mayHaveChangedFiles(event) && !worksInChatTree(event.sessionId));
  for (const projectId of new Set(changed.map((event) => event.projectId))) {
    refreshOpenFilesFromDisk(projectId);
  }
}

function flushEventBatch(): void {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = undefined;
  const batch = queued;
  queued = [];
  if (batch.length > 0) applyEventBatch(batch);
}

function queueWaitsForTurn(state: Pick<AcpState, "queues" | "sessions">): boolean {
  return Object.entries(state.queues).some(([sessionId, queue]) =>
    QUEUE_FLUSHES_ITSELF.has(state.sessions[sessionId]?.status ?? "") && queue.some((item) => !item.failed));
}

function detachListeners(): void {
  stopWhenSent?.();
  stopWhenSent = undefined;
  flushEventBatch();
  stopListeners?.();
  stopListeners = undefined;
  listenerPromise = undefined;
}

export async function attachAcpListeners(): Promise<() => void> {
  listenerCount++;
  stopWhenSent?.();
  stopWhenSent = undefined;
  listenerPromise ??= (async () => {
    const stops: (() => void)[] = [];
    const collectStop = async (registration: Promise<() => void>) => {
      stops.push(await registration);
    };
    try {
      await collectStop(onAcpEvent((event) => {
        queued.push(event);
        if (flushTimer) return;
        flushTimer = setTimeout(flushEventBatch, 32);
      }));
      await collectStop(onAcpResync(() => {
        const state = useAcpSessionsStore.getState();
        for (const [project, id] of Object.entries(state.activeByProject)) if (id) void state.resync(project, id).catch(() => {});
      }));
      await collectStop(onAcpSession((summary) => {
        flushEventBatch();
        useAcpSessionsStore.getState().applySummary(summary);
      }));
      await collectStop(onAcpBufferRequest((request) => void answerBufferRequest(request)));
    } catch (error) {
      for (const stop of stops) stop();
      throw error;
    }
    stops.push(useAcpSessionsStore.subscribe((state, previous) => {
      for (const [sessionId, session] of Object.entries(state.sessions)) {
        if (session.status !== "ready" || previous.sessions[sessionId]?.status === "ready") continue;
        const head = state.queues[sessionId]?.[0];
        if (!head || head.sending || head.failed) continue;
        queueMicrotask(() => void useAcpSessionsStore.getState().dispatchQueued(session.projectId, sessionId));
      }
    }));
    stopListeners = () => { for (const stop of stops) stop(); };
  })().catch((error: unknown) => { listenerPromise = undefined; throw error; });
  try { await listenerPromise; } catch (error) { listenerCount--; throw error; }
  return () => {
    listenerCount--;
    if (listenerCount > 0) return;
    if (!queueWaitsForTurn(useAcpSessionsStore.getState())) {
      detachListeners();
      return;
    }
    stopWhenSent ??= useAcpSessionsStore.subscribe((state) => {
      if (listenerCount === 0 && !queueWaitsForTurn(state)) detachListeners();
    });
  };
}
