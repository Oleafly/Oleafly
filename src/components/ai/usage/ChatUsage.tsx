import { useTranslation } from "react-i18next";
import type { ConversationUsage } from "@/components/ai/assistant-contracts";
import { EmptyState } from "@/components/ui/empty";
import { EmptyArt } from "@/components/ui/empty-art";
import { StatCard } from "@/components/ui/stat-card";
import { cn } from "@/lib/utils";
import {
  budgetSection,
  contextSection,
  creditSection,
  lastRunSection,
  modelsSection,
  planMarkdownSection,
  planSection,
  RefreshPlan,
  sessionRows,
  UsageCards,
  UsageNotes,
  useUsage,
} from "./usage-sections";

export function ChatUsage({ snapshot, loadExtras, onRefreshPlan, refreshing = false }: Readonly<ConversationUsage>) {
  const { t } = useTranslation(["common", "ai", "usage"]);
  const usage = useUsage(snapshot, loadExtras);
  const totals = sessionRows(usage, t);
  const context = totals || usage.context?.used ? contextSection(usage, t) : null;
  const cards = [
    lastRunSection(usage, t),
    modelsSection(usage, t),
    planSection(usage, t, Date.now()),
    creditSection(usage, t),
    budgetSection(usage, t),
    planMarkdownSection(usage),
  ].filter((section) => section !== null);
  const refresh = <RefreshPlan refreshing={refreshing} onRefresh={onRefreshPlan} />;
  if (!totals && !context && cards.length === 0) {
    return (
      <EmptyState
        className="min-h-full"
        icon={<EmptyArt name="usage" />}
        title={t(($) => $.ai.usage.empty)}
        description={t(($) => $.usage.dialog.noneDescription)}
      >
        {refresh}
        <UsageNotes notes={usage.notes} />
      </EmptyState>
    );
  }
  return (
    <UsageCards value={true}>
      <div className="space-y-4">
        {totals && (
          <div className="space-y-2">
            <dl data-testid="ai-chat-usage" className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-3">
              {totals.map(([label, value]) => (
                <StatCard key={label} label={label} value={value} />
              ))}
            </dl>
            <p className="text-xs text-muted-foreground">{t(($) => $.usage.report.costDisclaimer)}</p>
          </div>
        )}
        {context}
        {cards.length > 0 && (
          <div className={cn("grid gap-4 md:grid-cols-2", cards.length % 2 === 1 && "md:[&>:last-child]:col-span-2")}>
            {cards}
          </div>
        )}
        {refresh}
        <UsageNotes notes={usage.notes} />
      </div>
    </UsageCards>
  );
}
