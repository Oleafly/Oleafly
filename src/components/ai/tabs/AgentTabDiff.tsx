import { Suspense, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { tabTreeId } from "@/components/ai/trees/tab-trees";
import { changesKey, type ChangesTarget } from "@/components/editor/diff/changes/changes-session";
import { restoreDiff } from "@/components/editor/diff/changes/maximize";
import { DiffLoading } from "@/components/editor/diff/DiffLoading";
import { EmptyState } from "@/components/ui/empty";
import type { ReviewConversation } from "@/features/pdf-review/model";
import { loadNamespace } from "@/i18n";
import { lazy } from "@/lib/preloadable";
import { chatTreeById, useChatTreesStore } from "@/store/chat-trees";
import type { AgentConversationRef, AgentTab } from "./agent-tabs";
import { OpeningIndicator } from "@/components/ui/opening-indicator";


const ChangesPanel = lazy(
  () =>
    Promise.all([import("@/components/editor/diff/changes/ChangesPanel"), loadNamespace("annotations")]).then(
      ([module]) => ({ default: module.ChangesPanel }),
    ),
  { warm: true },
);
const TreeChanges = lazy(() =>
  Promise.all([import("@/components/ai/trees/TreeChanges"), loadNamespace("annotations")]).then(([module]) => ({
    default: module.TreeChanges,
  })),
);

export function reviewConversationOf(ref: AgentConversationRef | null): ReviewConversation | null {
  if (!ref) return null;
  return ref.kind === "builtin" ? { kind: "chat", chatId: ref.chatId } : { kind: "acp", sessionId: ref.sessionId };
}

function TreeDiff({ tab, tabKey }: Readonly<{ tab: AgentTab; tabKey: string }>) {
  const { t } = useTranslation(["ai"]);
  const projectId = tab.projectId;
  const treeId = tabTreeId(tab);
  const tree = useChatTreesStore((state) => (projectId && treeId ? chatTreeById(state, projectId, treeId) : null));
  const listed = useChatTreesStore((state) => (projectId ? state.trees[projectId] !== undefined : false));
  if (tree) return <TreeChanges tab={tab} tree={tree} tabKey={tabKey} />;
  if (treeId && !listed) return <DiffLoading />;
  return (
    <div className="flex h-full items-center justify-center p-5">
      <EmptyState description={t(($) => $.ai.trees.noWorkspace)} size="compact" testId="chat-tree-none" />
    </div>
  );
}

export function AgentTabDiff({ tab }: Readonly<{ tab: AgentTab }>) {
  const projectId = tab.projectId;
  const conversation = useMemo(() => reviewConversationOf(tab.conversation), [tab.conversation]);
  const tabKey = changesKey(conversation);
  const target = useMemo<ChangesTarget>(() => ({ projectId, conversation }), [conversation, projectId]);
  useEffect(() => () => restoreDiff(tabKey), [tabKey]);
  return (
    <div className="flex h-full min-h-0 flex-col bg-background" data-testid="agent-tab-diff" data-agent-tab={tab.id}>
      <Suspense fallback={<OpeningIndicator />}>
        {tab.tree.mode === "checkout" ? (
          <ChangesPanel key={tabKey} tabKey={tabKey} target={target} />
        ) : (
          <TreeDiff tab={tab} tabKey={tabKey} />
        )}
      </Suspense>
    </div>
  );
}
