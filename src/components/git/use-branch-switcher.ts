import { useCallback, useEffect, useRef, useState } from "react";
import type { GitWorkspaceSnapshot } from "@oleafly/backend-port";
import { describeError } from "@/lib/app-error";
import { gitCheckoutBranch, gitCreateBranch, gitWorkspaceSnapshot } from "@/lib/tauri";
import { useFilesStore } from "@/store/files";

export const GIT_CHANGED_EVENT = "oleafly:git-changed";

export interface BranchList {
  readonly branches: readonly string[];
  readonly current: string | null;
  readonly worktrees: readonly string[];
  readonly merging: boolean;
}

export interface BranchSwitcher {
  readonly list: BranchList | null;
  readonly busy: boolean;
  readonly error: string | null;
  readonly checkout: (branch: string) => Promise<boolean>;
  readonly create: (name: string) => Promise<boolean>;
}

export function announceGitChange(): void {
  window.dispatchEvent(new CustomEvent(GIT_CHANGED_EVENT));
}

export function switchBranch(projectId: string, branch: string) {
  return useFilesStore.getState().runExternalProjectMutation(projectId, async (generation) => ({
    projectState: await gitCheckoutBranch(projectId, branch, generation),
  }));
}

function branchList(snapshot: GitWorkspaceSnapshot): BranchList {
  return {
    branches: snapshot.branches,
    current: snapshot.branch,
    worktrees: snapshot.worktreeBranches ?? [],
    merging: snapshot.operation === "merge" || snapshot.conflicts.length > 0,
  };
}

export function useBranchSwitcher(projectId: string | null, open: boolean): BranchSwitcher {
  const [loaded, setLoaded] = useState<{ projectId: string; list: BranchList } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const acting = useRef(false);

  useEffect(() => {
    if (!open || !projectId) return;
    setError(null);
    let live = true;
    let latest = 0;
    const load = () => {
      const request = ++latest;
      gitWorkspaceSnapshot(projectId).then(
        (snapshot) => {
          if (live && request === latest) setLoaded({ projectId, list: branchList(snapshot) });
        },
        (caught: unknown) => {
          if (live && request === latest) setError(describeError(caught));
        },
      );
    };
    load();
    window.addEventListener(GIT_CHANGED_EVENT, load);
    return () => {
      live = false;
      window.removeEventListener(GIT_CHANGED_EVENT, load);
    };
  }, [open, projectId]);

  const act = useCallback(async (operation: () => Promise<unknown>) => {
    if (acting.current) return false;
    acting.current = true;
    setBusy(true);
    setError(null);
    try {
      await operation();
      announceGitChange();
      return true;
    } catch (caught) {
      setError(describeError(caught));
      return false;
    } finally {
      acting.current = false;
      setBusy(false);
    }
  }, []);

  const checkout = useCallback(
    (branch: string) => (projectId ? act(() => switchBranch(projectId, branch)) : Promise.resolve(false)),
    [act, projectId],
  );
  const create = useCallback(
    (name: string) => (projectId ? act(() => gitCreateBranch(projectId, name)) : Promise.resolve(false)),
    [act, projectId],
  );

  return {
    list: loaded?.projectId === projectId ? loaded.list : null,
    busy,
    error,
    checkout,
    create,
  };
}
