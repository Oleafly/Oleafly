import type { ApprovalMode } from "@oleafly/ai-tools/approval-risk";
import type { ToolApprovalRequest } from "@/lib/ai-tools";
import type { McpApprovalDetails } from "@/lib/mcp-agent-tools";

interface Allowance {
  readonly projectId: string | null;
  readonly mode: ApprovalMode;
  readonly keys: Set<string>;
}

const allowances = new Map<string, Allowance>();

export const FILE_CHANGE_TOOLS: ReadonlySet<string> = new Set([
  "write_file",
  "replace_in_file",
  "create_file",
  "rename_file",
  "delete_file",
  "set_main_doc",
  "insert_figure",
]);

export function approvalSessionKey(req: ToolApprovalRequest): string {
  const { mcp } = req as ToolApprovalRequest & { mcp?: Partial<McpApprovalDetails> };
  if (mcp && typeof mcp.server === "string" && typeof mcp.tool === "string") {
    return JSON.stringify(["mcp", mcp.server, mcp.tool, mcp.argumentsKey ?? mcp.argumentsPreview]);
  }
  if (req.tool === "run_command") return JSON.stringify([req.tool, req.command ?? req.summary, req.cwd ?? req.projectId]);
  return FILE_CHANGE_TOOLS.has(req.tool) ? "file-change" : req.tool;
}

function matches(allowance: Allowance | undefined, projectId: string | null, mode: ApprovalMode): allowance is Allowance {
  return allowance?.projectId === projectId && allowance.mode === mode;
}

export function allowForSession(chat: string, projectId: string | null, mode: ApprovalMode, key: string): void {
  const current = allowances.get(chat);
  if (matches(current, projectId, mode)) {
    current.keys.add(key);
    return;
  }
  allowances.set(chat, { projectId, mode, keys: new Set([key]) });
}

export function allowedForSession(chat: string, projectId: string | null, mode: ApprovalMode, key: string): boolean {
  const current = allowances.get(chat);
  if (!current) return false;
  if (matches(current, projectId, mode)) return current.keys.has(key);
  allowances.delete(chat);
  return false;
}

export function clearSessionAllowances(projectId: string | null, keep: ReadonlySet<string> = new Set()): void {
  for (const [chat, allowance] of allowances) {
    if (allowance.projectId === projectId && !keep.has(chat)) allowances.delete(chat);
  }
}
