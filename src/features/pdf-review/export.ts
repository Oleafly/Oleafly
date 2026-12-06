import { invoke } from "@tauri-apps/api/core";
import { lineSpan } from "@/features/pdf-annotations/label";
import { i18n } from "@/i18n";
import { exportFileStem } from "@/lib/path-utils";
import type { PdfAnnotation } from "@/lib/tauri";
import { useFilesStore } from "@/store/files";

export interface ExportedAnnotation {
  number: number;
  kind: PdfAnnotation["kind"];
  text: string;
  page: number;
  boxes: PdfAnnotation["boxes"];
}

export function exportFileName(): string {
  return `${exportFileStem(useFilesStore.getState().projectName, "document")}-annotated.pdf`;
}

export function exportText(annotation: PdfAnnotation): string {
  const comment = annotation.comment.trim();
  const quote = annotation.quote.text.trim();
  let body = comment;
  if (annotation.kind === "delete") body = i18n.t(($) => $.annotations.export.delete, { quote, comment });
  else if (annotation.kind === "replace") body = i18n.t(($) => $.annotations.export.replace, { quote, comment });
  else if (annotation.kind === "insert") body = i18n.t(($) => $.annotations.export.insert, { quote, comment });
  const where = annotation.source ? ` (${annotation.source.path}:${lineSpan(annotation.source)})` : "";
  return `${annotation.number}. ${body.trim()}${where}`;
}

export function exportedAnnotations(items: readonly PdfAnnotation[], build: string | null): ExportedAnnotation[] {
  return items
    .filter((item) => item.status !== "resolved")
    .map((item) => ({
      number: item.number,
      kind: item.kind,
      text: exportText(item),
      page: Math.max(1, item.page),
      boxes: item.build === build && item.placement !== "needsPlacing" ? item.boxes : [],
    }));
}

export function exportAnnotatedPdf(
  projectId: string,
  mainDocument: string,
  dest: string,
  items: readonly PdfAnnotation[],
  build: string | null,
): Promise<void> {
  return invoke<void>("pdf_annotations_export", {
    projectId,
    mainDocument,
    dest,
    annotations: exportedAnnotations(items, build),
  });
}
