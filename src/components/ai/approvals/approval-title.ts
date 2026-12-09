import type { ApprovalKind } from "@/components/ai/assistant-contracts";
import { i18n } from "@/i18n";

function kindTitle(kind: ApprovalKind): string {
  switch (kind) {
    case "command":
      return i18n.t(($) => $.ai.approvalRow.kind.command);
    case "edit":
      return i18n.t(($) => $.ai.approvalRow.kind.edit);
    case "read":
      return i18n.t(($) => $.ai.approvalRow.kind.read);
    case "internet":
      return i18n.t(($) => $.ai.approvalRow.kind.internet);
    case "tool":
      return i18n.t(($) => $.ai.approvalRow.kind.tool);
    case "task":
      return i18n.t(($) => $.ai.approvalRow.kind.task);
    case "note":
      return i18n.t(($) => $.ai.approvalRow.kind.note);
    default:
      return i18n.t(($) => $.ai.approvalRow.kind.permission);
  }
}

export function approvalTitle(kind: ApprovalKind, agent?: string): string {
  const title = kindTitle(kind);
  return agent ? i18n.t(($) => $.ai.approvalRow.withAgent, { title, agent }) : title;
}

export function oneLine(text: string): string {
  return text.replaceAll(/\s+/gu, (run) => (/[\r\n\u2028\u2029]/u.test(run) ? " " : run)).trim();
}
