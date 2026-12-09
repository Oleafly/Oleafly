import { BarChart3, Download, GitFork, History, LogOut, Plus, Settings2, Trash2 } from "lucide-react";
import type { AssistantHeaderModel, HeaderAction, HeaderMenuItem } from "@/components/ai/assistant-contracts";
import { McpBrandIcon } from "@/components/ai/McpBrandIcon";
import { i18n } from "@/i18n";
import type { AcpSession } from "@/lib/acp";
import { isDelegatedSession } from "@/store/acp-sessions";

export interface AcpHeaderContext {
  readonly session?: AcpSession | null;
  readonly agentName: string;
  readonly busy?: boolean;
  readonly canStart: boolean;
  readonly hasHistory: boolean;
  readonly float?: HeaderAction | null;
  readonly onNewConversation: () => void;
  readonly onOpenHistory: () => void;
  readonly onRename: (title: string) => void;
  readonly onFork: () => void;
  readonly onExport: () => void;
  readonly onSignOut: () => void;
  readonly onDelete: () => void;
  readonly onUsageReport: () => void;
  readonly onMcpServers: () => void;
  readonly onAgentSetup: () => void;
}

function startedLine(session: AcpSession): string | null {
  const revision = session.startRevision?.slice(0, 7);
  if (!revision) return null;
  return session.startDirty
    ? i18n.t(($) => $.ai.acp.header.startedDirty, { revision })
    : i18n.t(($) => $.ai.acp.header.startedAt, { revision });
}

function titleTooltip(session: AcpSession): string | undefined {
  const lines = [
    startedLine(session),
    session.capabilities.protocol === 2 ? i18n.t(($) => $.ai.acp.header.v2) : null,
    session.remote ? i18n.t(($) => $.ai.acp.remote.banner, { host: session.remote.host }) : null,
  ].filter((line): line is string => line !== null);
  return lines.length > 0 ? lines.join(" · ") : undefined;
}

function forkReason(session: AcpSession, running: boolean): string | undefined {
  if (!session.capabilities.fork) return i18n.t(($) => $.ai.acp.header.forkUnsupported);
  return running ? i18n.t(($) => $.ai.acp.header.forkBusy) : undefined;
}

function conversationMenu(session: AcpSession, ctx: AcpHeaderContext): HeaderMenuItem[] {
  const busy = ctx.busy ?? false;
  const running = session.status === "running" || session.status === "cancelling";
  const reason = forkReason(session, running);
  return [
    {
      id: "fork",
      label: i18n.t(($) => $.ai.acp.header.fork),
      icon: GitFork,
      onSelect: ctx.onFork,
      disabled: busy || running || !session.capabilities.fork || session.status !== "ready",
      ...(reason ? { reason } : {}),
      testId: "acp-fork",
    },
    {
      id: "export",
      label: i18n.t(($) => $.ai.acp.export.menuItem),
      icon: Download,
      onSelect: ctx.onExport,
      disabled: busy,
      testId: "acp-export-conversation",
    },
    ...(session.capabilities.logout
      ? [{
          id: "sign-out",
          label: i18n.t(($) => $.ai.acp.header.signOut, { agent: ctx.agentName }),
          icon: LogOut,
          onSelect: ctx.onSignOut,
          disabled: busy || running,
          testId: "acp-sign-out",
        }]
      : []),
    {
      id: "delete",
      label: i18n.t(($) => $.ai.acp.history.delete),
      icon: Trash2,
      onSelect: ctx.onDelete,
      disabled: busy || running,
      ...(running ? { reason: i18n.t(($) => $.ai.acp.history.deleteRunning) } : {}),
      destructive: true,
      separatorBefore: true,
      testId: "acp-delete-conversation",
    },
  ];
}

function headerActions(ctx: AcpHeaderContext, running: boolean): HeaderAction[] {
  const busy = ctx.busy ?? false;
  return [
    {
      id: "new-conversation",
      label: i18n.t(($) => $.ai.acp.newConversation),
      icon: Plus,
      onSelect: ctx.onNewConversation,
      disabled: busy || running || !ctx.canStart,
      testId: "acp-new-conversation",
    },
    {
      id: "history",
      label: i18n.t(($) => $.ai.header.chatHistory),
      icon: History,
      onSelect: ctx.onOpenHistory,
      disabled: busy || running || !ctx.hasHistory,
      testId: "acp-history-picker",
    },
    ...(ctx.float ? [ctx.float] : []),
    {
      id: "usage-report",
      label: i18n.t(($) => $.ai.acp.usageReport),
      icon: BarChart3,
      onSelect: ctx.onUsageReport,
      testId: "acp-usage-report",
    },
    {
      id: "mcp-servers",
      label: i18n.t(($) => $.ai.header.mcpAriaLabel),
      icon: McpBrandIcon,
      onSelect: ctx.onMcpServers,
      testId: "acp-mcp-servers",
    },
    {
      id: "agent-setup",
      label: i18n.t(($) => $.ai.acp.agentSetup),
      icon: Settings2,
      onSelect: ctx.onAgentSetup,
      testId: "acp-agent-setup",
    },
  ];
}

export function acpHeaderModel(ctx: AcpHeaderContext): AssistantHeaderModel {
  const session = ctx.session ?? null;
  const running = session?.status === "running" || session?.status === "cancelling";
  const own = session && !isDelegatedSession(session) ? session : null;
  const tooltip = own ? titleTooltip(own) : undefined;
  return {
    title: session?.title.trim() || null,
    untitledLabel: i18n.t(($) => $.ai.acp.untitledConversation),
    ...(tooltip ? { titleTooltip: tooltip } : {}),
    ...(own ? { onRename: ctx.onRename } : {}),
    menu: own ? conversationMenu(own, ctx) : [],
    actions: headerActions(ctx, running),
    testId: "acp-assistant-header",
  };
}
