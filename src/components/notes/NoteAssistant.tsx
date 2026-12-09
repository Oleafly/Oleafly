import type { LucideIcon } from "lucide-react";
import { memo, Suspense, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type Ref, type RefObject } from "react";
import { lazy } from "@/lib/preloadable";
import { useTranslation } from "react-i18next";
import { AssistantScopeProvider, holdAssistantScope, type AssistantScopeComposer, type AssistantScopeValue } from "@/components/ai/assistant-scope";
import { AgentLogo } from "@/components/ai/acp/AgentLogo";
import { activeChatRun, subscribeChatRun } from "@/components/ai/chat-run-registry";
import { ChatCore } from "@/components/ai/ChatCore";
import type { ComposerCommand } from "@/components/ai/composer-command-registry";
import type { ChatComposerHandle } from "@/components/ai/composer/ChatComposer";
import type { SlashItem } from "@/components/ai/composer/types";
import type { AssistantScopeModelMemory } from "@/components/ai/scope-model-memory";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import type { AttachedNoticeItem } from "@/components/ui/attached-notice";
import { logError } from "@/lib/log";
import { openNoteEditor } from "@/lib/open-note-editors";
import { listFiles, listNoteTags, noteFacts, noteSearch, type FileEntry } from "@/lib/tauri";
import { useAcpSessionsStore, type AcpSelection } from "@/store/acp-sessions";
import { selectScopeRuntime, useAssistantRuntimeStore } from "@/store/assistant-runtime";
import { shownChats, useChatsStore } from "@/store/chats";
import { builtinComposerId, draftText, useComposerDrafts } from "@/store/composer-drafts";
import { CollapsePromptButton, GlowFrame, PromptDock, type PromptDockHandle } from "./AgentPrompt";
import { NOTE_LAYOUT, NoteDockContext, type NoteDockUi } from "./NoteDock";
import { AgentTurnSuggestions, agentTurnKey, onNoteEditor, rememberSuggestions, watchSuggestionOutcomes } from "./NoteSuggestionSummary";
import { noteAcpTarget, noteContextSelection, noteReplyProse, reviewAfterClose, useNoteAcpEdits, type ClosedNoteReview } from "./note-acp";
import { useNoteAcpReadOnly, useNoteAcpWriteGuard } from "./note-acp-read-only";
import { actsOnPassage, hiddenResearchActions, researchTask, type NotePassage, type NotePromptFacts } from "./note-assistant-prompt";
import { createNoteScope, noteContextBlock, noteMentions, noteScopeKey, noteStateKey } from "./note-assistant-scope";
import { planNoteEdits, type NoteToolDeps } from "./note-assistant-tools";
import type { NoteEdit } from "./note-edits";
import { linkIdsOf } from "./app-notes";
import { readNoteFacts } from "./note-file";
import { noteModelMemory } from "./note-model-memory";
import { proposeNoteEdits, registerNoteEditor, reviewedNoteSource } from "./note-pending-suggestions";
import { noteClipboardText } from "./note-selection";
import { useNotesData } from "./notes-data";
import { RESEARCH_ACTIONS } from "./research-actions";
import type { NoteItem, ResearchActionId } from "./types";

const AcpWorkspaceAssistant = lazy(() =>
  import("@/components/ai/acp/AcpWorkspaceAssistant").then((module) => ({
    default: module.AcpWorkspaceAssistant,
  })),
);

export interface NoteEditorBridge {
  readSource: () => string;
  propose: (edits: readonly NoteEdit[]) => number;
  pending: () => number;
}

export interface NoteAssistantHandle {
  focus: () => void;
  quote: (text: string) => void;
}

interface NoteAssistantProps {
  note: NoteItem;
  bridge: NoteEditorBridge;
  shortcutScope: RefObject<HTMLElement | null>;
  viewOnly?: boolean;
  ref?: Ref<NoteAssistantHandle>;
}

interface ResearchItem {
  readonly id: ResearchActionId;
  readonly label: string;
  readonly description: string;
  readonly icon: LucideIcon;
  readonly group: string;
}

interface SlotAgent {
  readonly id: string | null;
  readonly name: string | null;
}

const QUOTE_CHARS = 2_000;
const LINK_CACHE_MS = 10_000;
const SELECTION_SETTLE_MS = 200;
const NO_FILES: FileEntry[] = [];
const NO_NOTES: readonly NoteItem[] = [];
const NO_LINKS: ReadonlyMap<string, string> = new Map();
const NO_NOTICES: readonly AttachedNoticeItem[] = [];
const SHARED_NOTE_INSTRUCTIONS =
  "This note is shared with other people. Stay inside your working folder: don't read, list or search any file outside it.";

function quoteBlock(text: string): string {
  const flat = text.trim().slice(0, QUOTE_CHARS);
  return `${flat
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n")}\n\n`;
}

function selectedPassage(noteId: string, source: string): NotePassage | null {
  const editor = openNoteEditor(noteId)?.editor;
  const selection = editor?.state.selection;
  if (!editor || !selection || selection.empty) return null;
  const text = noteClipboardText(selection.content(), editor.state.doc).trim();
  if (!text) return null;
  const at = source.indexOf(text);
  const line = at >= 0 && !source.includes(text, at + 1) ? source.slice(0, at).split("\n").length : null;
  return { text, line };
}

function glowCard(card: ReactNode): ReactNode {
  return <GlowFrame>{card}</GlowFrame>;
}

function useLinkIds(): () => Promise<ReadonlyMap<string, string>> {
  const cache = useRef<{ at: number; links: Promise<ReadonlyMap<string, string>> } | null>(null);
  return useCallback(() => {
    const cached = cache.current;
    if (cached && Date.now() - cached.at < LINK_CACHE_MS) return cached.links;
    const links = noteFacts().then((facts): ReadonlyMap<string, string> => linkIdsOf(facts));
    cache.current = { at: Date.now(), links };
    links.catch(() => {
      if (cache.current?.links === links) cache.current = null;
    });
    return links;
  }, []);
}

function useSelectionKey(noteId: string): string | null {
  const [key, setKey] = useState<string | null>(null);
  useEffect(
    () =>
      onNoteEditor(noteId, (editor) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const read = () => {
          const { empty, from, to } = editor.state.selection;
          setKey(empty ? null : `${from}:${to}`);
        };
        const settle = () => {
          clearTimeout(timer);
          timer = setTimeout(read, SELECTION_SETTLE_MS);
        };
        read();
        editor.on("selectionUpdate", settle);
        return () => {
          clearTimeout(timer);
          editor.off("selectionUpdate", settle);
        };
      }),
    [noteId],
  );
  return key;
}

function useResearchItems(latestRun: string | null, related: boolean): (passage: boolean) => ResearchItem[] {
  const { t } = useTranslation(["notes"]);
  return useCallback(
    (passage: boolean) => {
      const hidden = hiddenResearchActions(Boolean(latestRun), related);
      return RESEARCH_ACTIONS.filter(({ id }) => !hidden.has(id)).map(({ id, icon }) => ({
        id,
        icon,
        label: actsOnPassage(id) && !passage ? t(($) => $.notes.prompt.wholeNote[id]) : t(($) => $.notes.prompt.actions[id]),
        description: t(($) => $.notes.assistant.actionHint),
        group: t(($) => $.notes.prompt.actionsGroup),
      }));
    },
    [latestRun, related, t],
  );
}

function useSlotAgent(slot: string): SlotAgent {
  const id = useAcpSessionsStore((state) => {
    const session = state.sessions[state.activeByProject[slot] ?? ""];
    return session?.agentId ?? state.composers[slot]?.agentId ?? null;
  });
  const name = useAcpSessionsStore((state) =>
    id ? (state.catalog.find((agent) => agent.definition.id === id)?.definition.name ?? id) : null,
  );
  return useMemo(() => ({ id, name }), [id, name]);
}

interface NoteAgentHostProps {
  note: NoteItem;
  builtInComposerId: string;
  composerHandle: RefObject<ChatComposerHandle | null>;
  bridge: RefObject<NoteEditorBridge>;
  tree: readonly FileEntry[];
  relatedName: string | null;
  files: Pick<ClosedNoteReview, "load" | "save">;
  dock: NoteDockUi;
  agent: SlotAgent;
  modelMemory: AssistantScopeModelMemory;
  cornerAction: ReactNode;
  research: (passage: boolean) => ResearchItem[];
  latestRun: string | null;
}

function NoteAgentHost({
  note,
  builtInComposerId,
  composerHandle,
  bridge,
  tree,
  relatedName,
  files,
  dock,
  agent,
  modelMemory,
  cornerAction,
  research,
  latestRun,
}: Readonly<NoteAgentHostProps>) {
  const { t } = useTranslation(["notes", "ai"]);
  const target = noteAcpTarget(note.id, note.relatedProjectId);
  const { slot, related, projectId } = target;
  const readOnly = useNoteAcpReadOnly(projectId, slot, related);
  const writeRequest = useNoteAcpWriteGuard(projectId, slot, related);
  const writeAgent = useAcpSessionsStore((state) =>
    writeRequest
      ? (state.catalog.find((entry) => entry.definition.id === writeRequest.agentId)?.definition.name ?? writeRequest.agentId)
      : null,
  );
  useNoteAcpEdits(slot, related, (edits, turnId, sessionId) => {
    const plan = planNoteEdits(bridge.current.readSource(), edits);
    if (plan.valid.length > 0) bridge.current.propose(plan.valid);
    rememberSuggestions(agentTurnKey(sessionId, turnId), {
      noteId: note.id,
      edits: plan.valid,
      unplaced: plan.skipped.length,
    });
  });
  const shared = note.shared === true;
  const extraSelections = useCallback((): readonly AcpSelection[] => {
    const context = noteContextSelection(note.title, bridge.current.readSource(), { related });
    if (!shared) return [context];
    return [context, { id: "note-shared", path: null, text: SHARED_NOTE_INSTRUCTIONS, label: note.title }];
  }, [bridge, note.title, related, shared]);
  const noteId = note.id;
  const closing = useRef({ related, files });
  closing.current = { related, files };
  useEffect(
    () => () => {
      const { related: linked, files: noteFiles } = closing.current;
      if (!linked) reviewAfterClose({ noteId, slot, ...noteFiles });
      void useAcpSessionsStore.getState().releaseSlot(slot);
    },
    [noteId, slot],
  );

  const selection = useSelectionKey(note.id);
  const slashItems = useMemo((): readonly SlashItem[] => {
    const passage = selection ? selectedPassage(noteId, bridge.current.readSource()) : null;
    return research(passage !== null).map((item) => ({
      id: `research:${item.id}`,
      label: item.label,
      description: item.description,
      icon: item.icon,
      group: item.group,
      insertText: researchTask(item.id, { latestRun, passage }),
    }));
  }, [bridge, latestRun, noteId, research, selection]);
  const placeholder = t(($) => $.notes.assistant.cliPlaceholder, { agent: agent.name ?? t(($) => $.ai.runtime.cli) });
  const overrides = useMemo(
    () => ({ placeholders: { start: placeholder, ready: placeholder }, slashItems }),
    [placeholder, slashItems],
  );
  const turnExtras = useCallback(
    (turnId: string) => <AgentTurnSuggestions noteId={noteId} slot={slot} turnId={turnId} />,
    [noteId, slot],
  );

  const consent = writeRequest
    ? t(($) => $.notes.assistant.allowWritesAsk, { agent: writeAgent ?? "", project: relatedName ?? note.project })
    : null;
  const notices = useMemo((): readonly AttachedNoticeItem[] => {
    const items: AttachedNoticeItem[] = [];
    if (writeRequest && consent) {
      items.push({
        id: "note-agent-consent",
        group: "attention",
        tone: "warning",
        title: t(($) => $.notes.assistant.allowWritesLabel),
        body: <p className="pr-2 text-muted-foreground">{consent}</p>,
        actions: [
          { id: "decline", label: t(($) => $.notes.assistant.dontSend), onSelect: writeRequest.decline, variant: "ghost" },
          { id: "allow", label: t(($) => $.notes.assistant.allowWrites), onSelect: writeRequest.allow, variant: "primary" },
        ],
        testId: "note-agent-consent",
      });
    }
    if (related && !readOnly) {
      items.push({
        id: "note-agent-writes",
        group: "attention",
        tone: "neutral",
        title: t(($) => $.notes.assistant.agentCanEdit),
        testId: "note-agent-writes",
      });
    }
    return items;
  }, [consent, readOnly, related, t, writeRequest]);
  const ui = useMemo(() => ({ ...dock, notices }), [dock, notices]);

  return (
    <NoteDockContext.Provider value={ui}>
      <Suspense fallback={<p className="p-4 text-sm text-muted-foreground">{t(($) => $.ai.shell.loadingAgents)}</p>}>
        <AcpWorkspaceAssistant
          projectId={projectId}
          slot={slot}
          projectName={note.title}
          tree={related ? undefined : tree}
          variant="note"
          extraSelections={extraSelections}
          layout={NOTE_LAYOUT}
          runtimeScope={noteScopeKey(note.id)}
          builtInModelMemory={modelMemory}
          builtInComposerId={builtInComposerId}
          composerHandle={composerHandle}
          composerCornerAction={cornerAction}
          composerCardWrapper={glowCard}
          noteOverrides={overrides}
          replyTransform={related ? noteReplyProse : undefined}
          turnExtras={related ? turnExtras : undefined}
        />
      </Suspense>
    </NoteDockContext.Provider>
  );
}

interface NoteAssistantBodyProps {
  note: NoteItem;
  bridge: NoteEditorBridge;
  viewOnly: boolean;
  acp: boolean;
  working: boolean;
  agent: SlotAgent;
  composerHandle: RefObject<ChatComposerHandle | null>;
  onStatus: NoteDockUi["onStatus"];
  collapse: () => void;
  mounted: RefObject<boolean>;
}

function NoteAssistantBody({ note, bridge, viewOnly, acp, working, agent, composerHandle, onStatus, collapse, mounted }: Readonly<NoteAssistantBodyProps>) {
  const { t } = useTranslation(["notes"]);
  const data = useNotesData();
  const scopeKey = noteScopeKey(note.id);
  const setScopeRuntime = useAssistantRuntimeStore((state) => state.setScopeRuntime);
  const [tree, setTree] = useState<readonly FileEntry[]>(NO_FILES);
  const treeRef = useRef(tree);
  treeRef.current = tree;
  const bridgeRef = useRef(bridge);
  bridgeRef.current = bridge;
  const dataRef = useRef(data);
  dataRef.current = data;
  const viewOnlyRef = useRef(viewOnly);
  viewOnlyRef.current = viewOnly;
  const shared = note.shared === true;
  const allLinkIds = useLinkIds();
  const linkIds = useCallback(() => (shared ? Promise.resolve(NO_LINKS) : allLinkIds()), [allLinkIds, shared]);
  const personalNotes = shared ? NO_NOTES : data.notes;
  const related = note.relatedProjectId ?? null;
  const relatedName = related ? (data.projects?.find((project) => project.id === related)?.name ?? note.project) : null;
  const latestRun = data.latestRun?.(note.id) ?? null;
  const slot = noteAcpTarget(note.id, related).slot;
  const activeChat = useChatsStore((state) => shownChats(state, scopeKey).activeId);
  const homeProject = note.home?.projectId;
  const homePath = note.home?.path;
  const folder = homeProject ?? note.id;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, [mounted]);

  const refreshTree = useCallback(() => {
    listFiles(folder).then(setTree, (error: unknown) => logError("list the note folder", error));
  }, [folder]);

  useEffect(() => {
    refreshTree();
  }, [refreshTree]);

  const wasWorking = useRef(false);
  useEffect(() => {
    if (wasWorking.current && !working) refreshTree();
    wasWorking.current = working;
  }, [refreshTree, working]);

  const useCli = useCallback(() => setScopeRuntime(scopeKey, "acp"), [scopeKey, setScopeRuntime]);
  const dock = useMemo<NoteDockUi>(
    () => ({ noteId: note.id, viewOnly, notices: NO_NOTICES, collapse, useCli, onStatus }),
    [collapse, note.id, onStatus, useCli, viewOnly],
  );
  const cornerAction = useMemo(() => <CollapsePromptButton onCollapse={collapse} />, [collapse]);
  const research = useResearchItems(latestRun, Boolean(related));

  const facts = useCallback(
    (): NotePromptFacts => ({
      title: note.title,
      noteId: note.id,
      linkId: readNoteFacts(bridgeRef.current.readSource()).id ?? null,
      relatedProject: related ? { id: related, name: relatedName ?? related } : null,
    }),
    [note.id, note.title, related, relatedName],
  );

  const noteFiles = useMemo<Pick<ClosedNoteReview, "load" | "save">>(
    () => ({
      load: () => dataRef.current.loadNote(note.id),
      save: (text, version) => dataRef.current.saveNote(note.id, text, version),
    }),
    [note.id],
  );

  const canCreate = Boolean(data.createNoteFrom);
  const deps = useMemo<NoteToolDeps>(() => {
    return {
      noteId: note.id,
      relatedProjectId: related,
      readSource: () => reviewedNoteSource(note.id, () => dataRef.current.loadNote(note.id)),
      propose: (edits) => {
        const batch = crypto.randomUUID();
        rememberSuggestions(batch, { noteId: note.id, edits, unplaced: 0 });
        return { suggestions: proposeNoteEdits(note.id, edits), batch };
      },
      viewOnly: () => viewOnlyRef.current,
      notes: () => (shared ? NO_NOTES : dataRef.current.notes),
      projects: () => dataRef.current.projects ?? [],
      loadNote: (id) => dataRef.current.loadNote(id),
      searchNotes: (query, limit) => (shared ? Promise.resolve([]) : noteSearch(query, limit)),
      noteTags: () => (shared ? Promise.resolve([]) : listNoteTags()),
      linkIds,
      createNote: canCreate
        ? (draft) => {
            const create = dataRef.current.createNoteFrom;
            if (!create) return Promise.reject(new Error("Notes can't be created here."));
            return create(draft);
          }
        : undefined,
    };
  }, [canCreate, linkIds, note.id, related, shared]);

  const composer = useMemo<AssistantScopeComposer>(
    () => ({
      handle: composerHandle,
      placeholder: t(($) => $.notes.assistant.placeholder),
      acpSlot: slot,
      cornerAction,
      cardWrapper: glowCard,
      slashCommands: (send) => {
        const passage = selectedPassage(note.id, bridgeRef.current.readSource());
        return research(passage !== null).map(
          (item): ComposerCommand => ({
            id: `research:${item.id}`,
            label: item.label,
            description: item.description,
            icon: item.icon,
            group: item.group,
            action: () => send(researchTask(item.id, { latestRun, passage })),
          }),
        );
      },
    }),
    [composerHandle, cornerAction, latestRun, note.id, research, slot, t],
  );

  const mentions = useMemo(
    () => noteMentions(note.id, personalNotes, (id) => dataRef.current.loadNote(id)),
    [note.id, personalNotes],
  );

  const context = useCallback(
    async () =>
      noteContextBlock({
        facts: facts(),
        source: bridgeRef.current.readSource(),
        pending: bridgeRef.current.pending(),
        files: treeRef.current,
        notes: shared ? NO_NOTES : dataRef.current.notes,
        links: await linkIds().catch(() => new Map<string, string>()),
        memoryScope: scopeKey,
      }),
    [facts, linkIds, scopeKey, shared],
  );

  const modelMemory = useMemo(() => noteModelMemory(note.id), [note.id]);
  const scopeNote = useMemo(
    () => ({
      id: note.id,
      title: note.title,
      shared,
      home: homeProject && homePath ? { projectId: homeProject, path: homePath } : undefined,
    }),
    [homePath, homeProject, note.id, note.title, shared],
  );
  const scope = useMemo<AssistantScopeValue>(
    () => ({
      ...createNoteScope({
        note: scopeNote,
        facts,
        tree,
        currentTree: () => treeRef.current,
        deps,
        context,
        mentions,
        setRuntime: (next) => setScopeRuntime(scopeKey, next),
        composer,
        layout: NOTE_LAYOUT,
      }),
      modelMemory,
    }),
    [composer, context, deps, facts, mentions, modelMemory, scopeKey, scopeNote, setScopeRuntime, tree],
  );

  if (acp) {
    return (
      <NoteAgentHost
        note={note}
        builtInComposerId={builtinComposerId(noteStateKey(note), activeChat)}
        composerHandle={composerHandle}
        bridge={bridgeRef}
        tree={tree}
        relatedName={relatedName}
        files={noteFiles}
        dock={dock}
        agent={agent}
        modelMemory={modelMemory}
        cornerAction={cornerAction}
        research={research}
        latestRun={latestRun}
      />
    );
  }
  return (
    <NoteDockContext.Provider value={dock}>
      <AssistantScopeProvider value={scope}>
        <ChatCore />
      </AssistantScopeProvider>
    </NoteDockContext.Provider>
  );
}

function useScopeBusy(scopeKey: string, slot: string): boolean {
  const running = useSyncExternalStore(subscribeChatRun, () => activeChatRun(scopeKey) !== null);
  const hasChat = useChatsStore((state) => shownChats(state, scopeKey).activeId !== null);
  const agentRunning = useAcpSessionsStore((state) => {
    const id = state.activeByProject[slot];
    const status = id ? state.sessions[id]?.status : undefined;
    return status === "running" || status === "cancelling";
  });
  return running || hasChat || agentRunning;
}

export const NoteAssistant = memo(function NoteAssistant({
  note,
  bridge,
  shortcutScope,
  viewOnly = false,
  ref,
}: Readonly<NoteAssistantProps>) {
  const { t } = useTranslation(["notes", "ai"]);
  const scopeKey = noteScopeKey(note.id);
  const runtime = useAssistantRuntimeStore(useMemo(() => selectScopeRuntime(scopeKey), [scopeKey]));
  const dockRef = useRef<PromptDockHandle>(null);
  const composerHandle = useRef<ChatComposerHandle>(null);
  const bodyMounted = useRef(false);
  const [working, setWorking] = useState(false);
  const [agentShown, setAgentShown] = useState<{ runtime?: string; label?: string; logo?: ReactNode }>({});
  const stopRef = useRef<() => void>(() => {});
  const bridgeRef = useRef(bridge);
  bridgeRef.current = bridge;
  const acp = runtime === "acp";
  const slot = noteAcpTarget(note.id, note.relatedProjectId).slot;
  const busy = useScopeBusy(scopeKey, slot);
  const agent = useSlotAgent(slot);

  useEffect(() => holdAssistantScope(scopeKey), [scopeKey]);

  useEffect(() => onNoteEditor(note.id, (editor) => watchSuggestionOutcomes(note.id, editor)), [note.id]);

  useEffect(
    () =>
      registerNoteEditor(note.id, {
        readSource: () => bridgeRef.current.readSource(),
        propose: (edits) => bridgeRef.current.propose(edits),
        pending: () => bridgeRef.current.pending(),
      }),
    [note.id],
  );

  const onStatus = useCallback((next: boolean, stop: () => void, label?: string, logo?: ReactNode) => {
    stopRef.current = stop;
    setWorking(next);
    setAgentShown((shown) =>
      shown.runtime === runtime && shown.label === label && shown.logo === logo ? shown : { runtime, label, logo },
    );
  }, [runtime]);
  const stopTurn = useCallback(() => stopRef.current(), []);
  const collapse = useCallback(() => dockRef.current?.collapse(), []);
  const stateKey = noteStateKey(note);

  useImperativeHandle(
    ref,
    () => ({
      focus: () => dockRef.current?.expand(true),
      quote: (text) => {
        if (!text.trim()) return;
        if (viewOnly) {
          dockRef.current?.expand(false);
          return;
        }
        if (acp) {
          dockRef.current?.expand(false);
          const store = useAcpSessionsStore.getState();
          const selection: AcpSelection = {
            id: `note-quote-${Date.now()}`,
            path: null,
            text: text.trim().slice(0, QUOTE_CHARS),
            label: note.title,
          };
          store.setComposer(slot, { selections: [...(store.composers[slot]?.selections ?? []), selection] });
          return;
        }
        if (!bodyMounted.current) {
          const draft = builtinComposerId(stateKey);
          useComposerDrafts.getState().setText(draft, `${quoteBlock(text)}${draftText(draft)}`);
          dockRef.current?.expand(true);
          return;
        }
        dockRef.current?.expand(false);
        requestAnimationFrame(() => {
          const handle = composerHandle.current;
          handle?.focus();
          handle?.setCaret(0);
          handle?.insertText(quoteBlock(text));
        });
      },
    }),
    [acp, note.title, slot, stateKey, viewOnly],
  );

  const shown = agentShown.runtime === runtime ? agentShown : null;
  const detail = shown?.label || (acp ? (agent.name ?? t(($) => $.ai.runtime.cli)) : t(($) => $.ai.runtime.builtIn));
  const logo = shown?.logo ?? (acp && agent.id ? <AgentLogo agentId={agent.id} size={16} /> : undefined);

  return (
    <PromptDock
      handle={dockRef}
      shortcutScope={shortcutScope}
      detail={detail}
      logo={logo}
      working={working}
      onStop={stopTurn}
      composer={composerHandle}
      keepMounted={busy}
    >
      <ErrorBoundary surface="AI assistant" resetKey={runtime}>
        <NoteAssistantBody
          note={note}
          bridge={bridge}
          viewOnly={viewOnly}
          acp={acp}
          working={working}
          agent={agent}
          composerHandle={composerHandle}
          onStatus={onStatus}
          collapse={collapse}
          mounted={bodyMounted}
        />
      </ErrorBoundary>
    </PromptDock>
  );
});
