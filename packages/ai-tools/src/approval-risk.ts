export type ToolRisk = "read" | "write" | "shell" | "network";
export type ApprovalMode =
  | "ask-for-approval"
  | "approve-for-me"
  | "full-access"
  | "custom";
export type ApprovalGateDecision = "prompt" | "auto-approve" | "deny-per-rules";
export type ApprovalRuleDecision = "allow" | "deny";

export const DEFAULT_APPROVAL_MODE: ApprovalMode = "approve-for-me";

const READ_TOOLS = new Set([
  "list_research_roots",
  "list_research_root_files",
  "read_research_root_file",
  "read_file",
  "read_skill_file",
  "show_location",
  "list_files",
  "project_map",
  "search_project",
  "project_library_search",
  "get_pdf_text",
  "get_log",
  "get_todos",
  "update_todos",
  "list_notes",
  "remember_note",
  "forget_note",
  "load_image",
  "preview_figure",
  "verify_pdf_pages",
  "toggle_theme",
  "compile",
  "spawn_agent",
  "send_message",
  "followup_task",
  "wait_agent",
  "interrupt_agent",
  "list_agents",
  "close_agent",
  "research_task_status",
  "read_note",
  "propose_note_edits",
  "search_notes",
  "list_knowledge_notes",
  "read_note_by_id",
  "related_project_files",
  "read_related_project_file",
  "search_related_project",
]);

const WRITE_TOOLS = new Set([
  "write_file",
  "replace_in_file",
  "create_file",
  "rename_file",
  "delete_file",
  "set_main_doc",
  "insert_figure",
  "import_overleaf_projects",
  "open_overleaf_live",
  "desktop_apps",
  "research_task_create",
  "create_note",
]);

const NETWORK_TOOLS = new Set([
  "literature_search",
  "verify_citation",
  "list_overleaf_projects",
]);

const READ_ONLY_TOOLS = new Set([
  "list_research_roots",
  "list_research_root_files",
  "read_research_root_file",
  "read_file",
  "list_files",
  "project_map",
  "search_project",
  "project_library_search",
  "get_pdf_text",
  "get_log",
  "get_todos",
  "update_todos",
  "list_notes",
  "load_image",
  "verify_pdf_pages",
  "load_skill",
  "read_skill_file",
  "show_location",
  "list_agents",
  "literature_search",
  "verify_citation",
  "list_overleaf_projects",
  "research_task_status",
  "read_note",
  "search_notes",
  "list_knowledge_notes",
  "read_note_by_id",
  "related_project_files",
  "read_related_project_file",
  "search_related_project",
]);

export const PLAN_MODE_TOOL_ERROR =
  "Plan mode: this tool runs only after the plan is approved. Add the step to the plan with update_todos instead of calling it now.";

export function isReadOnlyTool(tool: string): boolean {
  return READ_ONLY_TOOLS.has(tool);
}

export function planModeTools<T>(tools: Readonly<Record<string, T>>): Record<string, T> {
  return Object.fromEntries(
    Object.entries(tools).filter(([name]) => isReadOnlyTool(name)),
  );
}

export function toolRisk(tool: string): ToolRisk {
  if (tool === "run_command") return "shell";
  if (READ_TOOLS.has(tool)) return "read";
  if (NETWORK_TOOLS.has(tool)) return "network";
  if (WRITE_TOOLS.has(tool)) return "write";
  return "write";
}

export function riskRequiresConfirm(risk: ToolRisk): boolean {
  return risk === "write" || risk === "shell";
}

const NEVER_FOR_SESSION = new Set(["delete_file", "research_task_create", "create_note"]);

export function allowsSessionApproval(tool: string): boolean {
  return !NEVER_FOR_SESSION.has(tool);
}

export function decideToolApproval(input: {
  mode: ApprovalMode;
  toolCall: { name: string };
  risk: ToolRisk;
  projectRules?: Readonly<Record<string, ApprovalRuleDecision>>;
  sessionAllowed?: boolean;
}): ApprovalGateDecision {
  const rule = input.projectRules?.[input.toolCall.name];
  if (rule === "deny") return "deny-per-rules";
  if (input.sessionAllowed && allowsSessionApproval(input.toolCall.name)) return "auto-approve";
  if (input.mode === "custom" && rule === "allow") return "auto-approve";
  if (input.mode === "full-access") return "auto-approve";
  if (input.mode === "ask-for-approval") {
    return input.risk === "read" ? "auto-approve" : "prompt";
  }
  return riskRequiresConfirm(input.risk) ? "prompt" : "auto-approve";
}
