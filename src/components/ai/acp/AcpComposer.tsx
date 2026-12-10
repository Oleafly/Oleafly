import { forwardRef, useCallback, useImperativeHandle, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  ChatComposer, type ChatComposerHandle, type MentionItem, type SlashItem,
} from "@/components/ai/composer/ChatComposer";
import type { ComposerSlots } from "@/components/ai/composer/contract";
import { buildMentionEntries } from "@/components/ai/mention-entries";
import { InlineAlert } from "@/components/ui/inline-alert";
import { acpCancel, acpError, acpUsable, type AcpAgentStatus, type AcpSession } from "@/lib/acp";
import type { ComposerContextItem } from "@/lib/composer-context";
import { mentionInsertText } from "@/lib/composer-tokens";
import { logError } from "@/lib/log";
import { enabledSkills, parseSkillCommand, useSkills, type SkillEntry } from "@/lib/skills";
import type { FileEntry } from "@/lib/tauri";
import { acpComposerId, useAcpSessionsStore, type AcpPromptDraft, type AcpSelection } from "@/store/acp-sessions";
import { EMPTY_ATTACHMENTS, EMPTY_CONTEXT, useComposerDrafts } from "@/store/composer-drafts";
import { useFilesStore } from "@/store/files";
import { acpAttachmentKinds, acpMentionItems, acpSkillItems, acpSlashItems, composerMode } from "./acp-composer";
import { promptMentions } from "./acp-attachments";
import { settleSelectionQuotes, unsettleSelectionQuote, useSelectionQuote } from "./selection-quote";

export type AcpPlaceholderState = "start" | "ready" | "connecting" | "running" | "idle";

const SELECTION_KIND = "selection";
const SELECTION_PREFIX = "selection:";
const NO_SELECTIONS: readonly AcpSelection[] = [];
const NO_SKILLS: readonly SkillEntry[] = [];
const NO_SLASH_ITEMS: readonly SlashItem[] = [];

export function acpDraftId(projectId: string, agentId: string | null, session: AcpSession | undefined): string {
  return session ? acpComposerId(projectId, session.agentId, session.id) : acpComposerId(projectId, agentId);
}

function takeDraft(slot: string, composerId: string, tree: readonly FileEntry[], skills: readonly SkillEntry[]): AcpPromptDraft {
  const draft = useComposerDrafts.getState().drafts[composerId];
  const typed = draft?.text ?? "";
  const command = parseSkillCommand(typed, enabledSkills(skills));
  const text = command ? command.text : typed;
  return {
    text,
    attachments: (draft?.attachments ?? EMPTY_ATTACHMENTS).filter((item) => item.status === "ready"),
    mentions: promptMentions(text, tree),
    selections: [...(useAcpSessionsStore.getState().composers[slot]?.selections ?? NO_SELECTIONS)],
    skill: command ? { id: command.skill.id, name: command.skill.name } : null,
    context: [...(draft?.context ?? EMPTY_CONTEXT)],
  };
}

function clearDraft(slot: string, composerId: string): void {
  const drafts = useComposerDrafts.getState();
  drafts.setText(composerId, "");
  drafts.setAttachments(composerId, []);
  drafts.clearContext(composerId);
  settleSelectionQuotes(slot, useAcpSessionsStore.getState().composers[slot]?.selections ?? NO_SELECTIONS);
  useAcpSessionsStore.getState().setComposer(slot, { selections: [] });
}

export function restoreDraft(slot: string, composerId: string, draft: AcpPromptDraft): void {
  const drafts = useComposerDrafts.getState();
  const current = drafts.drafts[composerId];
  const text = draft.skill ? [`/${draft.skill.id}`, draft.text].filter(Boolean).join(" ") : draft.text;
  if (text && !current?.text) drafts.setText(composerId, text);
  else if (text) drafts.setText(composerId, `${text}\n\n${current?.text ?? ""}`);
  const known = new Set((current?.attachments ?? EMPTY_ATTACHMENTS).map((item) => item.id));
  drafts.addAttachments(composerId, draft.attachments.filter((item) => !known.has(item.id)));
  drafts.addContext(composerId, draft.context ?? EMPTY_CONTEXT);
  const selections = useAcpSessionsStore.getState().composers[slot]?.selections ?? NO_SELECTIONS;
  if (selections.length > 0 || draft.selections.length === 0) return;
  unsettleSelectionQuote(slot);
  useAcpSessionsStore.getState().setComposer(slot, { selections: draft.selections });
}

function withContext(draft: AcpPromptDraft, extra?: () => readonly AcpSelection[]): AcpPromptDraft {
  const added = extra?.() ?? [];
  return added.length > 0 ? { ...draft, selections: [...added, ...draft.selections] } : draft;
}

function isEmpty(draft: AcpPromptDraft): boolean {
  return !draft.text.trim()
    && draft.attachments.length === 0
    && draft.selections.length === 0
    && !draft.skill
    && !draft.context?.length;
}

function quoteItems(selections: readonly AcpSelection[]): ComposerContextItem[] {
  return selections.map((selection) => ({
    id: `${SELECTION_PREFIX}${selection.id}`,
    kind: SELECTION_KIND,
    refId: selection.id,
    label: selection.label,
  }));
}

function placeholderState(mode: ReturnType<typeof composerMode>, session: AcpSession | undefined): AcpPlaceholderState {
  if (mode === "start") return "start";
  if (mode === "send" || mode === "resume") return "ready";
  if (mode === "queue") return session?.status === "connecting" ? "connecting" : "running";
  return "idle";
}

export interface AcpComposerProps
  extends Pick<
    ComposerSlots,
    "leading" | "pickers" | "usage" | "cornerAction" | "contextStrip" | "cardWrapper" | "onOpenModelPicker"
  > {
  projectId: string;
  slot?: string;
  tree?: readonly FileEntry[];
  quoteEditor?: boolean;
  extraSelections?: () => readonly AcpSelection[];
  session: AcpSession | undefined;
  unstarted?: boolean;
  agent: AcpAgentStatus | undefined;
  agentId: string | null;
  agentName: string | null;
  hasMessages: boolean;
  validation?: string | null;
  placeholders?: Partial<Record<AcpPlaceholderState, string>>;
  extraSlashItems?: readonly SlashItem[];
  onExtraSlash?: (item: SlashItem) => void;
  onStart(draft: AcpPromptDraft): void;
  onSend(): void;
  onError(message: string | null): void;
  onReconnect?: () => void;
  approvalPending?: boolean;
}

export const AcpComposer = forwardRef<ChatComposerHandle, AcpComposerProps>(function AcpComposer(
  {
    projectId,
    slot,
    tree: scopedTree,
    quoteEditor = true,
    extraSelections,
    session,
    unstarted = false,
    agent,
    agentId,
    agentName,
    hasMessages,
    validation,
    placeholders,
    extraSlashItems = NO_SLASH_ITEMS,
    onExtraSlash,
    onStart,
    onSend,
    onError,
    onReconnect,
    approvalPending = false,
    leading,
    pickers,
    usage,
    cornerAction,
    contextStrip,
    cardWrapper,
    onOpenModelPicker,
  },
  ref,
) {
  const key = slot ?? projectId;
  const { t } = useTranslation(["common", "ai"]);
  const inner = useRef<ChatComposerHandle>(null);
  useImperativeHandle(ref, () => ({
    focus: () => inner.current?.focus(),
    setCaret: (position) => inner.current?.setCaret(position),
    insertText: (text) => inner.current?.insertText(text),
    openFilePicker: () => inner.current?.openFilePicker(),
    isEmpty: () => inner.current?.isEmpty() ?? true,
    shellElement: () => inner.current?.shellElement() ?? null,
  }), []);
  const composerId = acpDraftId(key, agentId, session);
  const text = useComposerDrafts((state) => state.drafts[composerId]?.text ?? "");
  const attachments = useComposerDrafts((state) => state.drafts[composerId]?.attachments ?? EMPTY_ATTACHMENTS);
  const draftContext = useComposerDrafts((state) => state.drafts[composerId]?.context ?? EMPTY_CONTEXT);
  const selections = useAcpSessionsStore((state) => state.composers[key]?.selections ?? NO_SELECTIONS);
  const workspaceTree = useFilesStore((state) => state.tree);
  const tree = scopedTree ?? workspaceTree;
  const skills = useSkills(projectId).data ?? NO_SKILLS;
  const sending = useAcpSessionsStore((state) => (session ? (state.sending[session.id] ?? 0) > 0 : false));
  const mode = composerMode(unstarted ? undefined : session, !!agent && acpUsable(agent), sending, onReconnect !== undefined);
  const running = session?.status === "running" || session?.status === "cancelling";
  const steering = session?.status === "running" && !!session.capabilities.steering;

  const setText = useCallback(
    (value: string) => useComposerDrafts.getState().setText(composerId, value),
    [composerId],
  );
  const mentionEntries = useMemo(() => buildMentionEntries(tree), [tree]);
  const mentionPaths = useMemo(() => new Set(mentionEntries.map((entry) => entry.path)), [mentionEntries]);
  const skillItems = useMemo(() => acpSkillItems(skills), [skills]);
  const skillIds = useMemo(() => enabledSkills(skills).map((skill) => skill.id), [skills]);
  const slashItems = useMemo<SlashItem[]>(
    () => [...acpSlashItems(session?.availableCommands ?? [], t(($) => $.ai.acp.slash.commands)), ...extraSlashItems],
    [extraSlashItems, session?.availableCommands, t],
  );
  const context = useMemo(
    () => (selections.length > 0 ? [...quoteItems(selections), ...draftContext] : draftContext),
    [draftContext, selections],
  );

  const mentionItems = useCallback(
    (query: string): MentionItem[] => acpMentionItems(mentionEntries, query),
    [mentionEntries],
  );

  const submit = useCallback(() => {
    const draft = takeDraft(key, composerId, tree, skills);
    if (isEmpty(draft)) return;
    if (mode === "start") {
      clearDraft(key, composerId);
      onStart(withContext(draft, extraSelections));
      return;
    }
    if (mode === "resume" && session && onReconnect) {
      clearDraft(key, composerId);
      onError(null);
      onSend();
      useAcpSessionsStore.getState().enqueue(session.id, withContext(draft, extraSelections));
      onReconnect();
      return;
    }
    if (mode !== "send" || !session) return;
    clearDraft(key, composerId);
    onError(null);
    onSend();
    void useAcpSessionsStore.getState().sendPrompt(key, session.id, withContext(draft, extraSelections)).then((sent) => {
      if (!sent) restoreDraft(key, composerId, draft);
    }).catch((error: unknown) => {
      restoreDraft(key, composerId, draft);
      onError(acpError(error));
    });
  }, [composerId, extraSelections, key, mode, onError, onReconnect, onSend, onStart, session, skills, tree]);

  const enqueue = useCallback((): string | null => {
    if (!session) return null;
    const draft = takeDraft(key, composerId, tree, skills);
    if (isEmpty(draft)) return null;
    const id = useAcpSessionsStore.getState().enqueue(session.id, withContext(draft, extraSelections));
    clearDraft(key, composerId);
    onSend();
    return id;
  }, [composerId, extraSelections, key, onSend, session, skills, tree]);

  const queue = useCallback(() => {
    enqueue();
  }, [enqueue]);

  const steer = useCallback(() => {
    const id = enqueue();
    if (id && session) void useAcpSessionsStore.getState().steerQueued(key, session.id, id);
  }, [enqueue, key, session]);

  const stop = useCallback(() => {
    if (session?.status !== "running") return;
    return acpCancel(projectId, session.id)
      .then(() => useAcpSessionsStore.getState().resync(projectId, session.id))
      .catch((error: unknown) => {
        onError(acpError(error));
        throw error;
      });
  }, [onError, projectId, session]);

  const addFiles = useCallback((files: File[]) => {
    void import("@/lib/attachments-intake")
      .then(({ intakeFiles }) => intakeFiles(files, { composerId, scope: projectId, kinds: acpAttachmentKinds(session) }))
      .catch((error: unknown) => logError("attach files to agent prompt", error));
  }, [composerId, projectId, session]);

  const removeAttachment = useCallback(
    (id: string) => useComposerDrafts.getState().removeAttachments(composerId, [id]),
    [composerId],
  );

  const removeContext = useCallback((id: string) => {
    if (!id.startsWith(SELECTION_PREFIX)) {
      useComposerDrafts.getState().removeContext(composerId, [id]);
      return;
    }
    const store = useAcpSessionsStore.getState();
    const current = store.composers[key]?.selections ?? NO_SELECTIONS;
    const removed = current.filter((selection) => `${SELECTION_PREFIX}${selection.id}` === id);
    settleSelectionQuotes(key, removed);
    store.setComposer(key, { selections: current.filter((selection) => !removed.includes(selection)) });
  }, [composerId, key]);

  const dropProjectPaths = useCallback((paths: string[]) => {
    const dirs = new Set(tree.filter((entry) => entry.is_dir).map((entry) => entry.path));
    for (const path of paths) inner.current?.insertText(mentionInsertText(path, dirs.has(path)));
  }, [tree]);

  useSelectionQuote(quoteEditor ? key : null);

  const placeholder = (() => {
    if (approvalPending) return t(($) => $.ai.composer.approvalPending);
    const state = placeholderState(mode, session);
    const override = placeholders?.[state];
    if (override) return override;
    switch (state) {
      case "start":
        return t(($) => $.ai.composer.placeholderNewThread);
      case "ready":
        return hasMessages ? t(($) => $.ai.composer.placeholderDefault) : t(($) => $.ai.composer.placeholderNewThread);
      case "connecting":
        return t(($) => $.ai.acp.composerPlaceholderConnecting);
      case "running":
        return t(($) => $.ai.acp.composerPlaceholderRunning);
      default:
        return t(($) => $.ai.acp.composerPlaceholderIdle);
    }
  })();

  const labels = useMemo(() => ({
    textarea: agentName
      ? t(($) => $.ai.composer.messageAgent, { agent: agentName })
      : t(($) => $.ai.acp.composerAriaLabel),
  }), [agentName, t]);

  return (
    <ChatComposer
      ref={inner}
      composerId={composerId}
      value={text}
      onChange={setText}
      onSubmit={submit}
      busy={mode === "queue"}
      onQueue={queue}
      onSteer={steering ? steer : undefined}
      onStop={running ? stop : undefined}
      stopDisabled={session?.status === "cancelling"}
      runKey={session?.turnId ?? session?.id ?? null}
      disabled={mode === "blocked"}
      sendBlocked={approvalPending}
      placeholder={placeholder}
      attachments={attachments}
      onAddFiles={addFiles}
      onRemoveAttachment={removeAttachment}
      context={context}
      onRemoveContext={removeContext}
      onDropProjectPaths={dropProjectPaths}
      slashItems={slashItems}
      skillItems={skillItems}
      onSlashSelect={onExtraSlash}
      mentionItems={mentionItems}
      highlight={{ skillIds, paths: mentionPaths }}
      labels={labels}
      controlsTestId="acp-composer-controls"
      leading={leading}
      pickers={pickers}
      usage={usage}
      showAttach
      cornerAction={cornerAction}
      contextStrip={contextStrip}
      cardWrapper={cardWrapper}
      onOpenModelPicker={onOpenModelPicker}
      validation={validation ? <InlineAlert size="sm" className="mt-2">{validation}</InlineAlert> : undefined}
    />
  );
});
