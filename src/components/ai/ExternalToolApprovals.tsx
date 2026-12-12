import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { toolApprovalView, useOpenChangedFile } from "@/components/ai/approvals/tool-approval";
import { ApprovalDock, useApprovalStrip } from "@/components/ai/approvals/use-approval-strip";
import { isAutoApprovable, useMcpApprovalStore } from "@/store/mcp-approvals";

export function ExternalToolApprovals() {
  const { t } = useTranslation(["common", "ai"]);
  const queue = useMcpApprovalStore((s) => s.queue);
  const sessionAutoApprove = useMcpApprovalStore((s) => s.sessionAutoApprove);
  const decide = useMcpApprovalStore((s) => s.decide);
  const approveSession = useMcpApprovalStore((s) => s.approveSession);
  const views = useMemo(
    () =>
      queue.map((entry) =>
        toolApprovalView(
          entry.req,
          {
            onApprove: () => decide(entry.id, true),
            onDecline: () => decide(entry.id, false),
            ...(isAutoApprovable(entry.req.tool) ? { onApproveSession: () => approveSession(entry.id) } : {}),
          },
          {
            id: `mcp:${entry.id}`,
            agentName: t(($) => $.ai.approvalRow.mcpClient),
            ...(sessionAutoApprove ? { note: t(($) => $.ai.approval.sessionAutoApprove) } : {}),
          },
        ),
      ),
    [approveSession, decide, queue, sessionAutoApprove, t],
  );
  const notice = useApprovalStrip(views);
  useOpenChangedFile(queue[0]?.req);
  if (!notice) return null;
  return (
    <div data-testid="mcp-approval-panel" className="w-[26.25rem] max-w-full rounded-2xl shadow-lg">
      <ApprovalDock notice={notice} placement="separate" />
    </div>
  );
}
