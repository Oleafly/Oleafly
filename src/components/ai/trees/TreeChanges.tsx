import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { EmptyState } from "@/components/ui/empty";
import { InlineAlert } from "@/components/ui/inline-alert";
import { ChangesFiles, type PendingReveal } from "@/components/editor/diff/changes/ChangesPanel";
import { sessionFor, useChangesSession } from "@/components/editor/diff/changes/changes-session";
import { openProjectFile } from "@/components/editor/diff/changes/DiffFileHeader";
import { DiffFileSection, type DiffSectionPreview, type DiffSectionSource } from "@/components/editor/diff/changes/FileSection";
import { describeError } from "@/lib/app-error";
import type { TurnChange } from "@/lib/agent-turns";
import { type ChatTree, type ChatTreeConflict, type ChatTreeFileChange, chatTreeFile } from "@/lib/chat-trees";
import { toast } from "@/lib/toast";
import { useChatTreesStore } from "@/store/chat-trees";
import { type AgentTab, agentTabActive, agentTabStatus, useAgentTabStatus } from "../tabs/agent-tabs";
import { discardTabTree, resolveTreeConflict } from "./tab-trees";
import { applyTabChanges, useChatTreeChanges } from "./use-tab-work";

type Translate = ReturnType<typeof useTranslation<["ai"]>>["t"];

const NO_FILES: readonly ChatTreeFileChange[] = [];

function asTurnChange(file: ChatTreeFileChange, index: number): TurnChange {
  return {
    index,
    path: file.path,
    change: file.status,
    added: file.added,
    removed: file.removed,
    beforeSize: null,
    afterSize: null,
    alsoEditedHere: false,
    build: false,
  };
}

function conflictReason(conflict: ChatTreeConflict, t: Translate): string {
  switch (conflict.reason) {
    case "both_changed":
      return t(($) => $.ai.trees.conflict.bothChanged);
    case "added_in_both":
      return t(($) => $.ai.trees.conflict.addedInBoth);
    case "deleted_in_project":
      return t(($) => $.ai.trees.conflict.deletedInProject);
    case "changed_in_project":
      return t(($) => $.ai.trees.conflict.changedInProject);
    case "binary":
      return t(($) => $.ai.trees.conflict.binary);
    default:
      return t(($) => $.ai.trees.conflict.failed, { detail: conflict.detail ?? "" });
  }
}

function treeSource(tree: ChatTree, path: string, revision: number, compare: boolean): DiffSectionSource<DiffSectionPreview> {
  return {
    key: `${tree.id}:${path}:${revision}:${compare ? "project" : "base"}`,
    load: async () => {
      const file = await chatTreeFile(tree.id, path);
      return {
        before: compare ? file.project : file.base,
        after: file.tree,
        binary: file.binary,
        tooLarge: file.tooLarge,
      };
    },
  };
}

function useRevision(value: unknown): number {
  const last = useRef<{ value: unknown; revision: number }>({ value, revision: 0 });
  if (last.current.value !== value) last.current = { value, revision: last.current.revision + 1 };
  return last.current.revision;
}

function ConflictAction({
  projectId,
  tree,
  conflict,
}: Readonly<{ projectId: string; tree: ChatTree; conflict: ChatTreeConflict }>) {
  const { t } = useTranslation(["ai"]);
  const busy = useChatTreesStore((state) => state.busy[tree.id] !== undefined);
  const resolve = async (useChat: boolean) => {
    try {
      if (!(await resolveTreeConflict(projectId, tree, conflict.path, useChat))) {
        toast.error(t(($) => $.ai.trees.conflict.cannotCopy));
      }
    } catch (error) {
      toast.error(t(($) => $.ai.trees.conflict.resolveFailed, { error: describeError(error) }));
    }
  };
  return (
    <>
      <Badge variant="warning" size="sm" data-tree-conflict={conflict.reason}>
        {t(($) => $.ai.trees.conflict.tag)}
      </Badge>
      {conflict.reason === "deleted_in_project" ? null : (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          data-testid="chat-tree-open-project-file"
          onClick={() => openProjectFile(projectId, conflict.path)}
        >
          {t(($) => $.ai.trees.openProjectFile)}
        </Button>
      )}
      {conflict.reason === "binary" ? null : (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={busy}
          data-testid="chat-tree-use-chat"
          onClick={() => void resolve(true)}
        >
          {t(($) => $.ai.trees.conflict.useChat)}
        </Button>
      )}
      <Button
        type="button"
        variant="ghost"
        size="xs"
        disabled={busy}
        data-testid="chat-tree-mark-resolved"
        onClick={() => void resolve(false)}
      >
        {t(($) => $.ai.trees.conflict.markResolved)}
      </Button>
    </>
  );
}

function ApplyOutcome({ treeId }: Readonly<{ treeId: string }>) {
  const { t } = useTranslation(["ai"]);
  const applied = useChatTreesStore((state) => state.applied[treeId] ?? null);
  if (!applied) return null;
  return (
    <div className="flex shrink-0 flex-col gap-1.5 px-2 pt-2" data-testid="chat-tree-outcome">
      {applied.applied.length > 0 ? (
        <p className="px-1 text-xs text-muted-foreground">{t(($) => $.ai.trees.applied, { count: applied.applied.length })}</p>
      ) : null}
      {applied.conflicts.length > 0 ? (
        <InlineAlert tone="warning">{t(($) => $.ai.trees.conflicts, { count: applied.conflicts.length })}</InlineAlert>
      ) : null}
    </div>
  );
}

export function TreeChanges({ tab, tree, tabKey }: Readonly<{ tab: AgentTab; tree: ChatTree; tabKey: string }>) {
  const { t } = useTranslation(["ai"]);
  const projectId = tree.projectId;
  const running = useAgentTabStatus((state) => agentTabStatus(state, tab.id).running);
  const active = useAgentTabStatus((state) => agentTabActive(state, tab.id));
  const changes = useChatTreeChanges(tree.id, running);
  const revision = useRevision(changes);
  const busy = useChatTreesStore((state) => state.busy[tree.id] ?? null);
  const applied = useChatTreesStore((state) => state.applied[tree.id] ?? null);
  const request = useChangesSession((state) => sessionFor(state, tabKey).request);
  const [reveal, setReveal] = useState<PendingReveal | null>(null);
  const [confirming, setConfirming] = useState(false);
  const group = `tree:${tree.id}`;
  const files = useMemo(() => (changes?.files ?? NO_FILES).map((file, index) => asTurnChange(file, index)), [changes]);
  const conflicts = useMemo(
    () => new Map((applied?.conflicts ?? []).map((conflict) => [conflict.path, conflict])),
    [applied],
  );

  useEffect(() => {
    if (!request) return;
    if (request.path) {
      useChangesSession.getState().setCollapsed(tabKey, group, [request.path], false);
      setReveal({ path: request.path, id: request.id });
    }
    useChangesSession.getState().settle(tabKey, request.id);
  }, [group, request, tabKey]);

  const heading = tree.mode === "worktree" ? t(($) => $.ai.trees.heading.worktree) : t(($) => $.ai.trees.heading.copy);
  const discard = async () => {
    setConfirming(false);
    try {
      await discardTabTree(projectId, tab, tree);
    } catch (error) {
      toast.error(t(($) => $.ai.trees.discardFailed, { error: describeError(error) }));
    }
  };

  const bar = (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b px-2 py-1.5" data-testid="chat-tree-bar">
        <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground" data-tooltip={tree.root}>
          {tree.branch ?? tree.root}
        </p>
        <Button
          danger
          type="button"
          variant="outline"
          size="xs"
          disabled={busy !== null || (active && !running)}
          onClick={() => setConfirming(true)}
          data-testid="chat-tree-discard"
        >
          {t(($) => $.ai.trees.discard)}
        </Button>
        <Button
          type="button"
          size="xs"
          disabled={busy !== null || running || files.length === 0}
          onClick={() => void applyTabChanges(projectId, tab, tree, t)}
          data-testid="chat-tree-apply-all"
        >
          {t(($) => $.ai.trees.applyToProject)}
        </Button>
      </div>
      <ApplyOutcome treeId={tree.id} />
    </>
  );

  return (
    <>
      <ChangesFiles
        tabKey={tabKey}
        group={group}
        files={files}
        picker={<span className="min-w-0 truncate text-xs font-medium">{heading}</span>}
        treeLabel={heading}
        above={bar}
        footer={
          changes && files.length === 0 ? (
            <EmptyState description={t(($) => $.ai.trees.empty)} size="compact" className="p-5" testId="chat-tree-empty" />
          ) : null
        }
        reveal={reveal}
        onReveal={(path) => {
          useChangesSession.getState().setCollapsed(tabKey, group, [path], false);
          setReveal((current) => ({ path, id: (current?.id ?? 0) + 1 }));
        }}
        onRevealed={() => setReveal(null)}
        renderSection={(file, place) => {
          const conflict = conflicts.get(file.path) ?? null;
          return (
            <DiffFileSection
              key={`${tree.id}:${file.path}`}
              {...place}
              projectId={projectId}
              file={file}
              source={treeSource(tree, file.path, revision, conflict !== null)}
              openable={false}
              notice={conflict ? conflictReason(conflict, t) : null}
              action={conflict ? <ConflictAction projectId={projectId} tree={tree} conflict={conflict} /> : null}
            />
          );
        }}
      />
      <ConfirmationDialog
        open={confirming}
        destructive
        title={t(($) => $.ai.trees.discardConfirm.title)}
        description={
          tree.mode === "worktree"
            ? t(($) => $.ai.trees.discardConfirm.worktree, { branch: tree.branch ?? "" })
            : t(($) => $.ai.trees.discardConfirm.copy)
        }
        confirmLabel={t(($) => $.ai.trees.discard)}
        onConfirm={() => void discard()}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}
