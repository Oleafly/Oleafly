import { useTranslation } from "react-i18next";
import { SettingsToggleRow } from "@/components/settings/SettingsToggleRow";
import { SectionHeading } from "@/components/ui/section-heading";
import { useAcpPreferences } from "./agent-preferences";

export function AcpPerformanceSection() {
  const { t } = useTranslation(["settings"]);
  const { prefs, error, change } = useAcpPreferences();
  return (
    <section aria-labelledby="acp-performance-title" data-testid="acp-performance" className="space-y-1.5">
      <SectionHeading as="h4" id="acp-performance-title">
        {t(($) => $.settings.ai.agents.performance.title)}
      </SectionHeading>
      <SettingsToggleRow
        label={t(($) => $.settings.ai.agents.performance.lowerPriority.label)}
        description={t(($) => $.settings.ai.agents.performance.lowerPriority.description)}
        checked={prefs?.lowerAgentPriority ?? true}
        disabled={!prefs}
        testId="acp-lower-priority"
        onChange={(value) => change({ lowerAgentPriority: value })}
      />
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </section>
  );
}
