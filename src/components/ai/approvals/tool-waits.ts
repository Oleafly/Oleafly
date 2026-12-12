import type { AgentToolCallContext } from "@/lib/agent-backend";
import type { ToolApprovalRequest } from "@/lib/ai-tools";

interface ToolWaitCall {
  readonly id: string;
  readonly name: string;
  readonly args?: unknown;
}

interface ToolWait {
  readonly callId: string;
  readonly context: AgentToolCallContext | undefined;
}

interface Entry extends ToolWait {
  readonly name: string;
  readonly args: unknown;
  claimed: boolean;
}

interface ToolWaits {
  add(call: ToolWaitCall, context: AgentToolCallContext | undefined): void;
  drop(callId: string): void;
  claim(req: ToolApprovalRequest): ToolWait | undefined;
}

function argumentsMatch(args: unknown, req: ToolApprovalRequest): boolean {
  if (!args || typeof args !== "object") return false;
  const record = args as Record<string, unknown>;
  if (req.command !== undefined) return record.command === req.command;
  return req.path !== undefined && (record.path === req.path || record.from === req.path);
}

export function createToolWaits(): ToolWaits {
  const entries = new Map<string, Entry>();
  return {
    add(call, context) {
      entries.set(call.id, { callId: call.id, name: call.name, args: call.args, context, claimed: false });
    },
    drop(callId) {
      entries.delete(callId);
    },
    claim(req) {
      const open = [...entries.values()].filter((entry) => entry.name === req.tool && !entry.claimed);
      const entry = open.find((candidate) => argumentsMatch(candidate.args, req)) ?? open[0];
      if (!entry) return undefined;
      entry.claimed = true;
      return { callId: entry.callId, context: entry.context };
    },
  };
}
