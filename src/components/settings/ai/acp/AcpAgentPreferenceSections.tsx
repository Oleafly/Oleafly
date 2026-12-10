import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SettingsToggleRow } from "@/components/settings/SettingsToggleRow";
import { AcpAgentChoices } from "./AcpAgentChoices";
import { AcpProvidersSection } from "./AcpProvidersSection";
import { useAgentPreferences, type AgentPreferences } from "./agent-preferences";

function ClaudeMcpServers({ preferences }: Readonly<{ preferences: AgentPreferences }>) {
  const { t } = useTranslation(["settings"]);
  const [error, setError] = useState<string | null>(null);
  const { prefs } = preferences;
  return (
    <div className="space-y-1.5">
      <SettingsToggleRow
        label={t(($) => $.settings.ai.agents.mcpServers.label)}
        description={t(($) => $.settings.ai.agents.mcpServers.description)}
        checked={prefs?.loadUserMcpServers ?? true}
        disabled={!prefs}
        testId="acp-agent-mcp-servers-claude"
        onChange={(value) => {
          setError(null);
          void preferences.save("loadUserMcpServers", value).then(setError);
        }}
      />
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

export function AcpAgentPreferenceSections({ agentId, providers }: Readonly<{ agentId: string; providers: boolean }>) {
  const preferences = useAgentPreferences(agentId);
  return (
    <>
      {agentId === "claude" && <ClaudeMcpServers preferences={preferences} />}
      <AcpAgentChoices agentId={agentId} preferences={preferences} />
      {providers && <AcpProvidersSection agentId={agentId} preferences={preferences} />}
    </>
  );
}

export default AcpAgentPreferenceSections;
