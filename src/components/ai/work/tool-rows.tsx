import { memo } from "react";
import type { ToolEntry } from "@/store/chats";
import { ChangeList } from "@/components/ai/acp/ChangeList";
import { ResearchToolCard } from "@/components/ai/activity/ResearchToolCard";
import { holdChatAnchor } from "@/components/ai/chat-scroll";
import type { ResearchChatActions } from "@/lib/chat-activity";
import type { ToolRowModel } from "./tool-labels";

export const ToolBadge = memo(function ToolBadge({
  tc,
  actions,
  expansionKey,
  live = false,
  model,
  waiting = false,
}: Readonly<{
  tc: ToolEntry;
  actions?: ResearchChatActions;
  expansionKey?: string;
  live?: boolean;
  model?: ToolRowModel;
  waiting?: boolean;
}>) {
  const card = (
    <ResearchToolCard
      tc={tc}
      actions={actions}
      expansionKey={expansionKey}
      live={live}
      model={model}
      waiting={waiting}
      onToggle={holdChatAnchor}
    />
  );
  if (!tc.diffs?.length || (model?.kind === "edit" && model.status === "done")) return card;
  return (
    <div className="flex min-w-0 flex-col">
      {card}
      <ChangeList testId="tool-diffs" changes={tc.diffs} className="mb-1 ml-7 rounded-md border bg-muted/30 px-2 py-1" />
    </div>
  );
});
