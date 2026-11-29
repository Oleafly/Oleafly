import { useSettingsStore } from "@/store/settings";

export function openIntegrationSettings(tab: "zotero" | "overleaf"): void {
  const settings = useSettingsStore.getState();
  settings.setSettingsInitialSection("integrations");
  settings.setSettingsScrollTarget(tab);
  settings.setSettingsOpen(true);
}
