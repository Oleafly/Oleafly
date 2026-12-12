import { useEffect, useMemo, useState } from "react";
import type { ApprovalRequestView } from "@/components/ai/assistant-contracts";
import { acpApprovalView } from "@/components/ai/acp/acp-approval";
import { useAcpCatalog } from "@/components/ai/use-agent-targets";
import { acpDelegatedPermission, acpError, type AcpPermission } from "@/lib/acp";
import { attachAcpListeners, useAcpSessionsStore } from "@/store/acp-sessions";
import type { SubagentEntry } from "@/store/chats";

const EMPTY_PERMISSIONS: Record<string, AcpPermission[]> = {};
const NO_APPROVALS: readonly ApprovalRequestView[] = [];

export function delegatedAcpSessions(
  subagents: readonly SubagentEntry[] | undefined,
): { sessionId: string; agentId?: string }[] {
  const bySession = new Map<string, { sessionId: string; agentId?: string }>();
  for (const entry of subagents ?? []) {
    if (entry.runtime !== "acp" || !entry.sessionId) continue;
    bySession.set(entry.sessionId, { sessionId: entry.sessionId, agentId: entry.agentId });
  }
  return [...bySession.values()];
}

export function useAcpListeners(listening: boolean): void {
  useEffect(() => {
    if (!listening) return;
    let disposed = false;
    let detach: (() => void) | undefined;
    void attachAcpListeners()
      .then((stop) => {
        if (disposed) stop();
        else detach = stop;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      detach?.();
    };
  }, [listening]);
}

function useDelegatedRequests(subagents: readonly SubagentEntry[] | undefined) {
  const children = useMemo(() => delegatedAcpSessions(subagents), [subagents]);
  const listening = children.length > 0;
  const permissionsBySession = useAcpSessionsStore((state) => (listening ? state.permissions : EMPTY_PERMISSIONS));
  useAcpListeners(listening);

  return useMemo(
    () =>
      children.flatMap((child) =>
        (permissionsBySession[child.sessionId] ?? []).map((request) => ({ child, request })),
      ),
    [children, permissionsBySession],
  );
}

interface DelegatedApprovalsInput {
  readonly projectId: string | null;
  readonly parentSessionId: string | null | undefined;
  readonly subagents: readonly SubagentEntry[] | undefined;
}

export function useDelegatedApprovals({
  projectId,
  parentSessionId,
  subagents,
}: DelegatedApprovalsInput): readonly ApprovalRequestView[] {
  const pending = useDelegatedRequests(subagents);
  const { data: catalog } = useAcpCatalog(pending.length > 0);
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  return useMemo(() => {
    if (!projectId || !parentSessionId || pending.length === 0) return NO_APPROVALS;
    const agentName = (agentId: string | undefined) =>
      catalog?.find((agent) => agent.definition.id === agentId)?.definition.name ?? agentId;
    return pending.map(({ child, request }) => {
      const key = `${child.sessionId}:${request.id}`;
      return acpApprovalView(request, {
        delegatedBy: agentName(child.agentId),
        error: errors[key] ?? null,
        onChoose: async (permissionId, optionId) => {
          setErrors((current) => {
            if (!(key in current)) return current;
            const { [key]: _cleared, ...rest } = current;
            return rest;
          });
          try {
            await acpDelegatedPermission(projectId, child.sessionId, parentSessionId, permissionId, optionId);
          } catch (error) {
            setErrors((current) => ({ ...current, [key]: acpError(error) }));
          }
        },
      });
    });
  }, [catalog, errors, parentSessionId, pending, projectId]);
}
