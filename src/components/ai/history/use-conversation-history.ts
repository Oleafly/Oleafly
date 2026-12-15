import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { deleteConversation, renameConversation } from "@/components/ai/acp/acp-conversation-actions";
import { activeChatRuns, subscribeChatRun } from "@/components/ai/chat-run-registry";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { acpError, acpSessionPage, type AcpEvent, type AcpSession } from "@/lib/acp";
import { chatsSearch } from "@/lib/tauri";
import { acpSlotProject, isDelegatedSession, useAcpSessionsStore } from "@/store/acp-sessions";
import { shownChats, type StoredChat, useChatsStore } from "@/store/chats";
import { chatMatches, type HistoryEntry, mergeHistory, sessionMatches, sessionText } from "./conversation-history";

export interface HistorySources {
  readonly projectId: string;
  readonly builtin: { readonly owner?: string } | null;
  readonly acp: { readonly surface: string } | null;
}

interface Cursor {
  readonly before: number;
  readonly beforeId: string;
}

interface SessionPage {
  readonly sessions: readonly AcpSession[];
  readonly hasMore: boolean;
  readonly cursor: Cursor | null;
}

const PAGE = 50;
const SEARCH_DELAY_MS = 200;
const NO_CHATS: readonly StoredChat[] = [];
const NO_EVENTS: Readonly<Record<string, AcpEvent[]>> = {};
const NO_HITS: ReadonlySet<string> = new Set();
const EMPTY_PAGE: SessionPage = { sessions: [], hasMore: false, cursor: null };

function runningChatIds(): string {
  return activeChatRuns()
    .flatMap((run) => (run.chatId ? [run.chatId] : []))
    .sort((a, b) => a.localeCompare(b))
    .join("\n");
}

function useRunningChats(): ReadonlySet<string> {
  const ids = useSyncExternalStore(subscribeChatRun, runningChatIds, () => "");
  return useMemo(() => new Set(ids ? ids.split("\n") : []), [ids]);
}

function useHistoryChats(open: boolean, projectId: string, builtin: HistorySources["builtin"]) {
  const scope = `history:${useId()}`;
  const owner = builtin?.owner;
  const enabled = open && builtin !== null;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      useChatsStore.getState().forgetScope(scope);
    };
  }, [scope]);
  useEffect(() => {
    if (!enabled) return;
    void useChatsStore
      .getState()
      .load(projectId, scope, owner)
      .then(() => {
        if (!mounted.current) useChatsStore.getState().forgetScope(scope);
      });
  }, [enabled, owner, projectId, scope]);
  const shownProject = useChatsStore((state) => shownChats(state, scope).projectId);
  const chats = useChatsStore((state) => shownChats(state, scope).chats);
  const skipped = useChatsStore((state) => shownChats(state, scope).skippedOnLoad);
  const ready = enabled && shownProject === projectId;
  return { scope, chats: ready ? chats : NO_CHATS, skipped: ready ? skipped : 0, loading: enabled && !ready };
}

function useHistorySessions(open: boolean, projectId: string, surface: string | null, search: string) {
  const [page, setPage] = useState<SessionPage>(EMPTY_PAGE);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);

  const load = useCallback(
    async (term: string, after?: Cursor) => {
      if (surface === null) return;
      const id = ++request.current;
      setLoading(true);
      setError(null);
      try {
        const result = await acpSessionPage(projectId, {
          surface,
          query: term || undefined,
          before: after?.before,
          beforeId: after?.beforeId,
          limit: PAGE,
        });
        if (id !== request.current) return;
        const last = result.sessions.at(-1);
        const visible = result.sessions.filter((session) => !isDelegatedSession(session) && session.messageCount !== 0);
        setPage((current) => ({
          sessions: after ? [...current.sessions, ...visible] : visible,
          hasMore: result.hasMore,
          cursor: last ? { before: last.updatedAt, beforeId: last.id } : (after ?? null),
        }));
      } catch (failure) {
        if (id === request.current) setError(acpError(failure));
      } finally {
        if (id === request.current) setLoading(false);
      }
    },
    [projectId, surface],
  );

  useEffect(() => {
    if (open) void load(search);
  }, [load, open, search]);

  return { page, setPage, loading, error, setError, load };
}

export function useRecentSessions(projectId: string | null, surface: string | null): readonly AcpSession[] {
  const { page } = useHistorySessions(projectId !== null && surface !== null, projectId ?? "", surface, "");
  const live = useAcpSessionsStore((state) => state.sessions);
  return useMemo(() => page.sessions.map((session) => withListedCount(live[session.id], session)), [live, page.sessions]);
}

function withListedCount(live: AcpSession | undefined, listed: AcpSession): AcpSession {
  if (!live) return listed;
  return live.messageCount === undefined && listed.messageCount !== undefined
    ? { ...live, messageCount: listed.messageCount }
    : live;
}

export function useConversationHistory(
  open: boolean,
  sources: HistorySources,
  query: string,
  agentName: (agentId: string) => string,
) {
  const { projectId, builtin, acp } = sources;
  const surface = acp?.surface ?? null;
  const needle = query.trim().toLowerCase();
  const search = useDebouncedValue(query.trim(), SEARCH_DELAY_MS, (value) => value === "");
  const chats = useHistoryChats(open, projectId, builtin);
  const sessions = useHistorySessions(open, projectId, surface, search);
  const contentHits = useQuery({
    queryKey: ["chat-content-search", search],
    queryFn: () => chatsSearch(search),
    enabled: open && builtin !== null && search.length >= 2,
    staleTime: 10_000,
    meta: { silent: true },
  });
  const hits = useMemo(
    () => (contentHits.data ? new Set(contentHits.data.map((hit) => hit.chat_id)) : NO_HITS),
    [contentHits.data],
  );
  const live = useAcpSessionsStore((state) => state.sessions);
  const events = useAcpSessionsStore((state) => (needle && surface !== null ? state.events : NO_EVENTS));
  const runningChats = useRunningChats();

  const listed = useMemo(() => {
    if (surface === null) return [];
    const byId = new Map(sessions.page.sessions.map((session) => [session.id, withListedCount(live[session.id], session)]));
    if (needle) {
      for (const session of Object.values(live)) {
        if (byId.has(session.id) || !events[session.id] || isDelegatedSession(session)) continue;
        if ((session.surface ?? session.projectId) === surface) byId.set(session.id, session);
      }
    }
    return [...byId.values()];
  }, [events, live, needle, sessions.page.sessions, surface]);

  const entries = useMemo(() => {
    const shownChatList = needle ? chats.chats.filter((chat) => chatMatches(chat, needle, hits)) : chats.chats;
    const shownSessions = needle
      ? listed.filter((session) => sessionMatches(session, needle, agentName(session.agentId), sessionText(events[session.id])))
      : listed;
    const oldest = sessions.page.hasMore ? (sessions.page.cursor?.before ?? null) : null;
    return mergeHistory(shownChatList, shownSessions, oldest);
  }, [agentName, chats.chats, events, hits, listed, needle, sessions.page.cursor, sessions.page.hasMore]);

  const isRunning = useCallback(
    (entry: HistoryEntry) =>
      entry.kind === "builtin"
        ? runningChats.has(entry.chat.id)
        : entry.session.status === "running" || entry.session.status === "cancelling",
    [runningChats],
  );

  const { setPage, setError, load } = sessions;
  const rename = useCallback(
    (entry: HistoryEntry, title: string) => {
      if (entry.kind === "builtin") {
        useChatsStore.getState().renameChat(entry.chat.id, title, chats.scope);
        return;
      }
      if (surface === null) return;
      renameConversation(acpSlotProject(surface), entry.session, title)
        .then((saved) => {
          if (!saved) return;
          setPage((current) => ({
            ...current,
            sessions: current.sessions.map((session) => (session.id === saved.id ? saved : session)),
          }));
        })
        .catch((failure: unknown) => setError(acpError(failure)));
    },
    [chats.scope, setError, setPage, surface],
  );

  const deleteSession = useCallback(
    async (session: AcpSession, fromAgent: boolean): Promise<boolean> => {
      if (surface === null) return false;
      try {
        await deleteConversation(surface, session, fromAgent, agentName(session.agentId));
        setPage((current) => ({ ...current, sessions: current.sessions.filter((entry) => entry.id !== session.id) }));
        return true;
      } catch (failure) {
        setError(acpError(failure));
        return false;
      }
    },
    [agentName, setError, setPage, surface],
  );

  const deleteChat = useCallback(
    (chatId: string) => useChatsStore.getState().remove(chatId, { scope: chats.scope }),
    [chats.scope],
  );

  return {
    entries,
    loading: chats.loading || sessions.loading,
    error: sessions.error,
    setError,
    skipped: chats.skipped,
    hasMore: sessions.page.hasMore,
    loadMore: () => void load(search, sessions.page.cursor ?? undefined),
    reload: () => void load(search),
    isRunning,
    rename,
    deleteSession,
    deleteChat,
  };
}
