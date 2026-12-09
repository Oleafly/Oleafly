import { useSettingsStore } from "@/store/settings";

export function openWebSearchSettings(): void {
  const settings = useSettingsStore.getState();
  settings.setSettingsInitialSection("integrations");
  settings.setSettingsScrollTarget("web-search");
  settings.setSettingsOpen(true);
}
