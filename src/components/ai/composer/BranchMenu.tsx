import { type ReactElement, useCallback, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { projectHasChatRun, subscribeChatRun } from "@/components/ai/chat-run-registry";
import { BranchSwitcher } from "@/components/git/BranchSwitcher";
import { useBranchSwitcher } from "@/components/git/use-branch-switcher";
import { useAcpSessionsStore } from "@/store/acp-sessions";

const TURN_STATES: ReadonlySet<string> = new Set(["running", "cancelling"]);

function useProjectAgentRunning(projectId: string): boolean {
  const builtIn = useSyncExternalStore(
    subscribeChatRun,
    useCallback(() => projectHasChatRun(projectId), [projectId]),
  );
  const cli = useAcpSessionsStore((state) =>
    Object.values(state.sessions).some((session) => session.projectId === projectId && TURN_STATES.has(session.status)),
  );
  return builtIn || cli;
}

export function BranchMenu({ projectId, children }: Readonly<{ projectId: string; children: ReactElement }>) {
  const { t } = useTranslation(["ai", "shell"]);
  const [open, setOpen] = useState(false);
  const switcher = useBranchSwitcher(projectId, open);
  const running = useProjectAgentRunning(projectId);
  const { list } = switcher;
  let blocked: string | null = null;
  if (running) blocked = t(($) => $.ai.composer.lockedWhileRunning);
  else if (list?.merging) blocked = t(($) => $.shell.sourceControl.finishMergeToSwitch);
  return (
    <BranchSwitcher
      open={open}
      onOpenChange={setOpen}
      branches={list?.branches ?? []}
      current={list?.current ?? null}
      worktrees={list?.worktrees}
      loading={list === null && switcher.error === null}
      busy={switcher.busy}
      switchBlocked={blocked}
      error={switcher.error}
      onCheckout={switcher.checkout}
      onCreate={switcher.create}
    >
      {children}
    </BranchSwitcher>
  );
}
