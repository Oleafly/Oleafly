import { useMemo, useSyncExternalStore } from "react";
import { Check, Shield } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import { agentTodoProgress, type AgentTodo } from "@/store/agent-todos";
import {
  agentFileChangeTotals,
  type AgentFileChange,
  type AgentFileChangeTurn,
} from "@/store/agent-file-changes";
import { selectScopeRuntime, useAssistantRuntimeStore } from "@/store/assistant-runtime";
import { shownChats, useChatsStore } from "@/store/chats";
import { useFilesStore } from "@/store/files";
import { AttachedNoticeStack, type AttachedNoticeItem } from "@/components/ui/attached-notice";
import { Button } from "@/components/ui/button";
import { DiffStat } from "@/components/ui/diff-stat";
import { FileChangeRow } from "@/components/ui/file-change-row";
import { Popover } from "@/components/ui/popover";
import { delegatedAcpSessions, useAcpListeners } from "@/components/ai/approvals/use-delegated-approvals";
import { activeChatRuns, isWorkspaceScope, subscribeChatRun, tabIdOfScope } from "@/components/ai/chat-run-registry";
import { agentTabStatus, selectShownAgentTabIds, useAgentTabs, useAgentTabStatus } from "@/components/ai/tabs/agent-tabs";
import { revealWorkspaceAssistant, useAssistantShown } from "@/components/ai/tabs/reveal-agent-tab";
import { cn } from "@/lib/utils";

interface AgentPlanApproval {
  status: "awaiting" | "approved";
  busy?: boolean;
  onApprove: () => void;
  onRevise: () => void;
}

function AgentPlanStatusBadge({ status }: Readonly<{ status: AgentPlanApproval["status"] }>) {
  const { t } = useTranslation(["common", "ai"]);
  return (
    <span
      data-testid="agent-plan-status"
      className={cn(
        "rounded-full px-1.5 py-px text-[0.625rem] font-medium",
        status === "awaiting"
          ? "bg-violet-500/15 text-violet-600 dark:text-violet-300"
          : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
      )}
    >
      {status === "awaiting"
        ? t(($) => $.ai.chat.plan.statusAwaiting)
        : t(($) => $.ai.chat.plan.statusApproved)}
    </span>
  );
}

function ChangedFile({ file, state }: Readonly<{ file: AgentFileChange; state: "changed" | "committed" }>) {
  return (
    <FileChangeRow
      path={file.path}
      data-file-change-state={state}
      stat={<DiffStat added={file.additions} removed={file.deletions} className="text-[0.6875rem]" />}
      className="px-0"
    />
  );
}

function FileChangeDetails({ turn }: Readonly<{ turn: AgentFileChangeTurn }>) {
  const { t } = useTranslation(["common", "ai"]);
  const changed = Object.values(turn.changedFiles);
  const committed = new Map<string, AgentFileChange[]>();
  for (const file of turn.committedFiles) {
    const commitId = file.commitId ?? "committed";
    const files = committed.get(commitId) ?? [];
    files.push(file);
    committed.set(commitId, files);
  }

  return (
    <div className="min-w-56 space-y-2 text-left font-normal">
      {changed.length > 0 && (
        <div>
          <div className="text-[0.625rem] font-semibold uppercase tracking-wide text-muted-foreground">
            {t(($) => $.ai.chat.fileChanges.changed)}
          </div>
          {changed.map((file) => (
            <ChangedFile key={file.path} file={file} state="changed" />
          ))}
        </div>
      )}
      {[...committed.entries()].map(([commitId, files]) => (
        <div key={commitId} data-commit-id={commitId}>
          <div className="text-[0.625rem] font-semibold uppercase tracking-wide text-muted-foreground">
            {t(($) => $.ai.chat.fileChanges.committed, { commit: commitId.slice(0, 7) })}
          </div>
          {files.map((file) => (
            <ChangedFile key={file.path} file={file} state="committed" />
          ))}
        </div>
      ))}
    </div>
  );
}

export function RunStatusLine({
  todos,
  turn,
  approval,
  panelMaxHeight,
}: Readonly<{
  todos: readonly AgentTodo[];
  turn: AgentFileChangeTurn | null;
  approval?: AgentPlanApproval;
  panelMaxHeight?: number;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const progress = agentTodoProgress(todos);
  const totals = agentFileChangeTotals(turn);
  const hasSteps = progress.total > 0;
  if (!approval && !hasSteps && totals.files === 0) return null;
  const done = todos.filter((todo) => todo.status === "completed").length;
  const awaiting = approval?.status === "awaiting";
  return (
    <div
      data-testid="agent-status-pill"
      data-plan-status={approval?.status ?? "none"}
      className="flex min-h-7 min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1 px-1 text-xs text-muted-foreground"
    >
      {approval && <AgentPlanStatusBadge status={approval.status} />}
      {hasSteps && (
        <span data-pill-segment="steps" className="tabular-nums">
          {t(($) => $.ai.chat.runSummary.stepsDone, { done, total: progress.total })}
        </span>
      )}
      {turn && totals.files > 0 && (
        <Popover
          openOnHover
          closeOnClick={false}
          side="top"
          contentAriaLabel={t(($) => $.ai.chat.plan.headingChanges)}
          triggerClassName="h-6 gap-1 px-1.5 text-xs font-normal text-muted-foreground"
          className="w-auto p-2.5"
          trigger={
            <span data-pill-segment="review" className="flex items-center gap-1">
              {t(($) => $.ai.chat.runSummary.filesChanged, { count: totals.files })}
              <DiffStat added={totals.additions} removed={totals.deletions} />
            </span>
          }
        >
          <div
            data-testid="agent-file-changes"
            className="max-h-72 overflow-y-auto"
            style={panelMaxHeight === undefined ? undefined : { maxHeight: panelMaxHeight }}
          >
            <FileChangeDetails turn={turn} />
          </div>
        </Popover>
      )}
      {awaiting && approval && (
        <span className="ml-auto flex items-center gap-1">
          <Button type="button" variant="ghost" size="xs" disabled={approval.busy} onClick={approval.onRevise}>
            {t(($) => $.ai.chat.plan.revise)}
          </Button>
          <Button type="button" size="xs" disabled={approval.busy} onClick={approval.onApprove}>
            <Check aria-hidden />
            {t(($) => $.ai.chat.plan.approve)}
          </Button>
        </span>
      )}
    </div>
  );
}

interface WaitingSubagentChat {
  readonly scope: string;
  readonly chatId: string;
  readonly projectId: string | null;
}

const FIELD = "\u0000";
const RECORD = "\u0001";

function subscribeSubagentRuns(onChange: () => void): () => void {
  const stops = [
    subscribeChatRun(onChange),
    useChatsStore.subscribe(onChange),
    useAcpSessionsStore.subscribe(onChange),
    useAssistantRuntimeStore.subscribe(onChange),
    useAgentTabs.subscribe(onChange),
    useAgentTabStatus.subscribe(onChange),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}

function tabOnScreen(projectId: string | null, tabId: string): boolean {
  if (useFilesStore.getState().projectId !== projectId) return false;
  const state = useAgentTabs.getState();
  const tab = state.tabs(projectId).find((entry) => entry.id === tabId);
  if (!tab || !selectShownAgentTabIds(projectId)(state).includes(tabId)) return false;
  return tab.runtime === "builtin" && !agentTabStatus(useAgentTabStatus.getState(), tabId).chatHidden;
}

function chatOnScreen({ scope, chatId, projectId }: WaitingSubagentChat, workspaceShown: boolean): boolean {
  if (shownChats(useChatsStore.getState(), scope).activeId !== chatId) return false;
  const tabId = tabIdOfScope(scope);
  if (tabId) return workspaceShown && tabOnScreen(projectId, tabId);
  if (selectScopeRuntime(scope)(useAssistantRuntimeStore.getState()) !== "built-in") return false;
  return !isWorkspaceScope(scope) || workspaceShown;
}

function subagentRuns(workspaceShown: boolean): string {
  const chats = useChatsStore.getState();
  const { permissions } = useAcpSessionsStore.getState();
  return activeChatRuns()
    .flatMap(({ scope, chatId, projectId }) => {
      if (!chatId) return [];
      const messages = chats.liveOrSaved(chatId, scope) ?? [];
      const children = delegatedAcpSessions(messages.flatMap((message) => message.subagents ?? []));
      if (children.length === 0) return [];
      const asking = children.some((child) => (permissions[child.sessionId]?.length ?? 0) > 0);
      const waiting = asking && !chatOnScreen({ scope, chatId, projectId }, workspaceShown);
      return [`${waiting ? "1" : "0"}${scope}${FIELD}${chatId}${FIELD}${projectId ?? ""}`];
    })
    .join(RECORD);
}

function useWaitingSubagentChats(): readonly WaitingSubagentChat[] {
  const workspaceShown = useAssistantShown();
  const runs = useSyncExternalStore(subscribeSubagentRuns, () => subagentRuns(workspaceShown), () => "");
  useAcpListeners(runs !== "");
  return useMemo(
    () =>
      runs
        .split(RECORD)
        .filter((run) => run.startsWith("1"))
        .map((run) => {
          const [scope, chatId, projectId] = run.slice(1).split(FIELD);
          return { scope, chatId, projectId: projectId || null };
        }),
    [runs],
  );
}

function showChat({ scope, chatId, projectId }: WaitingSubagentChat): void {
  const tabId = tabIdOfScope(scope);
  if (tabId) {
    const tabs = useAgentTabs.getState();
    tabs.activateTab(projectId, tabId);
    tabs.updateTab(projectId, tabId, { conversation: { kind: "builtin", chatId }, view: "chat" });
  } else {
    const runtime = useAssistantRuntimeStore.getState();
    if (selectScopeRuntime(scope)(runtime) !== "built-in") runtime.setScopeRuntime(scope, "built-in");
    const chats = useChatsStore.getState();
    if (shownChats(chats, scope).activeId !== chatId) chats.setActive(chatId, scope);
    if (!isWorkspaceScope(scope)) return;
  }
  revealWorkspaceAssistant();
}

export function SubagentApprovalNotice() {
  const { t } = useTranslation(["common", "ai"]);
  const waiting = useWaitingSubagentChats().at(0);
  if (!waiting) return null;
  const notice: AttachedNoticeItem = {
    id: `subagent-approval:${waiting.chatId}`,
    group: "attention",
    tone: "warning",
    icon: Shield,
    title: t(($) => $.ai.approvalRow.subagentWaiting),
    actions: [
      {
        id: "show",
        label: t(($) => $.ai.approvalRow.show),
        variant: "outline",
        onSelect: () => showChat(waiting),
        testId: "subagent-approval-show",
      },
    ],
    testId: "subagent-approval",
  };
  return (
    <div className="w-[22rem] max-w-full rounded-2xl shadow-lg">
      <AttachedNoticeStack items={[notice]} placement="separate" />
    </div>
  );
}
