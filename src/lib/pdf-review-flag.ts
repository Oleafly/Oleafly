import { invoke } from "@tauri-apps/api/core";
import { useSettingsStore } from "@/store/settings";

export async function syncPdfReviewFlag(): Promise<void> {
  try {
    await invoke<void>("pdf_review_enable", { enabled: useSettingsStore.getState().pdfReview });
  } catch {
    return;
  }
}
