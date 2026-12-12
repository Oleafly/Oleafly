import type {
  ApprovalKind,
  ApprovalOptionView,
  ApprovalRequestView,
} from "@/components/ai/assistant-contracts";
import { approvalTitle, oneLine } from "@/components/ai/approvals/approval-title";
import { i18n } from "@/i18n";
import type { AcpPermission } from "@/lib/acp";
import { displayText } from "@/lib/display-path";

interface AcpApprovalContext {
  readonly delegatedBy?: string;
  readonly error?: string | null;
  readonly onChoose: (permissionId: string, optionId: string | null) => Promise<void> | void;
}

const CANCEL = "cancel";
const OPTION = "option:";

const KINDS: Readonly<Record<string, ApprovalKind>> = {
  edit: "edit",
  delete: "edit",
  move: "edit",
  read: "read",
  search: "read",
  execute: "command",
  fetch: "internet",
};

const KEEPS_RULE = new Set(["allow_always", "reject_always"]);

function optionViews(permission: AcpPermission): ApprovalOptionView[] {
  const allow = permission.options.find((option) => option.kind === "allow_once");
  const reject = permission.options.find((option) => option.kind === "reject_once");
  const inline: ApprovalOptionView[] = [];
  if (reject) {
    inline.push({
      id: `${OPTION}${reject.optionId}`,
      label: i18n.t(($) => $.ai.approvalRow.decline),
      decision: "decline",
      testId: "approval-decline",
    });
  }
  if (allow) {
    inline.push({
      id: `${OPTION}${allow.optionId}`,
      label: i18n.t(($) => $.ai.approvalRow.approve),
      decision: "accept",
      testId: "approval-approve",
    });
  }
  const rest = permission.options
    .filter((option) => option !== allow && option !== reject)
    .map(
      (option): ApprovalOptionView => ({
        id: `${OPTION}${option.optionId}`,
        label: option.name,
        ...(option.kind === "allow_always" ? { decision: "acceptAlways" as const } : {}),
        ...(KEEPS_RULE.has(option.kind) ? { warning: i18n.t(($) => $.ai.approvalRow.agentRule) } : {}),
        testId: `approval-option-${option.optionId}`,
      }),
    );
  const cancel: ApprovalOptionView = {
    id: CANCEL,
    label: i18n.t(($) => $.common.actions.cancel),
    decision: "cancel",
    testId: "approval-cancel",
  };
  return [...inline, cancel, ...rest];
}

function optionOf(id: string): string | null {
  return id.startsWith(OPTION) ? id.slice(OPTION.length) : null;
}

function grantNote(grant: NonNullable<AcpPermission["grant"]>): string {
  const folder = displayText(grant.folder);
  return grant.write
    ? i18n.t(($) => $.ai.acp.permission.grantWrite, { folder })
    : i18n.t(($) => $.ai.acp.permission.grantRead, { folder });
}

export function acpApprovalView(permission: AcpPermission, ctx: AcpApprovalContext): ApprovalRequestView {
  const kind = KINDS[permission.kind ?? ""] ?? "permission";
  const agent = ctx.delegatedBy;
  const changes = permission.diffs ?? [];
  const summary = oneLine(displayText(permission.title));
  const shownByDiff = kind === "edit" && changes.some((change) => !change.truncated) && oneLine(permission.title) === permission.title;
  const paths = permission.locations ?? [];
  return {
    id: `${permission.sessionId}:${permission.id}`,
    kind,
    title: approvalTitle(kind, agent),
    summary,
    ...(shownByDiff ? {} : { code: permission.title }),
    ...(permission.grant ? { note: grantNote(permission.grant) } : {}),
    ...(agent ? { agentName: agent } : {}),
    ...(changes.length > 0 ? { changes } : {}),
    ...(paths.length > 0 ? { paths } : {}),
    options: optionViews(permission),
    expiry: { at: permission.expiresAt, text: i18n.t(($) => $.ai.acp.permission.expired) },
    ...(ctx.error ? { error: ctx.error } : {}),
    onChoose: (optionId) => ctx.onChoose(permission.id, optionOf(optionId)),
  };
}
