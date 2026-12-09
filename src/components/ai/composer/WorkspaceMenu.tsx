import { Folder, FolderGit2, Folders, type LucideIcon } from "lucide-react";
import { type ReactElement, Suspense, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { ChoiceItem, ContextStripItem } from "@/components/ai/assistant-contracts";
import type { ChoiceInput } from "@/components/ai/model-picker/ChoicePicker";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { lazy } from "@/lib/preloadable";

const ChoiceMenu = lazy(() => import("@/components/ai/model-picker/choice-menu"), { warm: true });

type WorkspaceMode = "checkout" | "worktree" | "copy";

export interface WorkspaceMenuProps {
  readonly mode: WorkspaceMode;
  readonly git: boolean;
  readonly disabled?: boolean;
  readonly detail?: string | null;
  readonly uncommitted?: boolean;
  readonly onChange: (mode: WorkspaceMode) => void;
}

export function workspaceChoices(mode: WorkspaceMode, git: boolean): readonly WorkspaceMode[] {
  const own: WorkspaceMode[] = git ? ["worktree"] : ["copy"];
  if (git && mode === "copy") own.push("copy");
  return ["checkout", ...own];
}

type Translate = ReturnType<typeof useTranslation<["ai"]>>["t"];

interface WorkspaceChoice {
  readonly mode: WorkspaceMode;
  readonly icon: LucideIcon;
  readonly label: string;
}

function workspaceChoice(mode: WorkspaceMode, git: boolean, t: Translate): WorkspaceChoice {
  if (mode === "worktree") return { mode, icon: FolderGit2, label: t(($) => $.ai.composer.workspace.worktree) };
  if (mode === "copy") return { mode, icon: Folders, label: t(($) => $.ai.composer.workspace.copy) };
  return {
    mode,
    icon: Folder,
    label: git ? t(($) => $.ai.composer.workspace.checkout) : t(($) => $.ai.composer.workspace.folder),
  };
}

export function WorkspaceMenu({
  mode,
  git,
  disabled = false,
  uncommitted = false,
  onChange,
  children,
}: Readonly<WorkspaceMenuProps & { children: ReactElement }>) {
  const { t } = useTranslation(["ai"]);
  const input = useMemo<ChoiceInput>(() => {
    const heading = t(($) => $.ai.composer.workspace.heading);
    const items = workspaceChoices(mode, git).map((value): ChoiceItem => {
      const choice = workspaceChoice(value, git, t);
      const description =
        value === "worktree" && uncommitted ? t(($) => $.ai.composer.workspace.fromCurrentFiles) : undefined;
      return { value, label: choice.label, icon: choice.icon, description, testId: `composer-workspace-${value}` };
    });
    return {
      id: "workspace",
      name: heading,
      heading,
      icon: Folder,
      items,
      value: mode,
      disabled,
      onChange: (value) => onChange(value as WorkspaceMode),
    };
  }, [disabled, git, mode, onChange, t, uncommitted]);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        {children}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-52">
        <Suspense fallback={null}>
          <ChoiceMenu input={input} />
        </Suspense>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function useWorkspaceStripItem(workspace: WorkspaceMenuProps | undefined): ContextStripItem | null {
  const { t } = useTranslation(["ai"]);
  return useMemo(() => {
    if (!workspace) return null;
    const choice = workspaceChoice(workspace.mode, workspace.git, t);
    const label = workspace.detail || choice.label;
    return {
      id: "workspace",
      icon: choice.icon,
      label,
      truncate: workspace.detail ? "middle" : undefined,
      align: "start",
      ariaLabel: t(($) => $.ai.composer.workspace.choice, { name: label }),
      tooltip: workspace.disabled ? t(($) => $.ai.composer.workspace.locked) : undefined,
      disabled: workspace.disabled,
      menu: (trigger) => <WorkspaceMenu {...workspace}>{trigger}</WorkspaceMenu>,
      testId: "composer-strip-workspace",
    };
  }, [t, workspace]);
}
