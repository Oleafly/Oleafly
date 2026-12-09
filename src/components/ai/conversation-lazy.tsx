import { type ComponentProps, type ReactNode, Suspense } from "react";
import { Contained } from "@/components/Contained";
import type { ConversationFollow } from "@/components/ai/use-conversation-follow";
import { loadNamespace } from "@/i18n";
import { lazy, type PreloadableComponent } from "@/lib/preloadable";
import type { MessageList } from "@/components/ai/MessageList";
import type { SubagentActivity } from "@/components/ai/SubagentActivity";
import type { SessionTranscriptDialog } from "@/components/ai/activity/SessionTranscriptDialog";
import type { ChatMinimap } from "@/components/ai/ChatMinimap";
import type { ScrollToEndPill } from "@/components/ai/ScrollToEndPill";
import type { RunStatusLine } from "@/components/ai/agent-status";

export const LazyMessageList: PreloadableComponent<ComponentProps<typeof MessageList>> = lazy(
  () =>
    Promise.all([import("@/components/ai/MessageList"), loadNamespace("worklog")]).then(([module]) => ({
      default: module.MessageList,
    })),
  { warm: true, priority: 2 },
);

export const LazySubagentActivity: PreloadableComponent<ComponentProps<typeof SubagentActivity>> = lazy(
  () =>
    Promise.all([import("@/components/ai/SubagentActivity"), loadNamespace("worklog")]).then(([module]) => ({
      default: module.SubagentActivity,
    })),
  { warm: true },
);

export const LazySessionTranscriptDialog: PreloadableComponent<
  ComponentProps<typeof SessionTranscriptDialog>
> = lazy(
  () =>
    Promise.all([import("@/components/ai/activity/SessionTranscriptDialog"), loadNamespace("worklog")]).then(
      ([module]) => ({ default: module.SessionTranscriptDialog }),
    ),
  { warm: true },
);

export const LazyChatMinimap: PreloadableComponent<ComponentProps<typeof ChatMinimap>> = lazy(
  () => import("@/components/ai/ChatMinimap").then((module) => ({ default: module.ChatMinimap })),
  { warm: true },
);

export const LazyScrollToEndPill: PreloadableComponent<ComponentProps<typeof ScrollToEndPill>> = lazy(
  () => import("@/components/ai/ScrollToEndPill").then((module) => ({ default: module.ScrollToEndPill })),
  { warm: true },
);

export const LazyRunStatusLine: PreloadableComponent<ComponentProps<typeof RunStatusLine>> = lazy(
  () => import("@/components/ai/agent-status").then((module) => ({ default: module.RunStatusLine })),
  { warm: true },
);

export function scrollToEndSlot(
  hasMessages: boolean,
  follow: Pick<ConversationFollow, "following" | "atEnd" | "scrollToEnd">,
): ReactNode {
  if (!hasMessages) return null;
  return (
    <Contained>
      <Suspense fallback={null}>
        <LazyScrollToEndPill visible={!follow.following && !follow.atEnd} onClick={follow.scrollToEnd} />
      </Suspense>
    </Contained>
  );
}

export function preloadConversation(): Promise<void> {
  return Promise.all([
    LazyMessageList.preload(),
    LazySubagentActivity.preload(),
    LazySessionTranscriptDialog.preload(),
    LazyChatMinimap.preload(),
  ]).then(() => undefined);
}
