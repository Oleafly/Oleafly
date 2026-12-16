import { KeyRound, MessageCircleQuestion, ShieldAlert, Wrench } from "lucide-react";
import type { AttachedNoticeItem, NoticeBannerItem } from "@/components/ui/attached-notice";
import { i18n } from "@/i18n";
import { acpReadiness, type AcpAgentStatus, type AcpElicitation, type AcpSession } from "@/lib/acp";
import { errorText } from "@/lib/app-error";
import { AcpSignIn } from "./AcpSignIn";
import { BridgeInstallCard } from "./AgentReadiness";
import { ElicitationCard } from "./ElicitationCard";

type ElicitationAction = "accept" | "decline" | "cancel";

export interface AcpNoticeContext {
  readonly projectId: string;
  readonly session?: AcpSession;
  readonly sessionAgent?: AcpAgentStatus;
  readonly selectedAgent?: AcpAgentStatus;
  readonly agentName: string;
  readonly busy: boolean;
  readonly trust?: { readonly trusting: boolean; readonly grant: () => void } | null;
  readonly elicitations: readonly AcpElicitation[];
  readonly perform: (action: () => Promise<void>) => void;
  readonly answer: (id: string, action: ElicitationAction, content?: Record<string, unknown>) => Promise<boolean>;
  readonly onError: (message: string) => void;
  readonly writeConsent?: {
    readonly agent: string;
    readonly project: string;
    readonly allow: () => void;
    readonly decline: () => void;
  } | null;
  readonly agentCanEdit?: boolean;
}

interface AcpBannerContext {
  readonly error: string | null;
  readonly sessionError: string | null;
  readonly session?: AcpSession;
  readonly onDismissError: () => void;
  readonly onDismissSessionError: () => void;
}

function environmentNotices(ctx: AcpNoticeContext): AttachedNoticeItem[] {
  const items: AttachedNoticeItem[] = [];
  if (ctx.trust) {
    items.push({
      id: "trust",
      group: "environment",
      tone: "warning",
      icon: ShieldAlert,
      title: i18n.t(($) => $.errors.trust.agents),
      actions: [{
        id: "trust-folder",
        label: i18n.t(($) => $.shell.openedFolder.trust.trustFolder),
        onSelect: ctx.trust.grant,
        variant: "primary",
        disabled: ctx.trust.trusting,
      }],
      busy: ctx.trust.trusting,
      testId: "trust-required-notice",
    });
  }
  const agent = ctx.selectedAgent;
  if (agent && acpReadiness(agent) !== "ready") {
    items.push({
      id: "readiness",
      group: "environment",
      tone: "warning",
      icon: Wrench,
      title: i18n.t(($) => $.ai.acp.setup.needsSetup, { agent: agent.definition.name }),
      body: <BridgeInstallCard agent={agent} onError={ctx.onError} bare />,
      testId: "acp-readiness-card",
    });
  }
  return items;
}

function attentionNotices(ctx: AcpNoticeContext): AttachedNoticeItem[] {
  const items: AttachedNoticeItem[] = [];
  const { session } = ctx;
  if (session?.status === "auth_required") {
    items.push({
      id: "sign-in",
      group: "attention",
      tone: "warning",
      icon: KeyRound,
      title: i18n.t(($) => $.ai.acp.signIn.title, { agent: ctx.agentName }),
      minimizable: true,
      body: (
        <AcpSignIn projectId={ctx.projectId} session={session} agent={ctx.sessionAgent} busy={ctx.busy} perform={ctx.perform} bare />
      ),
      testId: "acp-sign-in-notice",
    });
  }
  for (const request of ctx.elicitations) {
    items.push({
      id: `elicitation:${request.id}`,
      group: "attention",
      tone: "neutral",
      icon: MessageCircleQuestion,
      title: i18n.t(($) => $.ai.acp.elicitation.from, { agent: ctx.agentName }),
      body: (
        <ElicitationCard
          request={request}
          agentName={ctx.agentName}
          onRespond={(action, content) => ctx.answer(request.id, action, content)}
          bare
        />
      ),
      testId: "acp-elicitation-notice",
    });
  }
  const consent = ctx.writeConsent;
  if (consent) {
    items.push({
      id: "write-consent",
      group: "attention",
      tone: "warning",
      title: i18n.t(($) => $.notes.assistant.allowWritesLabel),
      body: (
        <p className="text-xs leading-relaxed text-foreground">
          {i18n.t(($) => $.notes.assistant.allowWritesAsk, { agent: consent.agent, project: consent.project })}
        </p>
      ),
      actions: [
        { id: "dont-send", label: i18n.t(($) => $.notes.assistant.dontSend), onSelect: consent.decline, variant: "ghost" },
        { id: "send-anyway", label: i18n.t(($) => $.notes.assistant.allowWrites), onSelect: consent.allow, variant: "primary" },
      ],
      testId: "note-agent-consent",
    });
  }
  if (ctx.agentCanEdit) {
    items.push({
      id: "agent-can-edit",
      group: "attention",
      tone: "neutral",
      title: i18n.t(($) => $.notes.assistant.agentCanEdit),
      testId: "note-agent-writes",
    });
  }
  return items;
}

export function acpNotices(ctx: AcpNoticeContext): readonly AttachedNoticeItem[] {
  return [...environmentNotices(ctx), ...attentionNotices(ctx)];
}

export function acpBanners(ctx: AcpBannerContext): readonly NoticeBannerItem[] {
  const items: NoticeBannerItem[] = [];
  const add = (id: string, message: string | null | undefined, onDismiss?: () => void) => {
    if (!message?.trim() || items.some((item) => item.message === message)) return;
    items.push({ id, tone: "error", message, ...(onDismiss ? { onDismiss } : {}), testId: `acp-banner-${id}` });
  };
  add("error", ctx.error, ctx.onDismissError);
  add("session-error", ctx.sessionError, ctx.onDismissSessionError);
  if (ctx.session?.error && ctx.session.status !== "auth_required") add("session", errorText(ctx.session.error));
  return items;
}
