import { logError } from "@/lib/log";
import { pdfSyncSetDefault } from "@/lib/tauri";
import { useSettingsStore } from "@/store/settings";

function pushPdfSyncDefault(enabled: boolean): void {
  pdfSyncSetDefault(enabled).catch((error: unknown) => {
    void logError("set the PDF sync default", error);
  });
}

// Rust creates the projects, so it keeps its own copy of this preference.
export function startPdfSyncDefault(): Promise<() => void> {
  const stop = useSettingsStore.subscribe((state, previous) => {
    if (state.pdfSyncByDefault !== previous.pdfSyncByDefault) pushPdfSyncDefault(state.pdfSyncByDefault);
  });
  pushPdfSyncDefault(useSettingsStore.getState().pdfSyncByDefault);
  return Promise.resolve(stop);
}
