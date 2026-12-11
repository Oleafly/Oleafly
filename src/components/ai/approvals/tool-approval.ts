import { useEffect } from "react";
import type { ResearchTaskApprovalDetails } from "@oleafly/ai-tools";
import { toolRisk } from "@oleafly/ai-tools/approval-risk";
import type {
  ApprovalField,
  ApprovalKind,
  ApprovalOptionView,
  ApprovalRequestView,
} from "@/components/ai/assistant-contracts";
import { firstChangedLine } from "@/components/ai/AssistantOutputsBridge";
import { i18n } from "@/i18n";
import type { ToolApprovalRequest } from "@/lib/ai-tools";
import { displayPath, displayText } from "@/lib/display-path";
import type { McpApprovalDetails } from "@/lib/mcp-agent-tools";
import { openProjectLocation } from "@/lib/open-location";
import { objectKey } from "@/lib/react-key";
import { diffLineCounts } from "@/store/agent-file-changes";
import { useFilesStore } from "@/store/files";
import { isAutoApprovable } from "@/store/mcp-approvals";
import { approvalTitle, oneLine } from "./approval-title";

type ApprovalAnswer = () => void | Promise<void>;

export interface BuiltInApprovalHandlers {
  readonly onApprove: ApprovalAnswer;
  readonly onDecline: ApprovalAnswer;
  readonly onCancel?: ApprovalAnswer;
  readonly onApproveSession?: ApprovalAnswer;
  readonly onApproveProject?: ApprovalAnswer;
}

interface ToolApprovalExtras {
  readonly id?: string;
  readonly agentName?: string;
  readonly note?: string;
  readonly ownTree?: boolean;
}

interface NoteDraftDetails {
  readonly title: string;
  readonly tags: readonly string[];
  readonly project: string | null;
  readonly excerpt: string;
  readonly truncated: boolean;
}

interface ParsedRequest {
  readonly mcp: McpApprovalDetails | null;
  readonly researchTask: ResearchTaskApprovalDetails | null;
  readonly noteDraft: NoteDraftDetails | null;
}

interface ChangedFile {
  readonly path: string;
  readonly line: number;
}

const FILE_TOOLS = new Set([
  "write_file",
  "replace_in_file",
  "create_file",
  "rename_file",
  "delete_file",
  "set_main_doc",
  "insert_figure",
]);
const DIFF_TOOLS = new Set(["write_file", "replace_in_file"]);
const EDITABLE = "[contenteditable]:not([contenteditable='false'])";

function mcpDetails(req: ToolApprovalRequest): McpApprovalDetails | null {
  const mcp = (req as ToolApprovalRequest & { mcp?: unknown }).mcp;
  if (!mcp || typeof mcp !== "object") return null;
  const details = mcp as Partial<McpApprovalDetails>;
  if (
    typeof details.server !== "string" ||
    typeof details.tool !== "string" ||
    typeof details.argumentsPreview !== "string"
  ) {
    return null;
  }
  return details as McpApprovalDetails;
}

function researchTaskDetails(req: ToolApprovalRequest): ResearchTaskApprovalDetails | null {
  const task = (req as ToolApprovalRequest & { researchTask?: unknown }).researchTask;
  if (!task || typeof task !== "object") return null;
  const details = task as Partial<ResearchTaskApprovalDetails>;
  if (typeof details.title !== "string" || typeof details.prompt !== "string") return null;
  return details as ResearchTaskApprovalDetails;
}

function noteDraftDetails(req: ToolApprovalRequest): NoteDraftDetails | null {
  const draft = (req as ToolApprovalRequest & { noteDraft?: unknown }).noteDraft;
  if (!draft || typeof draft !== "object") return null;
  const details = draft as Partial<Record<keyof NoteDraftDetails, unknown>>;
  if (typeof details.title !== "string" || typeof details.excerpt !== "string") return null;
  return {
    title: details.title,
    tags: Array.isArray(details.tags) ? details.tags.filter((tag): tag is string => typeof tag === "string") : [],
    project: typeof details.project === "string" ? details.project : null,
    excerpt: details.excerpt,
    truncated: details.truncated === true,
  };
}

function parse(req: ToolApprovalRequest): ParsedRequest {
  return { mcp: mcpDetails(req), researchTask: researchTaskDetails(req), noteDraft: noteDraftDetails(req) };
}

function kindOf(req: ToolApprovalRequest, parsed: ParsedRequest): ApprovalKind {
  if (req.tool === "run_command") return "command";
  if (parsed.mcp) return "tool";
  if (parsed.researchTask) return "task";
  if (parsed.noteDraft || req.tool === "create_note") return "note";
  if (toolRisk(req.tool) === "network") return "internet";
  return FILE_TOOLS.has(req.tool) ? "edit" : "permission";
}

function changedFile(req: ToolApprovalRequest): ChangedFile | null {
  if (!DIFF_TOOLS.has(req.tool) && !(req.tool === "create_file" && req.diff)) return null;
  const path = req.diff?.path ?? req.path;
  if (!path) return null;
  return { path, line: req.diff ? firstChangedLine(req.diff.oldText, req.diff.newText) : 1 };
}

function openableFile(req: ToolApprovalRequest): ChangedFile | null {
  const file = changedFile(req);
  if (!file) return null;
  return useFilesStore.getState().tree.some((entry) => entry.path === file.path && !entry.is_dir) ? file : null;
}

function typingInDocument(): boolean {
  return document.activeElement?.closest(EDITABLE) != null;
}

function reviewChangedFile(file: ChangedFile): void {
  void openProjectLocation(file, { opener: "assistant" }).catch(() => undefined);
}

export function useOpenChangedFile(req: ToolApprovalRequest | null | undefined): void {
  const file = req ? openableFile(req) : null;
  const path = file?.path;
  const line = file?.line;
  useEffect(() => {
    if (path === undefined || line === undefined || typingInDocument()) return;
    void openProjectLocation({ path, line }, { opener: "assistant", showEditor: false, keepFocus: true }).catch(
      () => undefined,
    );
  }, [path, line]);
}

export function allowsProjectRule(tool: string): boolean {
  return tool === "run_command" || isAutoApprovable(tool);
}

function yesNo(value: boolean): string {
  return value ? i18n.t(($) => $.common.actions.yes) : i18n.t(($) => $.common.actions.no);
}

function researchTaskView(task: ResearchTaskApprovalDetails): Partial<ApprovalRequestView> {
  const fields: ApprovalField[] = [{ label: i18n.t(($) => $.ai.approval.researchTask.title), value: task.title }];
  if (task.goal) fields.push({ label: i18n.t(($) => $.ai.approval.researchTask.goal), value: task.goal });
  if (task.skills.length > 0) {
    fields.push({ label: i18n.t(($) => $.ai.approval.researchTask.skills), value: task.skills.join(", ") });
  }
  fields.push(
    {
      label: i18n.t(($) => $.ai.approval.researchTask.commands),
      value: i18n.t(($) => $.ai.approval.researchTask.commandsAsk),
    },
    {
      label: i18n.t(($) => $.ai.approval.researchTask.network),
      value: task.network ? i18n.t(($) => $.common.state.on) : i18n.t(($) => $.common.state.off),
    },
    {
      label: i18n.t(($) => $.ai.approval.researchTask.timeBudget),
      value:
        task.timeBudgetMinutes == null
          ? i18n.t(($) => $.ai.approval.researchTask.timeBudgetDefault)
          : i18n.t(($) => $.ai.approval.researchTask.minutes, { count: task.timeBudgetMinutes }),
    },
    { label: i18n.t(($) => $.ai.approval.researchTask.planFirst), value: yesNo(task.reviewPlanFirst) },
    { label: i18n.t(($) => $.ai.approval.researchTask.startNow), value: yesNo(task.start) },
  );
  return {
    note: i18n.t(($) => $.ai.approval.researchTask.note),
    fields,
    text: { label: i18n.t(($) => $.ai.approval.researchTask.prompt), value: task.prompt },
  };
}

function noteDraftView(draft: NoteDraftDetails): Partial<ApprovalRequestView> {
  const fields: ApprovalField[] = [
    { label: i18n.t(($) => $.ai.approval.noteDraft.title), value: draft.title },
    {
      label: i18n.t(($) => $.ai.approval.noteDraft.project),
      value: draft.project ?? i18n.t(($) => $.common.state.none),
    },
  ];
  if (draft.tags.length > 0) {
    fields.push({ label: i18n.t(($) => $.ai.approval.noteDraft.tags), value: draft.tags.join(", ") });
  }
  return {
    fields,
    text: {
      label: i18n.t(($) => $.ai.approval.noteDraft.text),
      value: draft.excerpt || i18n.t(($) => $.ai.approval.noteDraft.empty),
      ...(draft.truncated ? { more: i18n.t(($) => $.ai.approval.noteDraft.more) } : {}),
    },
  };
}

function commandView(req: ToolApprovalRequest): Partial<ApprovalRequestView> {
  const cwd = req.projectId === useFilesStore.getState().projectId ? undefined : req.cwd;
  return {
    code: req.command ?? req.summary,
    ...(cwd ? { fields: [{ label: i18n.t(($) => $.ai.approval.workingDirectory), value: cwd, mono: true }] } : {}),
  };
}

function mcpView(mcp: McpApprovalDetails): Partial<ApprovalRequestView> {
  return {
    code: mcp.argumentsPreview,
    note: i18n.t(($) => $.ai.approval.mcpNote),
    fields: [
      { label: i18n.t(($) => $.ai.approval.mcpServer), value: mcp.server, mono: true },
      { label: i18n.t(($) => $.ai.approval.toolLabel), value: mcp.tool, mono: true },
    ],
  };
}

function summaryOf(req: ToolApprovalRequest, parsed: ParsedRequest, kind: ApprovalKind): string {
  if (kind === "command") return req.command ?? req.summary.replace(/^\$\s*/u, "");
  if (parsed.mcp) return `${parsed.mcp.tool} ${parsed.mcp.argumentsPreview}`;
  if (parsed.researchTask) return parsed.researchTask.title;
  if (parsed.noteDraft) return parsed.noteDraft.title;
  const file = changedFile(req);
  return file ? displayPath(file.path) : req.summary;
}

function detailsOf(
  req: ToolApprovalRequest,
  parsed: ParsedRequest,
  kind: ApprovalKind,
  ownTree: boolean,
): Partial<ApprovalRequestView> {
  if (parsed.mcp) return mcpView(parsed.mcp);
  if (parsed.researchTask) return researchTaskView(parsed.researchTask);
  if (parsed.noteDraft) return noteDraftView(parsed.noteDraft);
  if (kind === "command") return commandView(req);
  const file = changedFile(req);
  if (file && req.diff) {
    const counts = diffLineCounts(req.diff.oldText, req.diff.newText);
    return {
      changes: [{ path: file.path, oldText: req.diff.oldText, newText: req.diff.newText }],
      stat: { added: counts.additions, removed: counts.deletions },
    };
  }
  if (file) {
    const openable = ownTree ? null : openableFile(req);
    return {
      paths: [file.path],
      ...(openable ? { review: () => reviewChangedFile(openable) } : {}),
    };
  }
  return {
    code: req.summary,
    ...(req.image ? { image: { src: req.image, alt: i18n.t(($) => $.ai.approval.figureAlt) } } : {}),
  };
}

function builtInOptions(handlers: BuiltInApprovalHandlers): ApprovalOptionView[] {
  const options: ApprovalOptionView[] = [
    { id: "decline", label: i18n.t(($) => $.ai.approvalRow.decline), decision: "decline", testId: "approval-decline" },
    { id: "approve", label: i18n.t(($) => $.ai.approvalRow.approve), decision: "accept", testId: "approval-approve" },
  ];
  if (handlers.onCancel) {
    options.push({ id: "cancel", label: i18n.t(($) => $.common.actions.cancel), decision: "cancel", testId: "approval-cancel" });
  }
  if (handlers.onApproveSession) {
    options.push({
      id: "session",
      label: i18n.t(($) => $.ai.approvalRow.session),
      decision: "acceptForSession",
      testId: "approval-session",
    });
  }
  if (handlers.onApproveProject) {
    options.push({
      id: "project",
      label: i18n.t(($) => $.ai.approvalRow.project),
      decision: "acceptAlways",
      warning: i18n.t(($) => $.ai.approvalRow.projectWarning),
      testId: "approval-project",
    });
  }
  return options;
}

function answer(handlers: BuiltInApprovalHandlers, optionId: string): void | Promise<void> {
  switch (optionId) {
    case "approve":
      return handlers.onApprove();
    case "session":
      return handlers.onApproveSession?.();
    case "project":
      return handlers.onApproveProject?.();
    case "cancel":
      return handlers.onCancel?.();
    default:
      return handlers.onDecline();
  }
}

export function toolApprovalView(
  req: ToolApprovalRequest,
  handlers: BuiltInApprovalHandlers,
  extras: ToolApprovalExtras = {},
): ApprovalRequestView {
  const parsed = parse(req);
  const kind = kindOf(req, parsed);
  const details = detailsOf(req, parsed, kind, extras.ownTree === true);
  return {
    ...details,
    id: extras.id ?? objectKey(req, "tool"),
    kind,
    title: approvalTitle(kind, extras.agentName),
    summary: oneLine(displayText(summaryOf(req, parsed, kind))),
    ...(extras.agentName ? { agentName: extras.agentName } : {}),
    ...(extras.note ? { note: details.note ? `${details.note} ${extras.note}` : extras.note } : {}),
    options: builtInOptions(handlers),
    onChoose: (optionId) => answer(handlers, optionId),
  };
}
