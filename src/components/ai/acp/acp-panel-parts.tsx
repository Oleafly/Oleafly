import type { TFunction } from "i18next";
import { Suspense, useCallback, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { useTranslation } from "react-i18next";
import type { AssistantLayoutParts, AssistantScopeLayout, AssistantScopeWork } from "@/components/ai/assistant-scope";
import { approvalBlocks, useApprovalStrip } from "@/components/ai/approvals/use-approval-strip";
import { MessageItem } from "@/components/ai/chat-parts";
import type { ChatComposerHandle } from "@/components/ai/composer/ChatComposer";
import { ComposerContextStrip } from "@/components/ai/composer/ComposerContextStrip";
import type { SlashItem } from "@/components/ai/composer/types";
import { useProjectStripItems } from "@/components/ai/composer/use-project-strip";
import { scrollToEndSlot } from "@/components/ai/conversation-lazy";
import { AssistantHome } from "@/components/ai/home/AssistantHome";
import { LazyQueuedPrompts } from "@/components/ai/LazyQueuedPrompts";
import type { AssistantScopeModelMemory } from "@/components/ai/scope-model-memory";
import { useConversationFollow } from "@/components/ai/use-conversation-follow";
import { UsageMeter } from "@/components/ai/usage/UsageMeter";
import { useResearchChatActions } from "@/components/ai/use-research-chat-actions";
import { FILE_PATH_ACTIONS } from "@/components/files/file-path-actions";
import { useLinkedRootsStore } from "@/components/research/linked-roots-store";
import {
  acpCancel, acpCommitTurn, acpDisconnect, acpElicitationRespond, acpError, acpPermission, acpReconnect,
  acpStartCancelled, acpUsable, type AcpSession,
} from "@/lib/acp";
import { lazy } from "@/lib/preloadable";
import { cliResearchPresets, type ResearchPreset } from "@/lib/research-presets";
import { isSkillAvailable, useSkills, type SkillEntry } from "@/lib/skills";
import type { FileEntry } from "@/lib/tauri";
import {
  acpPickComposerId, acpSlotLife, isDelegatedSession, useAcpSessionView, useAcpSessionsStore, type AcpPromptDraft, type AcpSelection,
} from "@/store/acp-sessions";
import { useComposerDrafts } from "@/store/composer-drafts";
import { useFilesStore } from "@/store/files";
import { folderIsRestricted, useFolderAccessStore } from "@/store/folder-access";
import { useSettingsStore } from "@/store/settings";
import { isDraftProblem } from "./acp-attachments";
import { acpApprovalView } from "./acp-approval";
import { useAcpComposerControls } from "./acp-composer-controls";
import { useAcpHeader } from "./acp-conversation-menu";
import { acpBanners, acpNotices } from "./acp-notices";
import {
  useAcpHandoff, useAcpLifecycle, useAcpWarmStart, useDefaultAgent, useGitRepository, useStuckCancel, useTurnAnnouncement,
} from "./acp-panel-effects";
import { AcpSessionStatus, AcpStartingRow, acpStatusShown, canReconnect, useAcpQueueViews } from "./acp-panel-sections";
import { AcpMinimap, AcpTimeline } from "./acp-timeline";
import { startConversation } from "./acp-warm";
import { AcpComposer, acpDraftId, restoreDraft, type AcpPlaceholderState } from "./AcpComposer";
import { AgentLogo } from "./AgentLogo";
import { useAcpConversation, useAcpHasMessages } from "./conversation";

const CleanLibraryDialog = lazy(() =>
  import("@/components/layout/CleanLibraryDialog").then((module) => ({ default: module.CleanLibraryDialog })),
);

const EMPTY_PERMISSIONS: never[] = [];
const EMPTY_ELICITATIONS: never[] = [];
const EMPTY_QUEUE: never[] = [];
const NO_SKILLS: readonly SkillEntry[] = [];

interface AcpNoteOverrides {
  readonly placeholders?: Partial<Record<AcpPlaceholderState, string>>;
  readonly slashItems?: readonly SlashItem[];
  readonly onSlashSelect?: (item: SlashItem) => void;
}

export interface AcpWorkspaceAssistantProps {
  projectId: string;
  slot?: string;
  projectName?: string;
  tree?: readonly FileEntry[];
  variant?: "workspace" | "note";
  extraSelections?: () => readonly AcpSelection[];
  layout?: AssistantScopeLayout;
  runtimeScope?: string;
  builtInModelMemory?: AssistantScopeModelMemory;
  builtInComposerId?: string;
  acceptsHandoff?: boolean;
  composerHandle?: Ref<ChatComposerHandle>;
  composerCornerAction?: ReactNode;
  composerCardWrapper?: (card: ReactNode) => ReactNode;
  noteOverrides?: AcpNoteOverrides;
  replyTransform?: (text: string) => string;
  turnExtras?: (turnId: string) => ReactNode;
  work?: AssistantScopeWork;
  warm?: boolean;
}

function homeSubtitle(t: TFunction<["common", "ai"]>, session: AcpSession | undefined, agent: string, project: string | null) {
  if (session?.status === "ready") return t(($) => $.ai.acp.readySubtitle, { agent });
  return project ? t(($) => $.ai.acp.projectSubtitle, { project }) : undefined;
}

function panelPhase(starting: boolean, session: AcpSession | undefined, running: boolean): AssistantLayoutParts["phase"] {
  if (starting) return "starting";
  if (session?.status === "cancelling") return "stopping";
  return running ? "working" : "idle";
}

function presetText(typed: string, prompt: string): string {
  if (typed.includes(prompt)) return typed;
  return typed.trim() ? `${typed.trimEnd()}\n\n${prompt}` : prompt;
}

export function useAcpPanelParts(props: Readonly<AcpWorkspaceAssistantProps>): AssistantLayoutParts {
  const {
    projectId, slot, projectName: scopedName, tree, variant = "workspace", extraSelections, runtimeScope,
    builtInModelMemory, builtInComposerId, acceptsHandoff, composerHandle, composerCornerAction, composerCardWrapper,
    noteOverrides, replyTransform, turnExtras, work, warm,
  } = props;
  const { t } = useTranslation(["common", "ai"]);
  const key = slot ?? projectId;
  const workspace = variant === "workspace";
  const researchChatActions = useResearchChatActions(projectId);
  const catalog = useAcpSessionsStore((state) => state.catalog);
  const activeId = useAcpSessionsStore((state) => state.activeByProject[key] ?? null);
  const agentId = useAcpSessionsStore((state) => state.composers[key]?.agentId ?? null);
  const shown = useAcpSessionView(activeId);
  const session = shown && (!agentId || shown.agentId === agentId) ? shown : undefined;
  const sessionId = session?.id ?? null;
  const hasEarlier = useAcpSessionsStore((state) => (sessionId ? (state.events[sessionId]?.[0]?.sequence ?? 0) > 1 : false));
  const permissions = useAcpSessionsStore((state) => (sessionId ? state.permissions[sessionId] ?? EMPTY_PERMISSIONS : EMPTY_PERMISSIONS));
  const elicitations = useAcpSessionsStore((state) => (sessionId ? state.elicitations[sessionId] ?? EMPTY_ELICITATIONS : EMPTY_ELICITATIONS));
  const queue = useAcpSessionsStore((state) => (sessionId ? state.queues[sessionId] ?? EMPTY_QUEUE : EMPTY_QUEUE));
  const sending = useAcpSessionsStore((state) => (sessionId ? (state.sending[sessionId] ?? 0) > 0 : false));
  const error = useAcpSessionsStore((state) => state.errors[key] ?? null);
  const sessionError = useAcpSessionsStore((state) => (sessionId ? state.sessionErrors[sessionId] ?? null : null));
  const starting = useAcpSessionsStore((state) => state.starting[key] ?? false);
  const unstarted = useAcpSessionsStore((state) => (sessionId ? state.warm[sessionId] !== undefined : false));
  const setError = useCallback((message: string | null) => {
    const store = useAcpSessionsStore.getState();
    store.setError(key, message);
    const visible = store.activeByProject[key];
    if (message === null && visible) store.setSessionError(visible, null);
  }, [key]);
  const [busy, setBusy] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [cleanLibraryOpen, setCleanLibraryOpen] = useState(false);
  const [openingText, setOpeningText] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<ChatComposerHandle>(null);
  const attachComposer = useCallback((handle: ChatComposerHandle | null) => {
    composerRef.current = handle;
    if (typeof composerHandle === "function") composerHandle(handle);
    else if (composerHandle) composerHandle.current = handle;
  }, [composerHandle]);
  const running = session?.status === "running" || session?.status === "cancelling" || sending;
  const conversation = useAcpConversation(sessionId, sending, replyTransform);
  const hasMessages = useAcpHasMessages(conversation);
  const follow = useConversationFollow(scrollRef, { working: running, resetKey: sessionId });
  const selectedAgent = useMemo(() => catalog.find((agent) => agent.definition.id === agentId), [catalog, agentId]);
  const sessionAgent = useMemo(
    () => (session ? catalog.find((agent) => agent.definition.id === session.agentId) : undefined),
    [catalog, session],
  );
  const agentNameOf = useCallback(
    (id: string) => catalog.find((agent) => agent.definition.id === id)?.definition.name ?? id,
    [catalog],
  );
  const agentName = session ? agentNameOf(session.agentId) : (selectedAgent?.definition.name ?? agentId);
  const shownName = agentName ?? t(($) => $.ai.acp.startingFallback);
  const workspaceName = useFilesStore((state) => state.projectName);
  const workspaceTree = useFilesStore((state) => state.tree);
  const projectName = scopedName ?? workspaceName;
  const skills = useSkills(projectId).data ?? NO_SKILLS;
  const gitRepository = useGitRepository(projectId);
  const restricted = useFolderAccessStore((state) => folderIsRestricted(state, projectId));
  const trusting = useFolderAccessStore((state) => state.trusting);
  const grant = useFolderAccessStore((state) => state.grant);
  const stuck = useStuckCancel(session);

  const focusComposer = useCallback(() => {
    requestAnimationFrame(() => composerRef.current?.focus());
  }, []);
  const followSentMessage = useCallback(() => follow.followNewTurn(), [follow]);
  const perform = useCallback(async (action: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (error_) {
      if (!acpStartCancelled(error_)) setError(acpError(error_));
    } finally {
      setBusy(false);
    }
  }, [setError]);
  const performConnecting = useCallback(async (action: () => Promise<void>) => {
    setConnecting(true);
    try {
      await perform(action);
    } finally {
      setConnecting(false);
    }
  }, [perform]);
  const performStart = useCallback(async (action: () => Promise<void>) => {
    const release = work?.hold();
    try {
      await perform(action);
    } finally {
      release?.();
    }
  }, [perform, work]);
  const performVoid = useCallback((action: () => Promise<void>) => void perform(action), [perform]);

  useAcpLifecycle(key, projectId, setError);
  useDefaultAgent(key, agentId, shown?.agentId, catalog);
  useAcpWarmStart(key, warm, selectedAgent, work?.projectId ?? projectId);
  useTurnAnnouncement(running, conversation, shownName);

  const answerPermission = useCallback(async (id: string, option: string | null) => {
    if (!sessionId) return;
    try {
      await acpPermission(projectId, sessionId, id, option);
    } catch (error_) {
      throw new Error(acpError(error_));
    }
    if (option !== null && permissions.some((request) => request.id === id && request.grant)) {
      void useLinkedRootsStore.getState().refresh();
    }
    if (option !== null || useAcpSessionsStore.getState().sessions[sessionId]?.status !== "running") return;
    await acpCancel(projectId, sessionId)
      .then(() => useAcpSessionsStore.getState().resync(projectId, sessionId))
      .catch((error_: unknown) => setError(acpError(error_)));
  }, [permissions, projectId, sessionId, setError]);
  const approvalViews = useMemo(
    () => permissions.map((request) => acpApprovalView(request, { onChoose: answerPermission })),
    [answerPermission, permissions],
  );
  const approvalNotice = useApprovalStrip(approvalViews, focusComposer);
  const answerQuestion = useCallback(async (
    id: string,
    action: "accept" | "decline" | "cancel",
    content?: Record<string, unknown>,
  ) => {
    if (!sessionId) return false;
    setError(null);
    try {
      await acpElicitationRespond(projectId, sessionId, id, action, content ?? null);
      return true;
    } catch (error_) {
      setError(acpError(error_));
      return false;
    }
  }, [projectId, sessionId, setError]);

  const canStart = !!selectedAgent && acpUsable(selectedAgent) && !busy && !running;
  const start = useCallback(() => void performStart(async () => {
    if (!agentId) return;
    const workProjectId = work ? await work.prepare(null, true) : null;
    if (work && !workProjectId) return;
    const shownDraft = acpDraftId(key, agentId, session);
    await startConversation(key, agentId, workProjectId);
    const state = useAcpSessionsStore.getState();
    const started = state.sessions[state.activeByProject[key] ?? ""];
    if (started) useComposerDrafts.getState().moveDraft(shownDraft, acpDraftId(key, null, started));
  }), [agentId, key, performStart, session, work]);
  const startWithDraft = useCallback((draft: AcpPromptDraft) => {
    if (!agentId) return;
    followSentMessage();
    setOpeningText(draft.text);
    const life = acpSlotLife(key);
    const giveBack = () => {
      if (!life.aborted) restoreDraft(key, acpPickComposerId(key, agentId), draft);
    };
    void performStart(async () => {
      try {
        const workProjectId = work ? await work.prepare(draft.text, true) : null;
        if (work && !workProjectId) {
          giveBack();
          return;
        }
        await startConversation(key, agentId, workProjectId, draft);
      } catch (error_) {
        giveBack();
        throw error_;
      } finally {
        setOpeningText("");
      }
    });
  }, [agentId, followSentMessage, key, performStart, work]);

  useAcpHandoff({
    enabled: acceptsHandoff === true,
    slot: key,
    agentId,
    selectedAgent,
    session,
    unstarted,
    focusComposer,
    startWithDraft,
    onError: setError,
  });

  const writeDraft = useCallback((text: (typed: string) => string) => {
    const draftId = acpDraftId(key, agentId, session);
    const drafts = useComposerDrafts.getState();
    drafts.setText(draftId, text(drafts.drafts[draftId]?.text ?? ""));
    focusComposer();
  }, [agentId, focusComposer, key, session]);
  const pickSkill = useCallback((skill: Pick<SkillEntry, "id">, prompt?: string) => writeDraft((typed) => {
    const command = `/${skill.id} `;
    const body = (prompt === undefined ? typed : presetText(typed, prompt)).trimStart();
    return body.startsWith(command) ? body : `${command}${body}`;
  }), [writeDraft]);
  const openSkillsSettings = useCallback(() => {
    const settings = useSettingsStore.getState();
    settings.setSettingsInitialSection("ai");
    settings.setSettingsScrollTarget("ai-skills");
    settings.setSettingsOpen(true);
  }, []);
  const pickPreset = useCallback((preset: ResearchPreset) => {
    if (preset.action === "clean-library") {
      setCleanLibraryOpen(true);
      return;
    }
    const presetSkill = preset.skillId
      ? skills.find((entry) => entry.id === preset.skillId && entry.validation.status === "valid" && isSkillAvailable(entry))
      : undefined;
    if (presetSkill) pickSkill(presetSkill, preset.prompt);
    else writeDraft((typed) => presetText(typed, preset.prompt));
  }, [pickSkill, skills, writeDraft]);
  const quickStarts = useMemo(() => (workspace ? cliResearchPresets({ gitRepository }) : []).map((preset) => ({
    id: preset.id,
    label: preset.label,
    icon: preset.icon,
    onSelect: () => pickPreset(preset),
  })), [gitRepository, pickPreset, workspace]);

  const commitTurn = useMemo(() => (session && !isDelegatedSession(session) && gitRepository && !session.remote
    ? (turnId: string, paths: string[], message: string) =>
        acpCommitTurn(projectId, session.id, turnId, message, paths).then(() => undefined)
    : undefined), [gitRepository, projectId, session]);
  const reconnect = useCallback(() => {
    if (!session) return;
    void performConnecting(async () => {
      useAcpSessionsStore.getState().setSnapshot(await acpReconnect(projectId, session.id));
    });
  }, [performConnecting, projectId, session]);
  const disconnect = useCallback(() => {
    if (session) void perform(() => acpDisconnect(projectId, session.id));
  }, [perform, projectId, session]);
  const loadEarlier = useCallback(() => {
    if (sessionId) void perform(() => useAcpSessionsStore.getState().loadEarlier(projectId, sessionId));
  }, [perform, projectId, sessionId]);

  const controls = useAcpComposerControls({
    projectId,
    slot: key,
    session,
    agent: selectedAgent,
    agentId,
    agentName: shownName,
    connecting: connecting || starting,
    running: running || busy,
    composerId: acpDraftId(key, agentId, session),
    runtimeScope,
    builtInMemory: builtInModelMemory,
    builtInComposerId,
    onError: setError,
  });
  const header = useAcpHeader({
    projectId,
    slot: key,
    workspace,
    session,
    agentName: shownName,
    importAgent: selectedAgent,
    project: projectName ? { id: projectId, name: projectName } : null,
    busy,
    running,
    canStart,
    perform: performVoid,
    onNewConversation: start,
    onError: setError,
  });
  const usageMeter = useMemo(
    () => (Object.keys(header.usage.snapshot).length > 0 ? <UsageMeter {...header.usage} /> : undefined),
    [header.usage],
  );
  const queueViews = useAcpQueueViews(key, queue, session, agentId, focusComposer);

  const stripItems = useProjectStripItems(workspace ? projectId : null);
  const stripLabel = t(($) => $.ai.composer.stripLabel);
  const workspaceMenu = workspace ? work?.menu : undefined;
  const stripNode = useMemo(
    () => <ComposerContextStrip items={stripItems} label={stripLabel} workspace={workspaceMenu} />,
    [stripItems, stripLabel, workspaceMenu],
  );
  const agentLogo = useMemo(() => (agentId ? <AgentLogo agentId={agentId} size={16} /> : undefined), [agentId]);
  const draftProblem = isDraftProblem(sessionError) ? sessionError : null;

  const notices = useMemo(() => {
    const items = [...acpNotices({
      projectId,
      session,
      sessionAgent,
      selectedAgent,
      agentName: shownName,
      busy,
      trust: restricted ? { trusting: trusting !== null, grant: () => void grant("folder") } : null,
      elicitations,
      perform: (action) => void performConnecting(action),
      answer: answerQuestion,
      onError: setError,
    })];
    if (work?.notice) items.push(work.notice);
    if (approvalNotice) items.push(approvalNotice);
    return items;
  }, [
    answerQuestion, approvalNotice, busy, elicitations, grant, performConnecting, projectId, restricted, selectedAgent,
    session, sessionAgent, setError, shownName, trusting, work?.notice,
  ]);
  const banners = useMemo(() => acpBanners({
    error,
    sessionError: draftProblem ? null : sessionError,
    session,
    onDismissError: () => useAcpSessionsStore.getState().setError(key, null),
    onDismissSessionError: () => {
      if (sessionId) useAcpSessionsStore.getState().setSessionError(sessionId, null);
    },
  }), [draftProblem, error, key, session, sessionError, sessionId]);

  const paths = useMemo(() => ({
    tree: tree ?? workspaceTree,
    projectRoot: session?.projectPath ?? null,
    openFile: researchChatActions.openArtifact,
    revealFolder: FILE_PATH_ACTIONS.revealInFileManager,
  }), [researchChatActions.openArtifact, session?.projectPath, tree, workspaceTree]);
  const timeline = (
    <AcpTimeline
      conversation={conversation}
      sessionId={sessionId}
      projectId={work?.projectId ?? projectId}
      actions={researchChatActions}
      scrollRef={scrollRef}
      follow={follow}
      assistantName={shownName}
      paths={paths}
      hasEarlier={hasEarlier}
      loadingEarlier={busy}
      onLoadEarlier={loadEarlier}
      onCommit={commitTurn}
      commitDefaultMessage={t(($) => $.ai.acp.commit.defaultMessage, { agent: shownName })}
      turnExtras={turnExtras}
    />
  );
  const sessionStatus = session && acpStatusShown(session, stuck) ? (
    <AcpSessionStatus
      session={session}
      stuck={stuck}
      agentName={shownName}
      busy={busy}
      onReconnect={reconnect}
      onDisconnect={disconnect}
    />
  ) : null;
  const startingRow = (busy || starting) && !hasMessages ? (
    <AcpStartingRow
      slot={key}
      agentId={agentId}
      agentName={shownName}
      cancellable={starting}
      onError={setError}
    />
  ) : null;
  const homeLead = startingRow ? (
    <div className="flex w-full min-w-0 flex-col gap-4">
      {openingText && <MessageItem msg={{ role: "user", content: openingText }} />}
      {startingRow}
    </div>
  ) : (
    <>
      <AssistantHome
        section="lead"
        before={agentId ? (
          <span className="flex size-16 items-center justify-center rounded-2xl border bg-background shadow-sm">
            <AgentLogo agentId={agentId} size={30} />
          </span>
        ) : null}
        subtitle={homeSubtitle(t, session, shownName, projectName)}
        skills={skills}
        onPickSkill={pickSkill}
      />
      {sessionStatus}
    </>
  );

  return {
    working: running,
    hasMessages,
    scrollRef,
    onScroll: follow.onScroll,
    composer: (
      <AcpComposer
        ref={attachComposer}
        projectId={projectId}
        slot={key}
        tree={tree}
        quoteEditor={workspace}
        extraSelections={extraSelections}
        session={session}
        unstarted={unstarted}
        agent={selectedAgent}
        agentId={agentId}
        agentName={agentName}
        hasMessages={hasMessages}
        validation={draftProblem}
        placeholders={noteOverrides?.placeholders}
        extraSlashItems={noteOverrides?.slashItems}
        onExtraSlash={noteOverrides?.onSlashSelect}
        onStart={startWithDraft}
        onSend={followSentMessage}
        onError={setError}
        onReconnect={session && acpStatusShown(session, false) && canReconnect(session) ? reconnect : undefined}
        approvalPending={approvalBlocks(approvalNotice)}
        leading={controls.leading}
        pickers={controls.pickers}
        usage={usageMeter}
        onOpenModelPicker={controls.openPicker}
        cornerAction={composerCornerAction}
        contextStrip={stripNode}
        cardWrapper={composerCardWrapper}
      />
    ),
    dialogs: (
      <>
        {header.dialogs}
        {cleanLibraryOpen && (
          <Suspense fallback={null}>
            <CleanLibraryDialog open onClose={() => setCleanLibraryOpen(false)} />
          </Suspense>
        )}
      </>
    ),
    newChat: start,
    openHistory: header.openHistory,
    stop: () => {
      if (session?.status === "running") void acpCancel(projectId, session.id).catch((error_: unknown) => setError(acpError(error_)));
    },
    chatCount: header.chatCount,
    setup: null,
    runtime: "acp",
    phase: panelPhase(starting, session, running),
    label: t(($) => $.ai.acp.assistantAriaLabel),
    header: header.header,
    agentLabel: shownName,
    agentLogo,
    homeLead,
    home: startingRow && openingText ? null : (
      <AssistantHome
        section="shelf"
        skills={skills}
        showSkills={!!session}
        showQuickStarts={quickStarts.length > 0}
        quickStarts={quickStarts}
        onPickSkill={pickSkill}
        onOpenSkills={openSkillsSettings}
        quickStartTestId="acp-quick-start"
      />
    ),
    timeline,
    banners,
    notices,
    queue: <LazyQueuedPrompts items={queueViews} />,
    status: startingRow ?? sessionStatus,
    overlays: <AcpMinimap conversation={conversation} scrollRef={scrollRef} />,
    scrollToEnd: scrollToEndSlot(hasMessages, follow),
  };
}
