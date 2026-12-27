import { Suspense } from "react";
import { lazy } from "@/lib/preloadable";
import App from "./App";
import { Contained } from "@/components/Contained";
import { IndexKeeper } from "@/components/editor/IndexKeeper";
import { ZoteroKeeper } from "@/components/zotero/ZoteroKeeper";
import { ThemeProvider } from "@/lib/theme";
import { QueryClientProvider } from "@tanstack/react-query";
import { appQueryClient } from "@/lib/query";
import { Toaster } from "@/components/ui/sonner";
import { Announcer } from "@/components/ui/announcer";
import { ConfirmHost } from "@/components/ui/confirm-host";
import { loadNamespace } from "@/i18n";
import { useTypstMigrationStore } from "@/store/typst-migration";
import { useRenameStore } from "@/store/rename";
import { useFileRenameStore } from "@/store/file-rename";
import { useBuildRecipesStore } from "@/store/build-recipes";
import { useReplaceInProject } from "@/store/replace-in-project";
import { useLegacyFilesStore } from "@/store/legacy-files";
import { useCitationStore } from "@/store/citation";
import { useZoteroDialogStore } from "@/store/zotero-dialogs";
import { useTableImportStore } from "@/store/table-import";
import { useChapterImportStore } from "@/store/chapter-import";
import { useStyleRuleDialogStore } from "@/store/style-rule-dialog";
import { useFigureDialogStore } from "@/store/figure-dialog";
import { useFormImagePickerStore } from "@/store/form-image-picker";
import { useSaveSnippetDialog } from "@/features/snippets/save-dialog";
import { useTypstDocumentPanelStore } from "@/store/typst-document-panels";
import { OpeningIndicator } from "@/components/ui/opening-indicator";
import { mountOnFirstOpen } from "@/lib/mount-on-first-open";
import { StoredAppTypography } from "@/lib/app-typography";
import { AppZoom } from "@/lib/app-zoom";
import { AppIcon } from "@/lib/app-icon";
import { AppAppearance } from "@/lib/app-appearance";
import { AdminConsoleSlot } from "@/components/collab/CollabSlots";

export type WindowView = "main" | "update" | "preview" | "present" | "presenter" | "admin" | "capture" | "log";

const queryClient = appQueryClient();

const DevContextMenu = import.meta.env.DEV
  ? lazy(() => import("@/components/layout/DevContextMenu").then((module) => ({ default: module.DevContextMenu })))
  : null;
const UpdateWindow = lazy(() =>
  import("@/components/layout/UpdateWindow").then((module) => ({ default: module.UpdateWindow })),
);
const QuickCaptureWindow = lazy(() =>
  Promise.all([import("@/components/notes/QuickCaptureWindow"), loadNamespace("notes"), loadNamespace("editor")]).then(([module]) => ({
    default: module.QuickCaptureWindow,
  })),
);
const PreviewWindow = lazy(() =>
  import("@/components/preview/PreviewWindow").then((module) => ({ default: module.PreviewWindow })),
);
const RenameDialog = mountOnFirstOpen(
  lazy(() =>
    import("@/components/layout/RenameDialog").then((module) => ({ default: module.RenameDialog })), { warm: true }),
  () => useRenameStore((state) => state.sym !== null),
  () => useRenameStore.getState().close(),
  { loading: <OpeningIndicator surface="renameSymbol" /> },
);
const FileRenameDialog = mountOnFirstOpen(
  lazy(() =>
    import("@/components/layout/FileRenameDialog").then((module) => ({ default: module.FileRenameDialog })), { warm: true }),
  () => useFileRenameStore((state) => state.target !== null),
  () => useFileRenameStore.getState().close(),
  { loading: <OpeningIndicator surface="renameFile" /> },
);
const LegacyFilesDialog = mountOnFirstOpen(
  lazy(() =>
    import("@/components/files/LegacyFilesDialog").then((module) => ({ default: module.LegacyFilesDialog })), { warm: true }),
  () => useLegacyFilesStore((state) => state.request !== null),
  () => useLegacyFilesStore.getState().close(),
  { loading: <OpeningIndicator surface="renameFile" /> },
);
const BuildRecipesDialog = mountOnFirstOpen(
  lazy(() =>
    import("@/components/layout/BuildRecipesDialog").then((module) => ({ default: module.BuildRecipesDialog })), { warm: true }),
  () => useBuildRecipesStore((state) => state.projectId !== null),
  () => useBuildRecipesStore.getState().close(),
  { loading: <OpeningIndicator surface="buildRecipes" /> },
);
const ReplaceInProjectDialog = mountOnFirstOpen(
  lazy(() =>
    import("@/components/layout/ReplaceInProjectDialog").then((module) => ({ default: module.ReplaceInProjectDialog })), { warm: true }),
  () => useReplaceInProject((state) => state.request !== null),
  () => useReplaceInProject.getState().close(),
  { loading: <OpeningIndicator surface="replaceInProject" /> },
);
const FileReferencesDialog = lazy(() =>
  import("@/components/files/FileReferencesDialog").then((module) => ({ default: module.FileReferencesDialog })), { warm: true });
const AddCitationDialog = mountOnFirstOpen(
  lazy(() =>
    import("@/components/layout/AddCitationDialog").then((module) => ({ default: module.AddCitationDialog })), { warm: true }),
  () => useCitationStore((state) => state.open),
  () => useCitationStore.getState().setOpen(false),
  { loading: <OpeningIndicator surface="addCitation" /> },
);
const ZoteroDialogs = mountOnFirstOpen(
  lazy(() =>
    import("@/components/zotero/ZoteroDialogs").then((module) => ({ default: module.ZoteroDialogs })), { warm: true }),
  () =>
    useZoteroDialogStore(
      (state) =>
        state.bulk !== null ||
        state.bibliographyChoice !== null ||
        state.handEdits !== null ||
        state.handList !== null,
    ),
  () => {
    const zotero = useZoteroDialogStore.getState();
    zotero.bibliographyChoice?.resolve(null);
    zotero.handEdits?.resolve(false);
    zotero.handList?.resolve(false);
    zotero.closeBulk();
  },
  { loading: <OpeningIndicator surface="zotero" /> },
);
const TableImportDialog = mountOnFirstOpen(
  lazy(() =>
    import("@/components/editor/TableImportDialog").then((module) => ({ default: module.TableImportDialog })), { warm: true }),
  () => useTableImportStore((state) => state.open),
  () => useTableImportStore.getState().setOpen(false),
  { loading: <OpeningIndicator surface="tableImport" /> },
);
const ChapterImportDialog = mountOnFirstOpen(
  lazy(() =>
    import("@/components/editor/ChapterImportDialog").then((module) => ({ default: module.ChapterImportDialog })), { warm: true }),
  () => useChapterImportStore((state) => state.open),
  () => useChapterImportStore.getState().setOpen(false),
  { loading: <OpeningIndicator surface="chapterImport" /> },
);
const StyleRuleDialog = mountOnFirstOpen(
  lazy(() =>
    import("@/components/preflight/StyleRuleDialog").then((module) => ({ default: module.StyleRuleDialog })), { warm: true }),
  () => useStyleRuleDialogStore((state) => state.open),
  () => useStyleRuleDialogStore.getState().setOpen(false),
  { loading: <OpeningIndicator surface="styleRule" /> },
);
const FigureDialog = mountOnFirstOpen(
  lazy(() =>
    import("@/components/editor/FigureDialog").then((module) => ({ default: module.FigureDialog })), { warm: true }),
  () => useFigureDialogStore((state) => state.open),
  () => useFigureDialogStore.getState().setOpen(false),
  { loading: <OpeningIndicator surface="figure" /> },
);
const FormImageDialog = mountOnFirstOpen(
  lazy(() =>
    import("@/components/editor/FormImageDialog").then((module) => ({ default: module.FormImageDialog }))),
  () => useFormImagePickerStore((state) => state.request !== null),
  () => useFormImagePickerStore.getState().finish([]),
  { loading: <OpeningIndicator surface="figure" /> },
);
const SaveSnippetDialog = mountOnFirstOpen(
  lazy(() =>
    Promise.all([import("@/features/snippets/SaveSnippetDialog"), loadNamespace("automation")]).then(([module]) => ({ default: module.SaveSnippetDialog }))),
  () => useSaveSnippetDialog((state) => state.selection !== null),
  () => useSaveSnippetDialog.getState().close(),
  { loading: <OpeningIndicator surface="saveSnippet" /> },
);
const LogWindow = lazy(() => import("@/features/logs/LogWindow").then((module) => ({ default: module.LogWindow })));
const PresentationWindow = lazy(() =>
  import("@/components/presentation/PresentationWindow").then((module) => ({ default: module.PresentationWindow })),
);
const PresenterWindow = lazy(() =>
  import("@/components/presentation/PresenterWindow").then((module) => ({ default: module.PresenterWindow })),
);
const TypstMigrationDialog = lazy(() =>
  import("@/components/migration/TypstMigrationDialog").then((module) => ({ default: module.TypstMigrationDialog })),
);

function TypstMigrationHost() {
  const open = useTypstMigrationStore((state) => state.open);
  if (!open) return null;
  return (
    <Contained resetKey={open} close={() => useTypstMigrationStore.getState().close()}>
      <Suspense fallback={null}>
        <TypstMigrationDialog />
      </Suspense>
    </Contained>
  );
}
const TypstDocumentPanels = mountOnFirstOpen(
  lazy(() =>
    import("@/components/editor/TypstDocumentPanels").then((module) => ({ default: module.TypstDocumentPanels })),
  ),
  () => useTypstDocumentPanelStore((state) => state.panel !== null),
  () => useTypstDocumentPanelStore.getState().closePanel(),
);

export function WindowContent({ view }: Readonly<{ view: WindowView }>) {
  if (view === "update") {
    return (
      <ThemeProvider>
        <StoredAppTypography />
        <AppZoom />
        <Suspense fallback={null}>
          <UpdateWindow />
        </Suspense>
      </ThemeProvider>
    );
  }
  if (view === "preview") {
    return (
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <StoredAppTypography />
          <AppZoom />
          <AppAppearance />
          <Suspense fallback={null}>
            <PreviewWindow />
          </Suspense>
          <Toaster />
          <Announcer />
          <ConfirmHost />
        </ThemeProvider>
      </QueryClientProvider>
    );
  }
  if (view === "present" || view === "presenter") {
    return (
      <ThemeProvider>
        <StoredAppTypography />
        <AppZoom />
        <Suspense fallback={null}>
          {view === "present" ? <PresentationWindow /> : <PresenterWindow />}
        </Suspense>
      </ThemeProvider>
    );
  }
  if (view === "capture") {
    return (
      <ThemeProvider>
        <StoredAppTypography />
        <AppZoom />
        <Suspense fallback={null}>
          <QuickCaptureWindow />
        </Suspense>
        <Announcer />
      </ThemeProvider>
    );
  }
  if (view === "log") {
    return (
      <ThemeProvider>
        <StoredAppTypography />
        <AppZoom />
        <Suspense fallback={null}>
          <LogWindow />
        </Suspense>
      </ThemeProvider>
    );
  }
  if (view === "admin") {
    return (
      <ThemeProvider>
        <StoredAppTypography />
        <AppZoom />
        <AdminConsoleSlot />
      </ThemeProvider>
    );
  }
  return (
    <QueryClientProvider client={queryClient}>
      <AppZoom />
      <AppIcon />
      <App />
      <Contained>
        <Toaster />
      </Contained>
      <Announcer />
      <ConfirmHost />
      {DevContextMenu && (
        <Contained>
          <Suspense fallback={null}>
            <DevContextMenu />
          </Suspense>
        </Contained>
      )}
      <Contained>
        <IndexKeeper />
      </Contained>
      <Contained>
        <ZoteroKeeper />
      </Contained>
      <RenameDialog />
      <FileRenameDialog />
      <LegacyFilesDialog />
      <BuildRecipesDialog />
      <ReplaceInProjectDialog />
      <Contained>
        <Suspense fallback={null}>
          <FileReferencesDialog />
        </Suspense>
      </Contained>
      <AddCitationDialog />
      <ZoteroDialogs />
      <TableImportDialog />
      <ChapterImportDialog />
      <StyleRuleDialog />
      <FigureDialog />
      <FormImageDialog />
      <SaveSnippetDialog />
      <TypstMigrationHost />
      <TypstDocumentPanels />
    </QueryClientProvider>
  );
}
