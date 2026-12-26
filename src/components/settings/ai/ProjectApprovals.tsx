import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { approvalsList, approvalsSet } from "@/lib/tauri";
import { useApprovalModeStore } from "@/store/approval-mode";
import { useFilesStore } from "@/store/files";
import { Badge } from "@/components/ui/badge";
import { DANGER_HOVER } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function ProjectApprovals() {
  const { t } = useTranslation(["settings"]);
  const projectId = useFilesStore((s) => s.projectId);
  const projectName = useFilesStore((s) => s.projectName);
  const client = useQueryClient();
  const decisions = useQuery({
    queryKey: ["project-approvals", projectId],
    queryFn: () => approvalsList(projectId ?? ""),
    enabled: !!projectId,
    staleTime: 0,
    meta: { silent: true },
  });
  const remove = useMutation({
    mutationFn: (tool: string) => approvalsSet(projectId ?? "", tool, null),
    onSuccess: () => {
      useApprovalModeStore.getState().fileChanged();
      return client.invalidateQueries({ queryKey: ["project-approvals", projectId] });
    },
  });

  if (!projectId) return null;
  const rules = Object.entries(decisions.data ?? {});

  return (
    <div
      id="ai-project-approvals"
      className="rounded-lg border bg-card p-3"
      data-testid="project-approvals"
    >
      <div className="text-sm font-medium">{t(($) => $.settings.ai.approvals.project.title)}</div>
      <div className="mb-3 mt-1 text-xs text-muted-foreground">
        {t(($) => $.settings.ai.approvals.project.description, {
          name: projectName || t(($) => $.settings.ai.approvals.project.thisProject),
        })}
      </div>
      {rules.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {t(($) => $.settings.ai.approvals.project.empty)}
        </p>
      ) : (
        <ul className="space-y-1">
          {rules.map(([tool, decision]) => (
            <li
              key={tool}
              className="flex items-center gap-2 rounded-md border bg-card px-2 py-1.5 text-xs"
            >
              <code className="font-mono">{tool}</code>
              <Badge size="sm" variant={decision === "allow" ? "success" : "destructive"}>
                {decision === "allow"
                  ? t(($) => $.settings.ai.approvals.project.allowed)
                  : t(($) => $.settings.ai.approvals.project.denied)}
              </Badge>
              <button
                type="button"
                aria-label={t(($) => $.settings.ai.approvals.project.removeRule, { tool })}
                onClick={() => remove.mutate(tool)}
                className={cn("ml-auto rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground", DANGER_HOVER)}
              >
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
