import { useId, type ReactNode } from "react";
import { usePersistentExpansion } from "@/components/ai/activity/expansion-state";
import { holdChatAnchor } from "@/components/ai/chat-scroll";
import { cn } from "@/lib/utils";
import type { GroupGlyph, StretchItem } from "./work-groups";
import { groupIcon } from "./work-icons";
import { WORK_BUTTON, WORK_LABEL, WORK_REVEAL, WorkIcon } from "./work-row";

export function WorkGroupRow({
  summary,
  glyph,
  items,
  expansionKey,
  renderItem,
}: Readonly<{
  summary: string;
  glyph: GroupGlyph;
  items: readonly StretchItem[];
  expansionKey?: string;
  renderItem: (item: StretchItem) => ReactNode;
}>) {
  const [open, setOpen] = usePersistentExpansion(expansionKey, false);
  const listId = useId();
  return (
    <div className="flex min-w-0 flex-col" data-testid="exploration-group" data-group-glyph={glyph}>
      <button
        type="button"
        aria-controls={listId}
        aria-expanded={open}
        onClick={(event) => {
          holdChatAnchor(event.currentTarget);
          setOpen((value) => !value);
        }}
        className={WORK_BUTTON}
      >
        <WorkIcon icon={groupIcon(glyph)} />
        <span className={WORK_LABEL}>{summary}</span>
      </button>
      {open && (
        <div id={listId} className={cn("flex min-w-0 flex-col", WORK_REVEAL)}>
          {items.map(renderItem)}
        </div>
      )}
    </div>
  );
}
