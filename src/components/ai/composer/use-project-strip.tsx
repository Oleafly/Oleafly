import { useEffect, useMemo, useState } from "react";
import { GitBranch } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ContextStripItem } from "@/components/ai/assistant-contracts";
import { useAgentTabFrame } from "@/components/ai/tabs/agent-tab-frame";
import { GIT_CHANGED_EVENT } from "@/components/git/use-branch-switcher";
import { ProjectCoverMark } from "@/components/ui/project-cover-mark";
import { useDisplayPath } from "@/lib/display-path";
import { folderDisplayPath } from "@/lib/library-projects";
import { sharedReads } from "@/lib/shared-read";
import { gitCurrentBranch } from "@/lib/tauri";
import { useFilesStore } from "@/store/files";
import { folderIsRestricted, useFolderAccessStore } from "@/store/folder-access";
import { useGitStatusStore } from "@/store/git-status";
import { projectFolderAvailable } from "@/store/project-availability";
import { useProjectColorOf } from "@/store/project-colors";
import { BranchMenu } from "./BranchMenu";

type FilesView = ReturnType<typeof useFilesStore.getState>;

function listed(state: FilesView, projectId: string | null) {
  return projectId ? state.projects.find((entry) => entry.id === projectId) : undefined;
}

function linkedFolder(state: FilesView, projectId: string | null): string | null {
  const project = listed(state, projectId);
  return project ? folderDisplayPath(project) : null;
}

function projectName(state: FilesView, projectId: string | null): string | null {
  if (!projectId) return null;
  const name = listed(state, projectId)?.name;
  return name || (state.projectId === projectId ? state.projectName || null : null);
}

const branchReads = sharedReads<string | null>();

function readProjectBranch(projectId: string): Promise<string | null> {
  return branchReads(projectId, () =>
    gitCurrentBranch(projectId).then(
      (branch) => branch.trim() || null,
      () => null,
    ),
  );
}

function useProjectBranch(projectId: string | null): string | null {
  const restricted = useFolderAccessStore((state) => folderIsRestricted(state, projectId));
  const shown = useAgentTabFrame()?.shown !== false;
  const [known, setKnown] = useState<{ projectId: string; branch: string | null } | null>(null);
  useEffect(() => {
    if (!projectId || restricted || !shown) return;
    let live = true;
    let latest = 0;
    const load = () => {
      if (!projectFolderAvailable(projectId)) return;
      const request = ++latest;
      const settle = (branch: string | null) => {
        if (live && request === latest) setKnown({ projectId, branch });
      };
      void readProjectBranch(projectId).then(settle);
    };
    load();
    const unsubscribe = useGitStatusStore.subscribe((state, previous) => {
      if (state.projectId === projectId && state.changes !== previous.changes) load();
    });
    window.addEventListener("focus", load);
    window.addEventListener(GIT_CHANGED_EVENT, load);
    return () => {
      live = false;
      unsubscribe();
      window.removeEventListener("focus", load);
      window.removeEventListener(GIT_CHANGED_EVENT, load);
    };
  }, [projectId, restricted, shown]);
  return !restricted && known?.projectId === projectId ? known.branch : null;
}

export function useProjectStripItems(projectId: string | null): readonly ContextStripItem[] {
  const { t } = useTranslation(["common", "ai"]);
  const shownPath = useDisplayPath();
  const colorOf = useProjectColorOf();
  const folder = useFilesStore((state) => linkedFolder(state, projectId));
  const name = useFilesStore((state) => projectName(state, projectId));
  const color = useFilesStore((state) => listed(state, projectId)?.color ?? null);
  const branch = useProjectBranch(projectId);
  return useMemo(() => {
    if (!projectId || !name) return [];
    const items: ContextStripItem[] = [
      {
        id: "folder",
        mark: <ProjectCoverMark color={colorOf({ id: projectId, color })} />,
        label: name,
        align: "start",
        tooltip: folder ? shownPath(folder) : undefined,
        testId: "composer-strip-folder",
      },
    ];
    if (branch) {
      const named = t(($) => $.ai.composer.branch, { branch });
      items.push({
        id: "branch",
        icon: GitBranch,
        label: branch,
        align: "end",
        truncate: "middle",
        ariaLabel: named,
        tooltip: named,
        menu: (trigger) => <BranchMenu projectId={projectId}>{trigger}</BranchMenu>,
        testId: "composer-strip-branch",
      });
    }
    return items;
  }, [branch, color, colorOf, folder, name, projectId, shownPath, t]);
}
