import { invoke } from "@tauri-apps/api/core";
import { decodeAppError, describeError } from "@/lib/app-error";
import { i18n } from "@/i18n";
import { logError } from "@/lib/log";
import { toast } from "@/lib/toast";
import { useFilesStore } from "@/store/files";
import { type PdfViewerKind, useSettingsStore } from "@/store/settings";

export type ExternalViewerKind = Exclude<PdfViewerKind, "none">;

export interface KnownPdfViewer {
  kind: ExternalViewerKind;
  installed: boolean;
}

export interface PdfViewers {
  viewers: KnownPdfViewer[];
  return_command: string;
}

export interface PdfViewerPlace {
  file: string;
  line: number;
  column?: number;
}

export const VIEWER_NAMES: Partial<Record<ExternalViewerKind, string>> = {
  sumatra: "SumatraPDF",
  skim: "Skim",
  okular: "Okular",
  zathura: "Zathura",
};

export const pdfViewers = () => invoke<PdfViewers>("pdf_viewers");

const openInPdfViewer = (
  projectId: string,
  mainDoc: string,
  viewer: { kind: ExternalViewerKind; command: string },
  place: PdfViewerPlace | null,
) => invoke<void>("open_in_pdf_viewer", { projectId, mainDoc, viewer, place });

export function externalViewerChosen(): boolean {
  return useSettingsStore.getState().pdfViewer !== "none";
}

export function goToPdfUsesExternalViewer(): boolean {
  const { pdfViewer, pdfViewerForGoToPdf } = useSettingsStore.getState();
  return pdfViewer !== "none" && pdfViewerForGoToPdf;
}

export function externalViewerName(kind: ExternalViewerKind): string {
  return VIEWER_NAMES[kind] ?? i18n.t(($) => $.shell.pdfViewer.another);
}

export async function openPdfElsewhere(mainDoc: string, place: PdfViewerPlace | null): Promise<void> {
  const { projectId } = useFilesStore.getState();
  const { pdfViewer, pdfViewerCommand } = useSettingsStore.getState();
  if (!projectId) return;
  const kind = pdfViewer === "none" ? "system" : pdfViewer;
  try {
    await openInPdfViewer(projectId, mainDoc, { kind, command: pdfViewerCommand }, place);
  } catch (error) {
    void logError("open the PDF in another viewer", error);
    toast.errorUnique(
      "pdf-viewer",
      decodeAppError(error) ? describeError(error) : i18n.t(($) => $.shell.pdfViewer.failed),
    );
  }
}
