import { History } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CollapsibleSection } from "@/components/ui/collapsible-section";
import { HistoryIcon } from "@/components/ai/history/HistoryIcon";
import { historyDate, type HistoryEntry } from "@/components/ai/history/conversation-history";
import { chatMessageCount } from "@/store/chats";

function messageCount(entry: HistoryEntry): number {
  return entry.kind === "builtin" ? chatMessageCount(entry.chat) : (entry.session.messageCount ?? 0);
}

export function RecentChats({
  entries,
  currentHead,
  limit = 3,
  defaultOpen = false,
  onOpen,
  onShowAll,
}: Readonly<{
  entries: readonly HistoryEntry[];
  currentHead: string | null;
  limit?: number;
  defaultOpen?: boolean;
  onOpen: (entry: HistoryEntry) => void;
  onShowAll: () => void;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  if (entries.length === 0) return null;
  return (
    <CollapsibleSection
      id="recent-chats"
      icon={History}
      headingLevel="h3"
      defaultOpen={defaultOpen}
      className="w-full border-border/60 bg-card/40"
      title={
        <span className="text-[0.625rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {t(($) => $.ai.home.recentChats)}
        </span>
      }
      trailing={
        <Badge
          variant="primaryGhost"
          size="sm"
          data-testid="recent-chats-count"
          className="min-w-[1.25rem] tabular-nums"
        >
          {entries.length}
        </Badge>
      }
    >
      <ul className="-mx-1 flex flex-col">
        {entries.slice(0, limit).map((entry) => {
          const head = entry.kind === "builtin" ? entry.chat.headOid : null;
          const stale = Boolean(head && currentHead && head !== currentHead);
          const count = messageCount(entry);
          const title = (entry.kind === "builtin" ? entry.chat.title : entry.session.title).trim() || t(($) => $.ai.home.recentUntitled);
          return (
            <li key={entry.key} data-kind={entry.kind}>
              <button
                type="button"
                onClick={() => onOpen(entry)}
                data-tooltip={stale ? t(($) => $.ai.home.recentStaleTitle) : title}
                className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-accent"
              >
                <HistoryIcon entry={entry} className="mt-0" />
                <span className="min-w-0 flex-1 truncate text-sm text-foreground">{title}</span>
                {stale ? (
                  <span
                    role="img"
                    aria-label={t(($) => $.ai.home.recentStaleBadge)}
                    className="size-1.5 shrink-0 rounded-full bg-amber-500"
                  />
                ) : null}
                <span className="shrink-0 text-[0.6875rem] tabular-nums text-muted-foreground">
                  {historyDate(entry.updatedAt)}
                </span>
                <span className="flex w-8 shrink-0 justify-end">
                  <Badge aria-hidden variant="muted" size="sm" className="min-w-5 justify-center tabular-nums">
                    {count}
                  </Badge>
                  <span className="sr-only">{t(($) => $.ai.history.messages, { count })}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex justify-center">
        <Button type="button" variant="link" size="xs" onClick={onShowAll}>
          <History aria-hidden />
          {t(($) => $.ai.home.showAllHistory, { count: entries.length })}
        </Button>
      </div>
    </CollapsibleSection>
  );
}
