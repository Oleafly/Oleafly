import { aiAgentsTarget } from "@/components/settings/ai-settings-navigation";
import { useSettingsStore } from "@/store/settings";

export function openCliAgentSettings(agentId?: string) {
  const settings = useSettingsStore.getState();
  settings.setSettingsInitialSection("ai");
  settings.setSettingsScrollTarget(aiAgentsTarget(agentId));
  settings.setSettingsOpen(true);
}
