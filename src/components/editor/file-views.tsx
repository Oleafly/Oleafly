import { FileText } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { loadNamespace } from "@/i18n";
import { isImagePath } from "@/lib/image-mime";
import { basename } from "@/lib/path-utils";
import { lazy } from "@/lib/preloadable";

const noteTabView = () =>
  import("@/components/notes/NoteTabView").then(async (module) => {
    await loadNamespace("notes");
    return module;
  });
export const ProjectNoteTab = lazy(() => noteTabView().then((module) => ({ default: module.ProjectNoteTab })));
export const PersonalNoteTab = lazy(() => noteTabView().then((module) => ({ default: module.PersonalNoteTab })));
const BoardFileView = lazy(() => import("./board/BoardFileView").then((module) => ({ default: module.BoardFileView })));
const PdfFileView = lazy(() => import("./PdfFileView").then((module) => ({ default: module.PdfFileView })));
const ImageFileView = lazy(() => import("./ImageFileView").then((module) => ({ default: module.ImageFileView })));
export const SheetFilePreview = lazy(() =>
  Promise.all([loadNamespace("notes"), import("./SheetFilePreview")]).then(([, module]) => ({
    default: module.SheetFilePreview,
  })),
);

export function openFileKind(activePath: string | null) {
  return {
    isPdfFile: activePath?.toLowerCase().endsWith(".pdf"),
    isImageFile: activePath != null && isImagePath(activePath),
    isWorkbookFile: activePath != null && /\.(?:xlsx|xls|ods)$/iu.test(activePath),
    isBoardFile: activePath != null && /\.excalidraw$/iu.test(activePath),
    isOpaqueFile:
      activePath != null &&
      /\.(zip|gz|eps|ttf|otf|woff2?)$/i.test(activePath),
  };
}

export function wholeFileView(projectId: string, path: string): { className: string; view: ReactNode } | null {
  const { isPdfFile, isImageFile, isWorkbookFile, isBoardFile } = openFileKind(path);
  if (isPdfFile) return { className: "overflow-auto bg-sidebar", view: <PdfFileView projectId={projectId} path={path} /> };
  if (isWorkbookFile) {
    return { className: "overflow-hidden", view: <SheetFilePreview projectId={projectId} path={path} workbook /> };
  }
  if (isBoardFile) return { className: "overflow-hidden", view: <BoardFileView projectId={projectId} path={path} /> };
  if (isImageFile) return { className: "overflow-hidden bg-sidebar", view: <ImageFileView projectId={projectId} path={path} /> };
  return null;
}

export function BinaryFileNotice({ path }: Readonly<{ path: string }>) {
  const { t } = useTranslation(["editor"]);
  return (
    <div
      data-testid="binary-file-notice"
      className="flex flex-1 flex-col items-center justify-center text-center text-muted-foreground"
    >
      <FileText className="mb-3 size-10 opacity-30" />
      <p className="text-sm">{basename(path)}</p>
      <p className="text-xs">{t(($) => $.editor.shell.binaryFile)}</p>
    </div>
  );
}
