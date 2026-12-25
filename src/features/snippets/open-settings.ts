import { create } from "zustand";
import { useAutomationSettings } from "@/features/actions/open-settings";
import { useSettingsStore } from "@/store/settings";

interface SnippetSettingsRequest {
  recordId: string | null;
}

export const useSnippetSettingsRequest = create<SnippetSettingsRequest>(() => ({ recordId: null }));

export function openSnippetSettings(recordId: string | null = null): void {
  useSnippetSettingsRequest.setState({ recordId });
  useAutomationSettings.setState({ tab: "snippets", draft: null, importing: false });
  useSettingsStore.getState().openSettingsAt("snippets");
}
