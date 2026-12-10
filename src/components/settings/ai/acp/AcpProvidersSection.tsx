import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { SectionHeading } from "@/components/ui/section-heading";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { acpError, acpProviderChoices, type AcpProviderChoice } from "@/lib/acp";
import { useAcpPreferences, type AgentPreferences } from "./agent-preferences";

const OFF = "__off__";

export function AcpProvidersSection({
  agentId,
  preferences,
}: Readonly<{ agentId: string; preferences: AgentPreferences }>) {
  const { t } = useTranslation(["common", "settings"]);
  const global = useAcpPreferences();
  const [choices, setChoices] = useState<AcpProviderChoice[] | null>(null);
  const [choicesError, setChoicesError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    acpProviderChoices(agentId)
      .then((available) => { if (current) setChoices(available); })
      .catch((error_: unknown) => { if (current) setChoicesError(acpError(error_)); });
    return () => { current = false; };
  }, [agentId]);

  const loadError = global.loadError ?? choicesError;
  const prefs = preferences.prefs;
  if (loadError) {
    return (
      <section data-testid={`acp-agent-providers-${agentId}`} className="space-y-1.5">
        <SectionHeading as="h4">{t(($) => $.settings.ai.agents.providers.label)}</SectionHeading>
        <p role="alert" className="text-xs text-destructive">{loadError}</p>
      </section>
    );
  }
  if (!global.prefs?.experimentalProviders || !prefs || !choices) return null;
  const choose = (value: string) => {
    setError(null);
    void preferences.save("provider", value === OFF ? null : value).then(setError);
  };
  return (
    <section data-testid={`acp-agent-providers-${agentId}`} className="space-y-1.5">
      <SectionHeading as="h4">{t(($) => $.settings.ai.agents.providers.label)}</SectionHeading>
      {choices.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t(($) => $.settings.ai.agents.providers.unavailable)}</p>
      ) : (
        <Select value={prefs.provider ?? OFF} onValueChange={choose}>
          <SelectTrigger aria-label={t(($) => $.settings.ai.agents.providers.label)} className="h-8 w-64 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="z-[100]">
            <SelectItem value={OFF}>{t(($) => $.settings.ai.agents.providers.off)}</SelectItem>
            {choices.map((choice) => (
              <SelectItem key={choice.id} value={choice.id}>{choice.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <p className="text-[0.6875rem] text-muted-foreground">{t(($) => $.settings.ai.agents.providers.note)}</p>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </section>
  );
}
