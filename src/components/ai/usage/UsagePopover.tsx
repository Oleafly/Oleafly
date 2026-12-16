import { Fragment, isValidElement } from "react";
import { useTranslation } from "react-i18next";
import type { ConversationUsage } from "@/components/ai/assistant-contracts";
import {
  budgetSection,
  contextSection,
  creditSection,
  lastRunSection,
  modelsSection,
  planMarkdownSection,
  planSection,
  RefreshPlan,
  sessionSection,
  UsageNotes,
  useUsage,
} from "./usage-sections";

export function UsagePopover({ snapshot, loadExtras, onRefreshPlan, refreshing = false }: Readonly<ConversationUsage>) {
  const { t } = useTranslation(["common", "ai"]);
  const usage = useUsage(snapshot, loadExtras);
  const sections = [
    contextSection(usage, t),
    lastRunSection(usage, t),
    sessionSection(usage, t),
    modelsSection(usage, t),
    planSection(usage, t, Date.now()),
    creditSection(usage, t),
    budgetSection(usage, t),
    planMarkdownSection(usage),
  ].filter((section) => section !== null);
  return (
    <div data-testid="ai-usage-popover" className="space-y-3 p-3 text-xs">
      {sections.length > 0 ? (
        sections.map((section, index) => (
          <Fragment key={isValidElement(section) ? section.key : index}>
            {index > 0 && <hr />}
            {section}
          </Fragment>
        ))
      ) : (
        <p className="text-muted-foreground">{t(($) => $.ai.usage.empty)}</p>
      )}
      <RefreshPlan refreshing={refreshing} onRefresh={onRefreshPlan} className="w-full" />
      <UsageNotes notes={usage.notes} />
    </div>
  );
}
