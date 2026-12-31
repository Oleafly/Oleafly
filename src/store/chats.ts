import { create } from "zustand";
import { isTauri } from "@tauri-apps/api/core";
import type { EffortLevel } from "@oleafly/ai-core";
import type { AttachmentKind, StoredAttachmentRef } from "@/components/ai/composer/types";
import { agentThreadDelete } from "@/lib/agent-backend";
import type { TurnChanges } from "@/lib/agent-turns";
import { attachmentGc } from "@/lib/attachments";
import type { WebSetting } from "@/lib/chat-settings";
import type { ComposerContextItem } from "@/lib/composer-context";
import { logError } from "@/lib/log";
import { chatDelete, chatRead, chatSave, chatsLoad } from "@/lib/tauri";
import { queuedAttachmentRefs, useAgentTurnsStore } from "@/store/agent-turns";
import { draftAttachmentRefs } from "@/store/composer-drafts";

export interface ToolEntry {
  id?: string;
  name: string;
  status: "running" | "done" | "error";
  output?: string;
  input?: string;
  image?: string;
  imageRef?: StoredAttachmentRef;
  code?: string;
  approval?: "approved" | "rejected";
  diffs?: ToolDiff[];
  kind?: string;
  meta?: string;
  startedAt?: number;
  endedAt?: number;
  interrupted?: boolean;
  approvalOutcome?: "approved" | "approvedProject" | "approvedAlways" | "declined" | "declinedAlways" | "dismissed";
}

export interface ToolDiff {
  path: string;
  oldText: string | null;
  newText: string | null;
  truncated?: boolean;
}

export interface ChatTurnChanges extends TurnChanges {
  committed?: Record<string, string>;
}

export interface AttachmentMeta {
  name: string;
  mediaType: string;
  sha256?: string;
  size?: number;
  pages?: number;
  kind?: AttachmentKind;
  hasText?: boolean;
  pageImages?: StoredAttachmentRef[];
}

export interface SubagentEntry {
  id: string;
  label: string;
  state: string;
  detail?: string;
  runtime?: string;
  sessionId?: string;
  providerId?: string;
  modelId?: string;
  agentId?: string;
}

export type ChatPlanNote = "missing" | "unchanged";

export type TurnRunStatus = "running" | "done" | "failed" | "cancelled" | "stopped";

export interface TurnTiming {
  startedAt: number | null;
  endedAt?: number;
  workMs?: number;
  status: TurnRunStatus;
  continued?: boolean;
}

export interface InterimTextRun {
  id: string;
  text: string;
  beforeTool: number;
}

export interface ChatMessage {
  id?: string;
  role: "user" | "assistant";
  content: string;
  createdAt?: number;
  subagents?: SubagentEntry[];
  checkpointOid?: string;
  checkpointRestored?: boolean;
  turnChanges?: ChatTurnChanges;
  toolCalls?: ToolEntry[];
  attachments?: AttachmentMeta[];
  steered?: boolean;
  skillId?: string;
  skill?: { id: string; name: string };
  mentions?: string[];
  context?: ComposerContextItem[];
  notices?: string[];
  planNote?: ChatPlanNote;
  compileFix?: true;
  reasoning?: string;
  reasoningMs?: number;
  failed?: boolean;
  turnId?: string;
  reasoningBlocks?: ReasoningBlockData[];
  turn?: TurnTiming;
  interimText?: InterimTextRun[];
  answerBeforeTool?: number;
  textMarks?: TextMark[];
}

export interface TextMark {
  end: number;
  beforeTool: number;
}

export interface ReasoningBlockData {
  id?: string;
  text: string;
  ms?: number;
  beforeTool: number;
}

export interface ChatUsage {
  inputTokens: number;
  outputTokens: number;
  steps: number;
  runs: number;
  estimatedUsd?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  context?: { used: number; size: number };
}

export interface ChatModel {
  providerId: string;
  modelId: string;
  name: string;
}

export function sameChatModel(left: ChatModel | undefined, right: ChatModel): boolean {
  return left?.providerId === right.providerId && left.modelId === right.modelId && left.name === right.name;
}

export interface StoredChat {
  id: string;
  projectId: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
  headOid: string | null;
  usage?: ChatUsage;
  threadId?: string;
  effort?: EffortLevel;
  web?: WebSetting;
  model?: ChatModel;
  stub?: boolean;
  messageCount?: number;
  scope?: string;
}

export type ChatSaveProblem = "tooLarge";

interface UsageDelta {
  inputTokens: number;
  outputTokens: number;
  steps: number;
  estimatedUsd?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  context?: { used: number; size: number };
}

export const WORKSPACE_CHAT_SCOPE = "workspace";

export interface ShownChats {
  projectId: string | null;
  chats: StoredChat[];
  activeId: string | null;
  skippedOnLoad: number;
  owner?: string;
}

const EMPTY_SHOWN: ShownChats = { projectId: null, chats: [], activeId: null, skippedOnLoad: 0 };

interface ChatsState {
  projectId: string | null;
  chats: StoredChat[];
  activeId: string | null;
  skippedOnLoad: number;
  shownByScope: Readonly<Record<string, ShownChats>>;
  saveProblems: Readonly<Record<string, ChatSaveProblem>>;
  load: (projectId: string, scope?: string, owner?: string) => Promise<void>;
  create: (
    projectId: string,
    headOid: string | null,
    settings?: { effort?: EffortLevel; web?: WebSetting; model?: ChatModel },
    scope?: string,
  ) => StoredChat;
  saveMessages: (
    chatId: string,
    messages: ChatMessage[],
    opts?: { index?: boolean; projectId?: string; scope?: string },
  ) => void;
  patchTitleIfEmpty: (chatId: string, title: string, scope?: string) => void;
  renameChat: (chatId: string, title: string, scope?: string) => void;
  addUsage: (chatId: string, delta: UsageDelta, scope?: string) => void;
  addUsageForProject: (projectId: string, chatId: string, delta: UsageDelta) => Promise<void>;
  setChatSettings: (
    chatId: string,
    patch: { effort?: EffortLevel | null; web?: WebSetting | null; model?: ChatModel },
    scope?: string,
  ) => void;
  setChatCost: (chatId: string, usd: number, scope?: string) => void;
  loadChatBody: (chatId: string, scope?: string) => Promise<StoredChat | null>;
  remove: (chatId: string, opts?: { deleteThread?: boolean; scope?: string }) => void;
  setThreadId: (chatId: string, threadId: string, scope?: string) => void;
  setActive: (chatId: string | null, scope?: string) => void;
  byId: (chatId: string, scope?: string) => StoredChat | undefined;
  forgetScope: (scope: string) => void;
  live: Record<string, ChatMessage[]>;
  setLive: (chatId: string, messages: ChatMessage[]) => void;
  clearLive: (chatId: string) => void;
  liveOrSaved: (chatId: string, scope?: string) => ChatMessage[] | undefined;
}

type ShownState = Pick<
  ChatsState,
  "projectId" | "chats" | "activeId" | "skippedOnLoad" | "shownByScope"
>;

export function shownChats(state: ShownState, scope: string = WORKSPACE_CHAT_SCOPE): ShownChats {
  if (scope === WORKSPACE_CHAT_SCOPE) {
    return {
      projectId: state.projectId,
      chats: state.chats,
      activeId: state.activeId,
      skippedOnLoad: state.skippedOnLoad,
    };
  }
  return state.shownByScope[scope] ?? EMPTY_SHOWN;
}

export function chatsShownElsewhere(state: ShownState, scope: string): Set<string> {
  const shown = new Set<string>();
  const views: [string, ShownChats][] = [[WORKSPACE_CHAT_SCOPE, shownChats(state)], ...Object.entries(state.shownByScope)];
  for (const [key, view] of views) if (key !== scope) shown.add(view.activeId ?? key);
  return shown;
}

function withShown(
  state: ShownState,
  scope: string,
  patch: Partial<ShownChats>,
): Partial<ShownState> {
  if (scope === WORKSPACE_CHAT_SCOPE) return patch;
  return {
    shownByScope: {
      ...state.shownByScope,
      [scope]: { ...(state.shownByScope[scope] ?? EMPTY_SHOWN), ...patch },
    },
  };
}

function shownProjects(state: ShownState): Set<string> {
  const projects = new Set<string>();
  if (state.projectId) projects.add(state.projectId);
  for (const shown of Object.values(state.shownByScope)) if (shown.projectId) projects.add(shown.projectId);
  return projects;
}

function ownedChats(chats: StoredChat[], owner: string | undefined): StoredChat[] {
  return chats.every((chat) => chat.scope === owner) ? chats : chats.filter((chat) => chat.scope === owner);
}

function publishChats(state: ShownState, projectId: string, chats: StoredChat[]): Partial<ShownState> {
  const patch: Partial<ShownState> = state.projectId === projectId ? { chats: ownedChats(chats, undefined) } : {};
  const scoped = Object.entries(state.shownByScope).filter(([, shown]) => shown.projectId === projectId);
  if (scoped.length > 0) {
    patch.shownByScope = {
      ...state.shownByScope,
      ...Object.fromEntries(scoped.map(([key, shown]) => [key, { ...shown, chats: ownedChats(chats, shown.owner) }])),
    };
  }
  return patch;
}

function publishAndShow(
  state: ShownState,
  projectId: string,
  chats: StoredChat[],
  scope: string,
  patch: Partial<ShownChats>,
): Partial<ShownState> {
  const published = publishChats(state, projectId, chats);
  return { ...published, ...withShown({ ...state, ...published }, scope, patch) };
}

function scopedChatIds(state: ShownState, except: string): Set<string> {
  const ids = new Set<string>();
  for (const [key, shown] of Object.entries(state.shownByScope)) {
    if (key === except) continue;
    for (const chat of shown.chats) ids.add(chat.id);
  }
  if (except !== WORKSPACE_CHAT_SCOPE) for (const chat of state.chats) ids.add(chat.id);
  return ids;
}

function keepLive(
  live: Record<string, ChatMessage[]>,
  keep: ReadonlySet<string>,
): Record<string, ChatMessage[]> {
  return Object.fromEntries(Object.entries(live).filter(([chatId]) => keep.has(chatId)));
}

const legacyKey = (pid: string) => `oleafly.chats.${pid}`;

const MAX_BROWSER_CHATS_PER_PROJECT = 50;
const MAX_CACHED_PROJECTS = 4;
const MAX_REMEMBERED_MIGRATIONS = 16;
const CHAT_TOO_LARGE = "[chat_too_large]";
const MAX_CHAT_JSON_LENGTH = 8 * 1024 * 1024;

const migratedLegacy = new Set<string>();

function rememberMigration(projectId: string) {
  migratedLegacy.delete(projectId);
  migratedLegacy.add(projectId);
  if (migratedLegacy.size > MAX_REMEMBERED_MIGRATIONS) {
    const oldest = migratedLegacy.values().next().value;
    if (oldest) migratedLegacy.delete(oldest);
  }
}

function parseChats(raw: string | null): StoredChat[] {
  if (!raw) return [];
  try {
    const arr: StoredChat[] = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

function readLegacyLocal(pid: string): StoredChat[] {
  try {
    return parseChats(localStorage.getItem(legacyKey(pid)));
  } catch {
    return [];
  }
}

function clearLegacyLocal(pid: string) {
  try {
    localStorage.removeItem(legacyKey(pid));
  } catch {
    /* ignore */
  }
}

function notify(name: string, detail?: unknown) {
  try {
    window.dispatchEvent(new CustomEvent(name, { detail }));
  } catch {
    /* non-browser / test env */
  }
}

export function chatForDisk(chat: StoredChat): StoredChat {
  let changed = false;
  const messages = chat.messages.map((message) => {
    if (!message.toolCalls?.some((tool) => tool.image && tool.imageRef)) return message;
    changed = true;
    return {
      ...message,
      toolCalls: message.toolCalls.map((tool) => {
        if (!(tool.image && tool.imageRef)) return tool;
        const { image: _image, ...rest } = tool;
        return rest;
      }),
    };
  });
  return changed ? { ...chat, messages } : chat;
}

export function chatAttachmentRefs(chats: readonly StoredChat[]): Set<string> {
  const refs = new Set<string>();
  for (const chat of chats) {
    for (const message of chat.messages) addMessageRefs(refs, message);
  }
  return refs;
}

export function messageAttachmentRefs(messages: readonly ChatMessage[]): Set<string> {
  const refs = new Set<string>();
  for (const message of messages) addMessageRefs(refs, message);
  return refs;
}

function addMessageRefs(refs: Set<string>, message: ChatMessage): void {
  for (const attachment of message.attachments ?? []) {
    if (attachment.sha256) refs.add(attachment.sha256);
    for (const page of attachment.pageImages ?? []) refs.add(page.sha256);
  }
  for (const tool of message.toolCalls ?? []) {
    if (tool.imageRef) refs.add(tool.imageRef.sha256);
  }
}

export function chatMessageCount(chat: StoredChat): number {
  return chat.stub ? (chat.messageCount ?? 0) : chat.messages.length;
}

function capChats(chats: StoredChat[]): StoredChat[] {
  if (chats.length <= MAX_BROWSER_CHATS_PER_PROJECT) return chats;
  return [...chats]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_BROWSER_CHATS_PER_PROJECT);
}

function persistBrowser(pid: string, chats: StoredChat[]): void {
  const capped = capChats(chats);
  try {
    localStorage.setItem(legacyKey(pid), JSON.stringify(capped));
  } catch {
    try {
      const trimmed = [...capped]
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, Math.max(1, Math.floor(MAX_BROWSER_CHATS_PER_PROJECT / 2)));
      localStorage.setItem(legacyKey(pid), JSON.stringify(trimmed));
    } catch {
      notify("oleafly:chats-quota-exceeded");
    }
  }
}

const browserChains = new Map<string, Promise<void>>();

function queueBrowserPersist(projectId: string, chats: StoredChat[]): Promise<void> {
  const previous = browserChains.get(projectId) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(() => persistBrowser(projectId, chats));
  browserChains.set(projectId, next);
  const cleanup = () => {
    if (browserChains.get(projectId) === next) browserChains.delete(projectId);
  };
  void next.then(cleanup, cleanup);
  return next;
}

const pendingSaves = new Map<string, { index: boolean; chat: StoredChat | undefined }>();
const runningSaves = new Map<string, Promise<void>>();

function saveKey(projectId: string, chatId: string): string {
  return `${projectId}\u0000${chatId}`;
}

function setSaveProblem(chatId: string, problem: ChatSaveProblem | null) {
  useChatsStore.setState((state) => {
    if (problem === null) {
      if (!(chatId in state.saveProblems)) return state;
      const { [chatId]: _cleared, ...rest } = state.saveProblems;
      return { saveProblems: rest };
    }
    if (state.saveProblems[chatId] === problem) return state;
    return { saveProblems: { ...state.saveProblems, [chatId]: problem } };
  });
}

function isChatTooLarge(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes(CHAT_TOO_LARGE);
}

async function drainSaves(projectId: string, chatId: string, key: string): Promise<void> {
  for (;;) {
    const job = pendingSaves.get(key);
    if (!job) return;
    pendingSaves.delete(key);
    const chat = memoryByProject.get(projectId)?.find((candidate) => candidate.id === chatId) ?? job.chat;
    if (!chat || chat.stub) continue;
    const json = JSON.stringify(chatForDisk(chat));
    if (json.length > MAX_CHAT_JSON_LENGTH) {
      setSaveProblem(chatId, "tooLarge");
      continue;
    }
    try {
      await chatSave(projectId, chatId, json, job.index);
      setSaveProblem(chatId, null);
    } catch (error) {
      if (isChatTooLarge(error)) {
        setSaveProblem(chatId, "tooLarge");
      } else {
        void logError("save chat", error);
        notify("oleafly:chat-save-failed", { chatId });
      }
    }
  }
}

function queueChatSave(projectId: string, chatId: string, index = true, chat?: StoredChat): void {
  const key = saveKey(projectId, chatId);
  const pending = pendingSaves.get(key);
  pendingSaves.set(key, { index: Boolean(pending?.index) || index, chat });
  if (runningSaves.has(key)) return;
  const run = drainSaves(projectId, chatId, key).finally(() => {
    runningSaves.delete(key);
  });
  runningSaves.set(key, run);
}

function persistChange(projectId: string, chatId: string, chats: StoredChat[], index = true) {
  if (isTauri()) queueChatSave(projectId, chatId, index, chats.find((candidate) => candidate.id === chatId));
  else void queueBrowserPersist(projectId, chats);
}

async function collectAttachments(projectId: string, remaining: readonly StoredChat[]) {
  if (!loadedFromDisk.has(projectId)) return;
  if (remaining.some((chat) => chat.stub)) return;
  const keep = new Set([
    ...chatAttachmentRefs(remaining),
    ...Object.values(useChatsStore.getState().live).flatMap((messages) => [...messageAttachmentRefs(messages)]),
    ...draftAttachmentRefs(projectId),
    ...queuedAttachmentRefs(),
  ]);
  try {
    await attachmentGc(projectId, [...keep]);
  } catch (error) {
    void logError("collect attachments", error);
  }
}

async function readAll(pid: string): Promise<{ chats: StoredChat[]; skipped: number; fromDisk: boolean }> {
  if (!isTauri()) return { chats: readLegacyLocal(pid), skipped: 0, fromDisk: false };
  try {
    const loaded = await chatsLoad(pid);
    let chats = parseChats(loaded.json);
    if (chats.length === 0 && !migratedLegacy.has(pid)) {
      const legacy = readLegacyLocal(pid);
      if (legacy.length > 0) {
        chats = legacy;
        const writes = await Promise.allSettled(
          legacy.map((chat) => chatSave(pid, chat.id, JSON.stringify(chatForDisk(chat)), true)),
        );
        if (writes.every((write) => write.status === "fulfilled")) clearLegacyLocal(pid);
      }
      rememberMigration(pid);
    }
    return { chats, skipped: loaded.skipped, fromDisk: true };
  } catch (error) {
    void logError("load chats", error);
    return { chats: readLegacyLocal(pid), skipped: 0, fromDisk: false };
  }
}

export async function savedChatIds(projectId: string): Promise<ReadonlySet<string> | null> {
  const remembered = () => (memoryByProject.get(projectId) ?? []).map((chat) => chat.id);
  if (!isTauri()) return new Set([...readLegacyLocal(projectId).map((chat) => chat.id), ...remembered()]);
  try {
    const loaded = await chatsLoad(projectId);
    return new Set([...parseChats(loaded.json).map((chat) => chat.id), ...remembered()]);
  } catch {
    return null;
  }
}

function newId() {
  return `chat_${Date.now()}_${crypto.randomUUID().slice(0, 6)}`;
}

export const NEW_CHAT_TITLE = "New chat";

function titleFrom(text: string) {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > 60 ? `${t.slice(0, 60)}…` : t || NEW_CHAT_TITLE;
}

const memoryByProject = new Map<string, StoredChat[]>();

const loadedFromDisk = new Set<string>();
const removedChats = new Set<string>();

function cacheProjectChats(projectId: string, chats: StoredChat[]) {
  memoryByProject.delete(projectId);
  memoryByProject.set(projectId, chats);
  const shown = shownProjects(useChatsStore.getState());
  for (const candidate of memoryByProject.keys()) {
    if (memoryByProject.size <= MAX_CACHED_PROJECTS) break;
    if (candidate === projectId || shown.has(candidate)) continue;
    memoryByProject.delete(candidate);
    loadedFromDisk.delete(candidate);
  }
}

function mergeLoaded(projectId: string, cached: readonly StoredChat[], disk: readonly StoredChat[]): StoredChat[] {
  const byId = new Map<string, StoredChat>();
  for (const chat of disk) if (!removedChats.has(saveKey(projectId, chat.id))) byId.set(chat.id, chat);
  for (const chat of cached) byId.set(chat.id, chat);
  return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

function nonNegative(value: number | undefined): number {
  return Math.max(0, value || 0);
}

function applyUsage(chats: StoredChat[], chatId: string, delta: UsageDelta): StoredChat[] {
  return chats.map((chat) => {
    if (chat.id !== chatId) return chat;
    const previous = chat.usage ?? {
      inputTokens: 0,
      outputTokens: 0,
      steps: 0,
      runs: 0,
      estimatedUsd: 0,
    };
    const usage: ChatUsage = {
      inputTokens: previous.inputTokens + nonNegative(delta.inputTokens),
      outputTokens: previous.outputTokens + nonNegative(delta.outputTokens),
      steps: previous.steps + nonNegative(delta.steps),
      runs: previous.runs + 1,
      estimatedUsd: (previous.estimatedUsd ?? 0) + nonNegative(delta.estimatedUsd),
    };
    if (previous.cacheReadTokens !== undefined || delta.cacheReadTokens !== undefined) {
      usage.cacheReadTokens = nonNegative(previous.cacheReadTokens) + nonNegative(delta.cacheReadTokens);
    }
    if (previous.cacheWriteTokens !== undefined || delta.cacheWriteTokens !== undefined) {
      usage.cacheWriteTokens =
        nonNegative(previous.cacheWriteTokens) + nonNegative(delta.cacheWriteTokens);
    }
    const context = delta.context ?? previous.context;
    if (context) usage.context = { ...context };
    return { ...chat, usage };
  });
}

const loadSeq = new Map<string, number>();

export const useChatsStore = create<ChatsState>((set, get) => {
  const shown = (scope: string = WORKSPACE_CHAT_SCOPE) => shownChats(get(), scope);
  const current = (projectId: string, scope?: string) =>
    memoryByProject.get(projectId) ?? shown(scope).chats;

  const publish = (projectId: string, chats: StoredChat[]) => {
    set((state) => publishChats(state, projectId, chats));
  };

  const update = (
    projectId: string,
    chatId: string,
    chats: StoredChat[],
    opts?: { index?: boolean; sort?: boolean },
  ) => {
    const next = opts?.sort ? [...chats].sort((a, b) => b.updatedAt - a.updatedAt) : chats;
    cacheProjectChats(projectId, next);
    persistChange(projectId, chatId, next, opts?.index ?? true);
    publish(projectId, next);
  };

  return {
    projectId: null,
    chats: [],
    activeId: null,
    skippedOnLoad: 0,
    shownByScope: {},
    saveProblems: {},

    load: async (projectId, scope = WORKSPACE_CHAT_SCOPE, owner) => {
      const my = (loadSeq.get(scope) ?? 0) + 1;
      loadSeq.set(scope, my);
      const loaded = await readAll(projectId);
      const cached = memoryByProject.get(projectId);
      const chats = cached ? mergeLoaded(projectId, cached, loaded.chats) : loaded.chats;
      cacheProjectChats(projectId, chats);
      if (loaded.fromDisk) loadedFromDisk.add(projectId);
      if (my !== loadSeq.get(scope)) return;
      const workspace = scope === WORKSPACE_CHAT_SCOPE;
      const shownList = ownedChats(chats, workspace ? undefined : owner);
      set((state) => {
        const previous = shownChats(state, scope);
        const same = previous.projectId === projectId;
        return {
          ...withShown(state, scope, {
            projectId,
            chats: shownList,
            activeId: same && shownList.some((chat) => chat.id === previous.activeId) ? previous.activeId : null,
            skippedOnLoad: loaded.skipped,
            ...(workspace ? {} : { owner }),
          }),
          live: same ? state.live : keepLive(state.live, scopedChatIds(state, scope)),
        };
      });
    },

    create: (projectId, headOid, settings, scope = WORKSPACE_CHAT_SCOPE) => {
      const chat: StoredChat = {
        id: newId(),
        projectId,
        title: NEW_CHAT_TITLE,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        messages: [],
        headOid,
      };
      if (settings?.effort) chat.effort = settings.effort;
      if (settings?.web) chat.web = { ...settings.web };
      if (settings?.model) chat.model = { ...settings.model };
      const { owner } = shown(scope);
      if (owner) chat.scope = owner;
      const existing =
        memoryByProject.get(projectId) ?? shown(scope).chats.filter((c) => c.projectId === projectId);
      const next = [chat, ...existing.filter((c) => c.id !== chat.id)];
      cacheProjectChats(projectId, next);
      persistChange(projectId, chat.id, next);
      set((state) =>
        publishAndShow(state, projectId, next, scope, {
          projectId,
          chats: ownedChats(next, owner),
          activeId: chat.id,
        }),
      );
      return chat;
    },

    saveMessages: (chatId, messages, opts) => {
      const scope = opts?.scope ?? WORKSPACE_CHAT_SCOPE;
      const view = shown(scope);
      const projectId = opts?.projectId ?? view.projectId;
      if (!projectId) return;
      const chats = projectId === view.projectId ? current(projectId, scope) : memoryByProject.get(projectId);
      if (!chats) return;
      const target = chats.find((c) => c.id === chatId);
      if (!target || target.stub) return;
      const updated = chats.map((c) =>
        c.id === chatId
          ? {
              ...c,
              messages,
              updatedAt: Date.now(),
              title:
                c.title === NEW_CHAT_TITLE && messages[0]?.role === "user"
                  ? titleFrom(messages[0].content)
                  : c.title,
            }
          : c,
      );
      update(projectId, chatId, updated, { index: opts?.index, sort: true });
    },

    patchTitleIfEmpty: (chatId, title, scope) => {
      const { projectId } = shown(scope);
      if (!projectId) return;
      const chats = current(projectId, scope);
      const target = chats.find((c) => c.id === chatId);
      if (!target || (target.title !== NEW_CHAT_TITLE && target.title)) return;
      const updated = chats.map((c) => (c.id === chatId ? { ...c, title: titleFrom(title) } : c));
      update(projectId, chatId, updated);
    },

    renameChat: (chatId, title, scope) => {
      const next = title.replace(/\s+/g, " ").trim();
      const { projectId, owner } = shown(scope);
      if (!projectId || !next) return;
      const chats = current(projectId, scope);
      const target = chats.find((c) => c.id === chatId);
      if (!target || target.scope !== owner || target.title === next) return;
      if (target.stub) {
        get()
          .loadChatBody(chatId, scope)
          .then((body) => {
            if (body && !body.stub) get().renameChat(chatId, next, scope);
          })
          .catch((error: unknown) => void logError("rename chat", error));
        return;
      }
      update(projectId, chatId, chats.map((c) => (c.id === chatId ? { ...c, title: next } : c)));
    },

    addUsage: (chatId, delta, scope) => {
      const { projectId } = shown(scope);
      if (!projectId) return;
      const chats = current(projectId, scope);
      const target = chats.find((c) => c.id === chatId);
      if (!target || target.stub) return;
      update(projectId, chatId, applyUsage(chats, chatId, delta));
    },

    addUsageForProject: async (projectId, chatId, delta) => {
      let chats = memoryByProject.get(projectId);
      let read: Awaited<ReturnType<typeof readAll>> | null = null;
      if (!chats || !loadedFromDisk.has(projectId)) {
        read = await readAll(projectId);
        const memory = memoryByProject.get(projectId);
        chats = memory ? mergeLoaded(projectId, memory, read.chats) : read.chats;
      }
      const target = chats.find((chat) => chat.id === chatId);
      if (!target || target.stub) return;
      update(projectId, chatId, applyUsage(chats, chatId, delta));
      if (read?.fromDisk) loadedFromDisk.add(projectId);
    },

    setChatSettings: (chatId, patch, scope) => {
      const { projectId } = shown(scope);
      if (!projectId) return;
      const chats = current(projectId, scope);
      if (!chats.some((c) => c.id === chatId)) return;
      const updated = chats.map((c) => {
        if (c.id !== chatId) return c;
        const next: StoredChat = { ...c };
        if (patch.effort === null) delete next.effort;
        else if (patch.effort !== undefined) next.effort = patch.effort;
        if (patch.web === null) delete next.web;
        else if (patch.web !== undefined) next.web = { ...patch.web };
        if (patch.model !== undefined) next.model = { ...patch.model };
        return next;
      });
      update(projectId, chatId, updated);
    },

    setChatCost: (chatId, usd, scope) => {
      const { projectId } = shown(scope);
      if (!projectId || !Number.isFinite(usd) || usd < 0) return;
      const chats = current(projectId, scope);
      const target = chats.find((c) => c.id === chatId);
      if (!target || target.stub) return;
      const updated = chats.map((c) =>
        c.id === chatId
          ? {
              ...c,
              usage: {
                ...(c.usage ?? { inputTokens: 0, outputTokens: 0, steps: 0, runs: 0 }),
                estimatedUsd: usd,
              },
            }
          : c,
      );
      update(projectId, chatId, updated);
    },

    loadChatBody: async (chatId, scope) => {
      const { projectId } = shown(scope);
      if (!projectId) return null;
      const chat = current(projectId, scope).find((c) => c.id === chatId);
      if (!chat) return null;
      if (!chat.stub) return chat;
      const body = JSON.parse(await chatRead(projectId, chatId)) as StoredChat;
      if (!body || body.id !== chatId || !Array.isArray(body.messages)) {
        throw new Error(`chat ${chatId} could not be read`);
      }
      const updated = current(projectId, scope).map((c) => (c.id === chatId ? body : c));
      cacheProjectChats(projectId, updated);
      publish(projectId, updated);
      return body;
    },

    remove: (chatId, opts) => {
      const scope = opts?.scope ?? WORKSPACE_CHAT_SCOPE;
      const { projectId, activeId, owner } = shown(scope);
      if (!projectId) return;
      const chats = current(projectId, scope);
      const removed = chats.find((c) => c.id === chatId);
      if (removed && removed.scope !== owner) return;
      const updated = chats.filter((c) => c.id !== chatId);
      cacheProjectChats(projectId, updated);
      if (isTauri()) {
        const key = saveKey(projectId, chatId);
        pendingSaves.delete(key);
        removedChats.add(key);
        const inFlight = runningSaves.get(key) ?? Promise.resolve();
        void inFlight
          .then(() => chatDelete(projectId, chatId))
          .then(() => {
            removedChats.delete(key);
            return collectAttachments(projectId, memoryByProject.get(projectId) ?? updated);
          })
          .catch((error: unknown) => {
            removedChats.delete(key);
            void logError("delete chat", error);
          });
      } else {
        void queueBrowserPersist(projectId, updated);
      }
      set((state) =>
        publishAndShow(state, projectId, updated, scope, {
          chats: ownedChats(updated, owner),
          activeId: activeId === chatId ? null : activeId,
        }),
      );
      setSaveProblem(chatId, null);
      get().clearLive(chatId);
      const threadId =
        removed?.threadId ?? useAgentTurnsStore.getState().threadByChat[chatId];
      if ((opts?.deleteThread ?? true) && threadId)
        void agentThreadDelete(threadId).catch(() => {});
      useAgentTurnsStore.getState().dropChat(chatId);
    },

    setThreadId: (chatId, threadId, scope) => {
      const { projectId } = shown(scope);
      if (!projectId) return;
      const chats = current(projectId, scope);
      const target = chats.find((c) => c.id === chatId);
      if (!target || target.threadId === threadId) return;
      const updated = chats.map((c) => (c.id === chatId ? { ...c, threadId } : c));
      update(projectId, chatId, updated);
    },

    setActive: (chatId, scope = WORKSPACE_CHAT_SCOPE) =>
      set((state) => withShown(state, scope, { activeId: chatId })),

    byId: (chatId, scope) => shown(scope).chats.find((c) => c.id === chatId),

    forgetScope: (scope) => {
      if (scope === WORKSPACE_CHAT_SCOPE || !(scope in get().shownByScope)) return;
      loadSeq.delete(scope);
      set((state) => {
        const { [scope]: _gone, ...rest } = state.shownByScope;
        return { shownByScope: rest };
      });
    },

    live: {},

    setLive: (chatId, messages) => set((s) => ({ live: { ...s.live, [chatId]: messages } })),

    clearLive: (chatId) =>
      set((s) => {
        if (!(chatId in s.live)) return s;
        const next = { ...s.live };
        delete next[chatId];
        return { live: next };
      }),

    liveOrSaved: (chatId, scope) => get().live[chatId] ?? get().byId(chatId, scope)?.messages,
  };
});
