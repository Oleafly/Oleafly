import { useTranslation } from "react-i18next";
import type { ToolRisk } from "@oleafly/ai-tools/approval-risk";
import type { BadgeVariant } from "@/components/ui/badge";
import { i18n } from "@/i18n";
import { cn } from "@/lib/utils";

export type AiToolGroup =
  | "Files"
  | "Build and PDF"
  | "Research"
  | "Figures"
  | "Plan and memory"
  | "Skills"
  | "Agents"
  | "System";

export interface AiToolInfo {
  name: string;
  desc: () => string;
  group: AiToolGroup;
  note?: () => string;
}

export const AI_TOOL_GROUPS: AiToolGroup[] = [
  "Files",
  "Build and PDF",
  "Research",
  "Figures",
  "Plan and memory",
  "Skills",
  "Agents",
  "System",
];

export function aiToolGroupLabel(group: AiToolGroup): string {
  switch (group) {
    case "Files":
      return i18n.t(($) => $.ai.tools.groups.files);
    case "Build and PDF":
      return i18n.t(($) => $.ai.tools.groups.buildAndPdf);
    case "Research":
      return i18n.t(($) => $.ai.tools.groups.research);
    case "Figures":
      return i18n.t(($) => $.ai.tools.groups.figures);
    case "Plan and memory":
      return i18n.t(($) => $.ai.tools.groups.planAndMemory);
    case "Skills":
      return i18n.t(($) => $.ai.tools.groups.skills);
    case "Agents":
      return i18n.t(($) => $.ai.tools.groups.agents);
    default:
      return i18n.t(($) => $.ai.tools.groups.system);
  }
}

const latexOnly = () => i18n.t(($) => $.ai.tools.notes.latexOnly);
const latexAndTypstOnly = () => i18n.t(($) => $.ai.tools.notes.latexAndTypstOnly);
const noteOnly = () => i18n.t(($) => $.ai.noteScope.notesOnly);
const overleafLiveOnly = () => i18n.t(($) => $.ai.tools.notes.overleafLiveSetting);

export const AI_TOOLS: AiToolInfo[] = [
  { name: "read_file", group: "Files", desc: () => i18n.t(($) => $.ai.tools.catalog.readFile) },
  { name: "write_file", group: "Files", desc: () => i18n.t(($) => $.ai.tools.catalog.writeFile) },
  { name: "replace_in_file", group: "Files", desc: () => i18n.t(($) => $.ai.tools.catalog.replaceInFile) },
  { name: "create_file", group: "Files", desc: () => i18n.t(($) => $.ai.tools.catalog.createFile) },
  { name: "rename_file", group: "Files", desc: () => i18n.t(($) => $.ai.tools.catalog.renameFile) },
  { name: "delete_file", group: "Files", desc: () => i18n.t(($) => $.ai.tools.catalog.deleteFile) },
  { name: "list_files", group: "Files", desc: () => i18n.t(($) => $.ai.tools.catalog.listFiles) },
  { name: "search_project", group: "Files", desc: () => i18n.t(($) => $.ai.tools.catalog.searchProject) },
  {
    name: "project_map",
    group: "Files",
    desc: () => i18n.t(($) => $.ai.tools.catalog.projectMap),
    note: latexOnly,
  },
  { name: "show_location", group: "Files", desc: () => i18n.t(($) => $.ai.tools.catalog.showLocation) },
  { name: "compile", group: "Build and PDF", desc: () => i18n.t(($) => $.ai.tools.catalog.compile) },
  { name: "get_log", group: "Build and PDF", desc: () => i18n.t(($) => $.ai.tools.catalog.getLog) },
  { name: "get_pdf_text", group: "Build and PDF", desc: () => i18n.t(($) => $.ai.tools.catalog.getPdfText) },
  {
    name: "verify_pdf_pages",
    group: "Build and PDF",
    desc: () => i18n.t(($) => $.ai.tools.catalog.verifyPdfPages),
    note: () => i18n.t(($) => $.ai.tools.notes.pdfCaptureSetting),
  },
  { name: "set_main_doc", group: "Build and PDF", desc: () => i18n.t(($) => $.ai.tools.catalog.setMainDoc) },
  { name: "literature_search", group: "Research", desc: () => i18n.t(($) => $.ai.tools.catalog.literatureSearch) },
  { name: "verify_citation", group: "Research", desc: () => i18n.t(($) => $.ai.tools.catalog.verifyCitation) },
  { name: "list_overleaf_projects", group: "System", desc: () => i18n.t(($) => $.ai.tools.catalog.listOverleafProjects) },
  { name: "import_overleaf_projects", group: "System", desc: () => i18n.t(($) => $.ai.tools.catalog.importOverleafProjects) },
  {
    name: "open_overleaf_live",
    group: "System",
    desc: () => i18n.t(($) => $.ai.tools.catalog.openOverleafLive),
    note: overleafLiveOnly,
  },
  {
    name: "project_library_search",
    group: "Research",
    desc: () => i18n.t(($) => $.ai.tools.catalog.projectLibrarySearch),
  },
  { name: "list_research_roots", group: "Research", desc: () => i18n.t(($) => $.ai.tools.catalog.listResearchRoots) },
  {
    name: "list_research_root_files",
    group: "Research",
    desc: () => i18n.t(($) => $.ai.tools.catalog.listResearchRootFiles),
  },
  {
    name: "read_research_root_file",
    group: "Research",
    desc: () => i18n.t(($) => $.ai.tools.catalog.readResearchRootFile),
  },
  { name: "read_note", group: "Research", desc: () => i18n.t(($) => $.ai.noteScope.tools.readNote), note: noteOnly },
  {
    name: "propose_note_edits",
    group: "Research",
    desc: () => i18n.t(($) => $.ai.noteScope.tools.proposeNoteEdits),
    note: noteOnly,
  },
  { name: "search_notes", group: "Research", desc: () => i18n.t(($) => $.ai.noteScope.tools.searchNotes), note: noteOnly },
  {
    name: "list_knowledge_notes",
    group: "Research",
    desc: () => i18n.t(($) => $.ai.noteScope.tools.listKnowledgeNotes),
    note: noteOnly,
  },
  { name: "read_note_by_id", group: "Research", desc: () => i18n.t(($) => $.ai.noteScope.tools.readNoteById), note: noteOnly },
  { name: "create_note", group: "Research", desc: () => i18n.t(($) => $.ai.noteScope.tools.createNote), note: noteOnly },
  {
    name: "related_project_files",
    group: "Research",
    desc: () => i18n.t(($) => $.ai.noteScope.tools.relatedProjectFiles),
    note: noteOnly,
  },
  {
    name: "read_related_project_file",
    group: "Research",
    desc: () => i18n.t(($) => $.ai.noteScope.tools.readRelatedProjectFile),
    note: noteOnly,
  },
  {
    name: "search_related_project",
    group: "Research",
    desc: () => i18n.t(($) => $.ai.noteScope.tools.searchRelatedProject),
    note: noteOnly,
  },
  {
    name: "preview_figure",
    group: "Figures",
    desc: () => i18n.t(($) => $.ai.tools.catalog.previewFigure),
    note: latexAndTypstOnly,
  },
  {
    name: "insert_figure",
    group: "Figures",
    desc: () => i18n.t(($) => $.ai.tools.catalog.insertFigure),
    note: latexAndTypstOnly,
  },
  { name: "load_image", group: "Figures", desc: () => i18n.t(($) => $.ai.tools.catalog.loadImage) },
  { name: "update_todos", group: "Plan and memory", desc: () => i18n.t(($) => $.ai.tools.catalog.updateTodos) },
  { name: "get_todos", group: "Plan and memory", desc: () => i18n.t(($) => $.ai.tools.catalog.getTodos) },
  { name: "remember_note", group: "Plan and memory", desc: () => i18n.t(($) => $.ai.tools.catalog.rememberNote) },
  { name: "forget_note", group: "Plan and memory", desc: () => i18n.t(($) => $.ai.tools.catalog.forgetNote) },
  { name: "list_notes", group: "Plan and memory", desc: () => i18n.t(($) => $.ai.tools.catalog.listNotes) },
  { name: "load_skill", group: "Skills", desc: () => i18n.t(($) => $.ai.tools.catalog.loadSkill) },
  { name: "read_skill_file", group: "Skills", desc: () => i18n.t(($) => $.ai.tools.catalog.readSkillFile) },
  { name: "spawn_agent", group: "Agents", desc: () => i18n.t(($) => $.ai.tools.catalog.spawnAgent) },
  { name: "send_message", group: "Agents", desc: () => i18n.t(($) => $.ai.tools.catalog.sendMessage) },
  { name: "followup_task", group: "Agents", desc: () => i18n.t(($) => $.ai.tools.catalog.followupTask) },
  { name: "wait_agent", group: "Agents", desc: () => i18n.t(($) => $.ai.tools.catalog.waitAgent) },
  { name: "interrupt_agent", group: "Agents", desc: () => i18n.t(($) => $.ai.tools.catalog.interruptAgent) },
  { name: "list_agents", group: "Agents", desc: () => i18n.t(($) => $.ai.tools.catalog.listAgents) },
  { name: "close_agent", group: "Agents", desc: () => i18n.t(($) => $.ai.tools.catalog.closeAgent) },
  {
    name: "run_command",
    group: "System",
    desc: () => i18n.t(($) => $.ai.tools.catalog.runCommand),
    note: () => i18n.t(($) => $.ai.tools.notes.chatApproval),
  },
  {
    name: "desktop_apps",
    group: "System",
    desc: () => i18n.t(($) => $.settings.integrations.desktopApps.tool.description),
    note: () => i18n.t(($) => $.settings.integrations.desktopApps.tool.note),
  },
  { name: "toggle_theme", group: "System", desc: () => i18n.t(($) => $.ai.tools.catalog.toggleTheme) },
];

export function approvalLabel(risk: ToolRisk): string {
  switch (risk) {
    case "read":
      return i18n.t(($) => $.ai.tools.approval.never);
    case "shell":
      return i18n.t(($) => $.ai.tools.approval.everyTime);
    case "network":
      return i18n.t(($) => $.ai.tools.approval.askModeOnly);
    default:
      return i18n.t(($) => $.ai.tools.approval.unlessAllowed);
  }
}

export const RISK_VARIANT: Record<ToolRisk, BadgeVariant> = {
  read: "success",
  write: "warning",
  shell: "destructive",
  network: "info",
};

export function AiToolsGrid({
  columns = 2,
  className,
}: Readonly<{
  columns?: 1 | 2;
  className?: string;
}>) {
  useTranslation(["common", "ai"]);
  return (
    <div
      className={cn(
        "grid gap-x-4 gap-y-1",
        columns === 2 ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1",
        className,
      )}
    >
      {AI_TOOLS.map((t) => (
        <div key={t.name} className="flex items-baseline gap-2 text-[0.6875rem]">
          <code className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[0.625rem] text-primary">
            {t.name}
          </code>
          <span className="text-muted-foreground">{t.desc()}</span>
        </div>
      ))}
    </div>
  );
}
