import { dockPreview } from "@/lib/compile-preview";
import { type ComponentType, type ReactNode, Suspense, type SVGProps, useEffect, useRef, useState } from "react";
import { lazy } from "@/lib/preloadable";
import { Trans, useTranslation } from "react-i18next";
import {
  AlertTriangle,
  BookOpen,
  Check,
  Columns2,
  ChevronRight,
  Download,
  FileText,
  Focus,
  GitFork,
  History,
  Presentation,
  LayoutGrid,
  PencilLine,
  RefreshCw,
  RotateCcw,
  LayoutTemplate,
  ImageDown,
  Save,
  Settings2,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { SlidingHighlight } from "@/components/ui/sliding-highlight";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuItemText,
  DropdownMenuPortal,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { LAYOUT_PRESET_ICONS, SavedLayoutIcon } from "@/components/icons/LayoutPresetIcons";
import { KbdShortcut } from "@/components/ui/kbd";
import { ModalShell } from "@/components/ui/modal-shell";
import { useDismiss } from "@/components/ui/use-dismiss";
import { useInitialFocus } from "@/components/ui/use-initial-focus";
import { CompileControls } from "@/components/layout/CompileControls";
import {
  SidebarCollapseToggle,
  WorkspaceDockControls,
} from "@/components/layout/WorkspaceControls";
import { HomeBrandButton } from "@/components/layout/HomeBrandButton";
import { WindowControls } from "@/components/layout/WindowControls";
import { ToolbarAction } from "@/components/layout/ToolbarAction";
import { CollabShareSlot, CollabToolbarSlot, ShareDialogHost } from "@/components/collab/CollabSlots";
import "./top-toolbar.css";
import { engineErrorMessage, useFilesStore } from "@/store/files";
import { useCompileStore } from "@/store/compile";
import { useProjectColorsStore } from "@/store/project-colors";
import { useSaveAsTemplateStore } from "@/store/save-as-template";
import { DEFAULT_BOOK_COLOR } from "@/components/library/Book";
import { useSettingsStore, type LayoutPreset, type ViewMode } from "@/store/settings";
import { isDefaultPaneLayout, resetPaneLayout, usePaneLayoutStore, withLiveSizes } from "@/store/pane-layout";
import {
  SAVED_LAYOUT_LIMIT,
  savedLayoutLikeCurrent,
  savedLayoutNamed,
  savedLayoutSameAs,
  savedLayoutShown,
  useSavedLayoutsStore,
  type SavedLayout,
} from "@/store/saved-layouts";
import { confirmAction } from "@/store/confirm-dialog";
import { useShortcutKey } from "@/store/shortcuts";
import { ariaKeyShortcuts } from "@/lib/keyboard";
import { enterZenMode } from "@/lib/zen-mode";
import { notebookOutput } from "@/lib/notebook-engines";
import {
  exportCurrentDocument,
  exportCurrentImagePng,
  exportCurrentPagePng,
  exportCurrentPdf,
  type DocumentExportFormat,
} from "@/features/export";
import { openTypstExport } from "@/components/typst-export/open";
import { exportRoutesFor } from "@oleafly/conversion-registry";
import {
  duplicateProject,
} from "@/lib/tauri";
import { resolveEffectiveMainDoc } from "@/lib/tex-root";
import type { FormattingProfile } from "@/lib/document-engine";
import { useFullscreen } from "@/lib/use-fullscreen";
import { logError } from "@/lib/log";
import { notifyError } from "@/lib/toast";
import { decodeAppError } from "@/lib/app-error";
import { cn, isMac } from "@/lib/utils";
import { TOOLBAR_OVERFLOW, useToolbarLayout } from "@/lib/use-toolbar-layout";
import { E2E_HOOKS } from "@/lib/e2e-flags";
import { i18n } from "@/i18n";
import { Spinner } from "@/components/ui/spinner";
import { FileTypeIcon, fileTypeIconKind } from "@/components/icons/FileTypeIcon";
import { useAssistantBesideSidebar } from "@/components/ai/tabs/beside-sidebar";

const OverleafSyncButton = lazy(() =>
  import("@/components/layout/overleaf-sync/OverleafSyncButton").then((module) => ({
    default: module.OverleafSyncButton,
  })),
);

type DocFormat = DocumentExportFormat;

function formatForTarget(target: string): DocFormat {
  switch (target) {
    case "markdown":
      return "md";
    case "latex":
      return "tex";
    case "typst":
      return "typst";
    case "docx":
      return "docx";
    case "html":
      return "html";
    default:
      return "docx";
  }
}

type ExportKind = "presentation" | "book" | "doc" | "classless";

function classifyDoc(source: string, profile: FormattingProfile): ExportKind {
  if (profile !== "latex") return "classless";
  if (/\\documentclass(\[[^\]]*\])?\{\s*beamer\s*\}/.test(source)) return "presentation";
  if (/\\documentclass(\[[^\]]*\])?\{\s*(book|report|memoir|scrbook|scrreprt)\s*\}/.test(source))
    return "book";
  return "doc";
}

const offersSlides = (kind: ExportKind) => kind === "presentation" || kind === "classless";
const offersEpub = (kind: ExportKind) => kind === "book" || kind === "classless";

export const LAYOUT_OPTIONS: { preset: LayoutPreset; label: string; icon: ComponentType<SVGProps<SVGSVGElement>> }[] = [
  {
    preset: "editor-preview-ai",
    get label() {
      return i18n.t(($) => $.shell.toolbar.layouts.editorPreviewAi);
    },
    icon: LAYOUT_PRESET_ICONS["editor-preview-ai"],
  },
  {
    preset: "editor-preview",
    get label() {
      return i18n.t(($) => $.shell.toolbar.layouts.editorPreview);
    },
    icon: LAYOUT_PRESET_ICONS["editor-preview"],
  },
  {
    preset: "editor-ai",
    get label() {
      return i18n.t(($) => $.shell.toolbar.layouts.editorAi);
    },
    icon: LAYOUT_PRESET_ICONS["editor-ai"],
  },
  {
    preset: "preview-ai",
    get label() {
      return i18n.t(($) => $.shell.toolbar.layouts.previewAi);
    },
    icon: LAYOUT_PRESET_ICONS["preview-ai"],
  },
  {
    preset: "editor-only",
    get label() {
      return i18n.t(($) => $.shell.toolbar.layouts.editorOnly);
    },
    icon: LAYOUT_PRESET_ICONS["editor-only"],
  },
  {
    preset: "preview-only",
    get label() {
      return i18n.t(($) => $.shell.toolbar.layouts.previewOnly);
    },
    icon: LAYOUT_PRESET_ICONS["preview-only"],
  },
  {
    preset: "ai-only",
    get label() {
      return i18n.t(($) => $.shell.toolbar.layouts.aiOnly);
    },
    icon: LAYOUT_PRESET_ICONS["ai-only"],
  },
];

const VIEW_OPTIONS: { mode: ViewMode; label: string; icon: typeof Columns2 }[] = [
  {
    mode: "editor",
    get label() {
      return i18n.t(($) => $.shell.toolbar.views.editor);
    },
    icon: SquarePen,
  },
  {
    mode: "split",
    get label() {
      return i18n.t(($) => $.shell.toolbar.views.split);
    },
    icon: Columns2,
  },
  {
    mode: "pdf",
    get label() {
      return i18n.t(($) => $.shell.toolbar.views.pdf);
    },
    icon: FileText,
  },
];

function activeLayoutPreset(
  viewMode: ViewMode,
  assistantOpen: boolean,
  workspaceHidden: boolean,
): LayoutPreset | null {
  if (workspaceHidden) return assistantOpen ? "ai-only" : null;
  if (viewMode === "split") return assistantOpen ? "editor-preview-ai" : "editor-preview";
  if (viewMode === "editor") return assistantOpen ? "editor-ai" : "editor-only";
  if (viewMode === "pdf") return assistantOpen ? "preview-ai" : "preview-only";
  return null;
}

function ZenModeMenuItem() {
  const { t } = useTranslation(["shell"]);
  const keys = useShortcutKey("toggleZenMode");
  return (
    <DropdownMenuItem
      data-testid="layout-zen-mode"
      aria-keyshortcuts={ariaKeyShortcuts(keys)}
      onSelect={() => enterZenMode()}
    >
      <Focus className="size-4 text-muted-foreground" />
      <span className="flex-1 whitespace-nowrap">{t(($) => $.shell.toolbar.layouts.zenMode)}</span>
      <KbdShortcut
        aria-hidden
        data-testid="layout-zen-mode-keys"
        keys={keys}
        size="sm"
        className="ml-auto gap-0.5 pl-3"
        kbdClassName="rounded-[3px] px-0.5"
      />
    </DropdownMenuItem>
  );
}

function NameDialog({
  open,
  titleId,
  title,
  description,
  value,
  onChange,
  onSubmit,
  onClose,
  closeLabel,
  placeholder,
  submitLabel,
  submitIcon,
  busy = false,
  error,
}: Readonly<{
  open: boolean;
  titleId: string;
  title: string;
  description?: ReactNode;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onClose: () => void;
  closeLabel: string;
  placeholder: string;
  submitLabel: string;
  submitIcon: ReactNode;
  busy?: boolean;
  error?: string | null;
}>) {
  return (
    <ModalShell open={open} onClose={onClose} closeLabel={closeLabel} width="md" labelledBy={titleId} className="p-5">
      <div className="mb-4 flex items-center justify-between">
        <h2 id={titleId} className="text-base font-semibold">
          {title}
        </h2>
        <TooltipIconButton label={closeLabel} onClick={onClose}>
          <X className="size-4" />
        </TooltipIconButton>
      </div>
      {description && <p className="mb-3 text-xs text-muted-foreground">{description}</p>}
      <div className="flex items-center gap-2">
        <Input
          data-modal-initial-focus
          aria-label={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !busy) onSubmit(); }}
          placeholder={placeholder}
          className="flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm"
        />
        <Button onClick={onSubmit} disabled={busy}>
          {busy ? <Spinner /> : submitIcon}
          {submitLabel}
        </Button>
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
    </ModalShell>
  );
}

function duplicateMessage(name: string): string {
  return i18n.t(($) => $.shell.toolbar.savedLayouts.duplicate, { name });
}

function SavedLayoutNameDialog() {
  const { t } = useTranslation(["shell"]);
  const naming = useSavedLayoutsStore((s) => s.naming);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!naming) return;
    setName(naming.id ? (useSavedLayoutsStore.getState().layouts.find((l) => l.id === naming.id)?.name ?? "") : "");
    const same = naming.id ? undefined : savedLayoutLikeCurrent();
    setError(same ? duplicateMessage(same.name) : null);
  }, [naming]);
  const close = () => useSavedLayoutsStore.getState().stopNaming();
  const submit = async () => {
    const trimmed = name.trim();
    if (!naming || !trimmed) return;
    const same = naming.id ? undefined : savedLayoutLikeCurrent();
    if (same) {
      setError(duplicateMessage(same.name));
      return;
    }
    const clash = savedLayoutNamed(trimmed, naming.id);
    if (
      clash &&
      !(await confirmAction({
        message: t(($) => $.shell.toolbar.savedLayouts.replaceConfirm, { name: clash.name }),
        confirmLabel: t(($) => $.shell.toolbar.savedLayouts.replace),
        destructive: true,
      }))
    ) {
      return;
    }
    const store = useSavedLayoutsStore.getState();
    if (naming.id) {
      store.rename(naming.id, trimmed);
      close();
      return;
    }
    const outcome = store.save(trimmed);
    if (outcome.saved) close();
    else if (outcome.reason === "duplicate") setError(duplicateMessage(outcome.name));
    else setError(t(($) => $.shell.toolbar.savedLayouts.limit, { count: SAVED_LAYOUT_LIMIT }));
  };
  return (
    <NameDialog
      open={naming !== null}
      titleId="saved-layout-name-title"
      title={naming?.id ? t(($) => $.shell.toolbar.savedLayouts.renameTitle) : t(($) => $.shell.toolbar.savedLayouts.saveTitle)}
      value={name}
      onChange={setName}
      onSubmit={() => void submit()}
      onClose={close}
      closeLabel={t(($) => $.shell.toolbar.savedLayouts.close)}
      placeholder={t(($) => $.shell.toolbar.savedLayouts.name)}
      submitLabel={naming?.id ? t(($) => $.shell.toolbar.savedLayouts.rename) : t(($) => $.shell.toolbar.savedLayouts.saveButton)}
      submitIcon={naming?.id ? <PencilLine className="size-4" /> : <Save className="size-4" />}
      error={error}
    />
  );
}

async function deleteSavedLayout(layout: SavedLayout) {
  const confirmed = await confirmAction({
    message: i18n.t(($) => $.shell.toolbar.savedLayouts.deleteConfirm, { name: layout.name }),
    confirmLabel: i18n.t(($) => $.shell.toolbar.savedLayouts.delete),
    destructive: true,
  });
  if (confirmed) useSavedLayoutsStore.getState().remove(layout.id);
}

function SavedLayoutActions({ layout, unchanged }: Readonly<{ layout: SavedLayout; unchanged: boolean }>) {
  const { t } = useTranslation(["shell"]);
  const store = useSavedLayoutsStore.getState();
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger data-testid="layout-manage-item">
        <SavedLayoutIcon tree={layout.tree} flags={layout.flags} className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{layout.name}</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent className="w-60">
          <DropdownMenuItem onSelect={() => store.startNaming(layout.id)}>
            <PencilLine className="size-4 text-muted-foreground" />
            {t(($) => $.shell.toolbar.savedLayouts.rename)}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={unchanged} onSelect={() => store.update(layout.id)}>
            <RefreshCw className="size-4 text-muted-foreground" />
            {t(($) => $.shell.toolbar.savedLayouts.replaceWithCurrent)}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void deleteSavedLayout(layout)}>
            <Trash2 className="size-4 text-muted-foreground" />
            {t(($) => $.shell.toolbar.savedLayouts.delete)}
          </DropdownMenuItem>
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  );
}

function SavedLayoutMenuItems() {
  const { t } = useTranslation(["shell"]);
  const layouts = useSavedLayoutsStore((s) => s.layouts);
  const activeId = useSavedLayoutsStore((s) => s.activeId);
  const layout = usePaneLayoutStore((s) => s.layout);
  const viewMode = useSettingsStore((s) => s.viewMode);
  const showTree = useSettingsStore((s) => s.showTree);
  const assistantOpen = useSettingsStore((s) => s.assistantOpen);
  const workspaceHidden = useSettingsStore((s) => s.workspaceHidden);
  const terminalOpen = useSettingsStore((s) => s.terminalOpen);
  const flags = { viewMode, showTree, assistantOpen, workspaceHidden, terminalOpen };
  const tree = withLiveSizes(layout);
  const shown = savedLayoutShown(layouts, activeId, tree, flags);
  const same = savedLayoutSameAs(layouts, tree, flags);
  const store = useSavedLayoutsStore.getState();
  return (
    <>
      <DropdownMenuSeparator />
      {layouts.map((layout) => (
        <DropdownMenuItem key={layout.id} data-testid="saved-layout" onSelect={() => store.apply(layout.id)}>
          <SavedLayoutIcon tree={layout.tree} flags={layout.flags} className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{layout.name}</span>
          {layout === shown && <Check className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />}
        </DropdownMenuItem>
      ))}
      <DropdownMenuItem data-testid="layout-save" disabled={same !== undefined} onSelect={() => store.startNaming(null)}>
        <Save className="size-4 shrink-0 text-muted-foreground" />
        <DropdownMenuItemText
          label={t(($) => $.shell.toolbar.savedLayouts.save)}
          detail={same && t(($) => $.shell.toolbar.savedLayouts.savedAs, { name: same.name })}
        />
      </DropdownMenuItem>
      {layouts.length > 0 && (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger data-testid="layout-manage">
            <Settings2 className="size-4 text-muted-foreground" />
            {t(($) => $.shell.toolbar.savedLayouts.manage)}
          </DropdownMenuSubTrigger>
          <DropdownMenuPortal>
            <DropdownMenuSubContent className="w-56">
              {layouts.map((layout) => (
                <SavedLayoutActions key={layout.id} layout={layout} unchanged={layout === same} />
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuPortal>
        </DropdownMenuSub>
      )}
    </>
  );
}

export function ProjectHistoryActions() {
  const { t } = useTranslation(["shell"]);
  const openVersioning = useSettingsStore((state) => state.openVersioning);

  return (
    <Tooltip label={t(($) => $.shell.toolbar.versioning)}>
      <Button
        variant="ghost"
        size="icon"
        aria-label={t(($) => $.shell.toolbar.versioning)}
        className="size-7 text-muted-foreground hover:text-foreground"
        onClick={() => openVersioning()}
      >
        <History className="size-4" />
      </Button>
    </Tooltip>
  );
}

function ViewModeSwitch({
  viewMode,
  setViewMode,
}: Readonly<{
  viewMode: ViewMode;
  setViewMode: (v: ViewMode) => void;
}>) {
  useTranslation();
  const togglePreviewKey = useShortcutKey("togglePreview");
  const toggleTarget: ViewMode = viewMode === "editor" ? "split" : "editor";
  return (
    <div className="relative isolate flex items-center rounded-md border border-border bg-muted/40 p-0.5">
      <SlidingHighlight className="rounded bg-primary/10" />
      {VIEW_OPTIONS.map(({ mode, label, icon: Icon }) => {
        const active = viewMode === mode;
        const keys = mode === toggleTarget ? togglePreviewKey : undefined;
        return (
          <Tooltip key={mode} label={label} keys={keys} side="bottom">
            <button
              type="button"
              aria-label={label}
              aria-keyshortcuts={ariaKeyShortcuts(keys)}
              aria-pressed={active}
              onClick={() => setViewMode(mode)}
              className={cn(
                "flex size-7 items-center justify-center rounded transition-colors",
                active
                  ? "text-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              <Icon className="size-4" aria-hidden />
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}

export function TopToolbar() {
  const { t } = useTranslation(["common", "shell", "library"]);
  const projectName = useFilesStore((s) => s.projectName);
  const projectId = useFilesStore((s) => s.projectId);
  const projects = useFilesStore((s) => s.projects);
  const projectColors = useProjectColorsStore((s) => s.colors);
  const currentProject = projects.find((p) => p.id === projectId);
  const coverColor =
    (projectId ? projectColors[projectId] : undefined) ?? (currentProject?.color || DEFAULT_BOOK_COLOR);
  const projectKind = useFilesStore((s) => s.projectKind);
  const isSingleFigureProject = projectKind === "image" || projectKind === "diagram";
  const engine = useFilesStore((s) => s.engine);
  const engineError = useFilesStore((s) => s.engineError);
  const closeProject = useFilesStore((s) => s.closeProject);
  const refreshProjects = useFilesStore((s) => s.refreshProjects);
  const openProject = useFilesStore((s) => s.openProject);
  const renameProject = useFilesStore((s) => s.renameProject);
  const pdfBytes = useCompileStore((s) => s.pdfBytes);
  const pageExport = engine.id === "quarto" && notebookOutput(engine) === "html";
  const viewMode = useSettingsStore((s) => s.viewMode);
  const setViewMode = useSettingsStore((s) => s.setViewMode);
  const assistantOpen = useSettingsStore((s) => s.assistantOpen);
  const workspaceHidden = useSettingsStore((s) => s.workspaceHidden);
  const assistantHasSidebarToggle = useAssistantBesideSidebar();
  const setLayoutPreset = useSettingsStore((s) => s.setLayoutPreset);
  const paneLayoutMoved = usePaneLayoutStore((s) => !isDefaultPaneLayout(s.layout));
  const fullscreen = useFullscreen();

  const toolbarRef = useRef<HTMLElement>(null);
  const toolbarLayout = useToolbarLayout(toolbarRef);
  const hideFork = toolbarLayout.overflow >= TOOLBAR_OVERFLOW.fork;
  const hideLayout = toolbarLayout.overflow >= TOOLBAR_OVERFLOW.layout;
  const hideHistory = toolbarLayout.overflow >= TOOLBAR_OVERFLOW.history;
  const hideExport = toolbarLayout.overflow >= TOOLBAR_OVERFLOW.export;

  const [forkOpen, setForkOpen] = useState(false);
  const [forkName, setForkName] = useState("");
  const [forkBusy, setForkBusy] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const titleEditRef = useRef<HTMLSpanElement>(null);
  const titleInputRef = useInitialFocus<HTMLInputElement>(editingTitle);
  const closeFork = () => setForkOpen(false);

  useDismiss(editingTitle, [titleEditRef], () => setEditingTitle(false), {
    pointerEvent: "mousedown",
  });

  const startEditTitle = () => {
    setTitleDraft(projectName || "");
    setEditingTitle(true);
  };
  const commitTitle = async () => {
    const name = titleDraft.trim();
    setEditingTitle(false);
    if (!name || name === projectName) return;
    const before = useFilesStore.getState();
    try {
      await renameProject(name);
    } catch (e) {
      const after = useFilesStore.getState();
      if (after.projectId === before.projectId && after.projectName !== before.projectName) {
        void logError("refresh projects after rename", e);
        return;
      }
      notifyError(
        "rename project",
        e,
        decodeAppError(e) ? undefined : i18n.t(($) => $.shell.toolbar.renameFailed),
      );
    }
  };
  const [dlOpen, setDlOpen] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);
  const [exportKind, setExportKind] = useState<ExportKind>("doc");

  const prepareExportMenu = () => {
    const f = useFilesStore.getState();
    const src = f.files[resolveEffectiveMainDoc().mainDoc]?.content ?? "";
    setExportKind(classifyDoc(src, f.engine.capabilities.formatting_profile));
  };
  const setExportMenuOpen = (open: boolean) => {
    if (open && exporting) return;
    if (open) prepareExportMenu();
    setDlOpen(open);
  };
  const exportBusyRef = useRef(false);
  const doExportFormat = async (format: DocFormat | "zip") => {
    if (exportBusyRef.current) return;
    exportBusyRef.current = true;
    setDlOpen(false);
    setExporting(format);
    try {
      await exportCurrentDocument(format);
    } finally {
      exportBusyRef.current = false;
      setExporting(null);
    }
  };
  const doDownloadZip = () => doExportFormat("zip");

  const doDownloadPdf = async () => {
    if (pageExport) return doExportFormat("pdf");
    setDlOpen(false);
    await exportCurrentPdf();
  };

  const doExportPng = async () => {
    setDlOpen(false);
    await (pageExport ? exportCurrentPagePng() : exportCurrentImagePng());
  };

  const submitFork = async () => {
    if (!projectId) return;
    const n = forkName.trim() || `${projectName || "project"} (copy)`;
    setForkBusy(true);
    try {
      const newId = await duplicateProject(projectId, n);
      await refreshProjects().catch((error: unknown) => {
        void logError("refresh projects after fork", error);
      });
      setForkOpen(false);
      setForkName("");
      void openProject(newId);
    } catch (e) {
      notifyError(
        "fork project",
        e,
        decodeAppError(e) ? undefined : i18n.t(($) => $.shell.toolbar.forkFailed),
      );
    } finally {
      setForkBusy(false);
    }
  };

  useEffect(() => { if (hideExport) setDlOpen(false); }, [hideExport]);

  const layoutMenuItems = (
    <>
      {LAYOUT_OPTIONS.map(({ preset, label, icon: Icon }) => (
        <DropdownMenuItem key={preset} onSelect={() => setLayoutPreset(preset)}>
          <Icon className="size-4 text-muted-foreground" />
          <span className="flex-1">{label}</span>
          {activeLayoutPreset(viewMode, assistantOpen, workspaceHidden) === preset &&
            <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" />}
        </DropdownMenuItem>
      ))}
      <SavedLayoutMenuItems />
      <DropdownMenuSeparator />
      <ZenModeMenuItem />
      {paneLayoutMoved && (
        <Tooltip label={t(($) => $.shell.toolbar.resetPaneLayoutHint)} side="left" wide className="flex">
          <DropdownMenuItem data-testid="layout-reset-pane-layout" className="flex-1" onSelect={() => resetPaneLayout()}>
            <RotateCcw className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{t(($) => $.shell.toolbar.resetPaneLayout)}</span>
          </DropdownMenuItem>
        </Tooltip>
      )}
    </>
  );

  const layoutControl = (
    <ToolbarAction name="layout" order={TOOLBAR_OVERFLOW.layout} hidden={hideLayout}>
      <DropdownMenu key={hideLayout ? "overflow" : "direct"} submenuSide="left">
        <Tooltip label={t(($) => $.shell.toolbar.layout)}>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={t(($) => $.shell.toolbar.layout)}
              className="size-7 text-muted-foreground hover:text-foreground"><LayoutGrid className="size-4" /></Button>
          </DropdownMenuTrigger>
        </Tooltip>
        <DropdownMenuContent align="end" className="min-w-56 max-w-sm">{layoutMenuItems}</DropdownMenuContent>
      </DropdownMenu>
    </ToolbarAction>
  );

  const showForkDialog = () => {
    setForkName(`${projectName || "project"} (copy)`);
    setForkOpen(true);
  };

  const exportMenuItems = <>
    <DropdownMenuItem onSelect={() => void doDownloadZip()}>
      <FileTypeIcon kind="zip" className="size-4 text-muted-foreground" />
      {t(($) => $.shell.toolbar.exportSourceZip)}
    </DropdownMenuItem>
    <DropdownMenuItem
      data-testid="export-save-as-template"
      disabled={!projectId}
      onSelect={() => {
        setDlOpen(false);
        if (projectId) useSaveAsTemplateStore.getState().openFor(projectId, projectName || "");
      }}
    >
      <LayoutTemplate className="size-4 text-muted-foreground" />
      {t(($) => $.library.customTemplates.saveAsTemplate)}
    </DropdownMenuItem>
    {engine.capabilities.produces_pdf && <DropdownMenuItem onSelect={() => void doDownloadPdf()} disabled={!pdfBytes && !pageExport}>
      <FileTypeIcon kind="pdf" className="size-4 text-muted-foreground" />
      {isSingleFigureProject
        ? t(($) => $.shell.toolbar.exportPdfVector)
        : t(($) => $.shell.toolbar.exportPdf)}
    </DropdownMenuItem>}
    {isSingleFigureProject && (
      <DropdownMenuItem onSelect={() => void doExportPng()} disabled={!pdfBytes}>
        <FileTypeIcon kind="png" className="size-4 text-muted-foreground" />
        {t(($) => $.shell.toolbar.exportPngRaster)}
      </DropdownMenuItem>
    )}
    {!isSingleFigureProject && engine.capabilities.produces_pdf && (
      <DropdownMenuItem onSelect={() => void doExportPng()} disabled={!pdfBytes && !pageExport}>
        <FileTypeIcon kind="png" className="size-4 text-muted-foreground" />
        {t(($) => $.shell.toolbar.exportPagePng)}
      </DropdownMenuItem>
    )}
    {engine.id === "typst" && engine.typst_options && (
      <DropdownMenuItem
        data-testid="export-typst-native"
        onSelect={() => {
          setDlOpen(false);
          openTypstExport();
        }}
      >
        <ImageDown className="size-4 text-muted-foreground" />
        {t(($) => $.shell.typstExport.menuItem)}
      </DropdownMenuItem>
    )}
    {!pdfBytes && !pageExport && (
      <p className="px-2 py-1 pl-8 text-[0.625rem] text-muted-foreground">
        {isSingleFigureProject
          ? t(($) => $.shell.toolbar.compileFigureFirst)
          : t(($) => $.shell.toolbar.compilePdfFirst)}
      </p>
    )}
    {!isSingleFigureProject && engine.capabilities.conversion_exports.length > 0 && (
      <>
        <DropdownMenuSeparator />
        {exportRoutesFor(engine.id, engine.capabilities.conversion_exports)
          .filter((route) => route.target !== "pdf")
          .map((route) => (
            <DropdownMenuItem
              key={route.id}
              data-testid={`export-route-${route.id}`}
              onSelect={() => void doExportFormat(formatForTarget(route.target))}
            >
              <FileTypeIcon kind={fileTypeIconKind(route.target)} className="size-4 text-muted-foreground" />
              {t(($) => $.shell.toolbar.exportAs, { format: route.label })}
            </DropdownMenuItem>
          ))}
        {engine.capabilities.conversion_exports.includes("txt") && <DropdownMenuItem onSelect={() => void doExportFormat("txt")}>
          <FileTypeIcon kind="txt" className="size-4 text-muted-foreground" />
          {t(($) => $.shell.toolbar.exportTxt)}
        </DropdownMenuItem>}
      </>
    )}
    {offersSlides(exportKind) && engine.capabilities.conversion_exports.includes("pptx") && (
      <>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void doExportFormat("pptx")}>
          <Presentation className="size-4 text-muted-foreground" />
          {t(($) => $.shell.toolbar.exportPptx)}
        </DropdownMenuItem>
      </>
    )}
    {offersEpub(exportKind) && engine.capabilities.conversion_exports.includes("epub") && (
      <>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void doExportFormat("epub")}>
          <BookOpen className="size-4 text-muted-foreground" />
          {t(($) => $.shell.toolbar.exportEpub)}
        </DropdownMenuItem>
      </>
    )}
    {exporting && (
      <p className="px-2 py-1 text-[0.625rem] text-muted-foreground">
        {t(($) => $.shell.toolbar.exporting, { format: exporting })}
      </p>
    )}
  </>;

  return (
    <>
    <header
      ref={toolbarRef}
      data-toolbar-layout={toolbarLayout.overflow ? "compact" : "expanded"}
      data-toolbar-stacked={toolbarLayout.stacked || undefined}
      data-toolbar-spacing={toolbarLayout.roomy ? "roomy" : "compact"}
      data-tauri-drag-region
      data-tour="project-toolbar"
      {...(E2E_HOOKS
        ? { "data-e2e-project-id": projectId ?? undefined }
        : {})}
      className={cn(
        "relative z-20 grid min-h-12 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-2 border-b bg-background",
        toolbarLayout.stacked && "pb-1"
      )}
    >
      <div data-toolbar-part="leading" data-tauri-drag-region className={cn(
        "col-start-1 row-start-1 flex min-h-12 min-w-0 items-center gap-2",
        isMac && !fullscreen && "pl-[78px]",
        isMac && fullscreen && "pl-2",
      )}>
      <HomeBrandButton compact={toolbarLayout.compactBrand} className="shrink-0" onClick={() => void closeProject()} />
      <ChevronRight data-toolbar-part="breadcrumb" aria-hidden
        className={cn("size-4 shrink-0 text-muted-foreground/50", toolbarLayout.compactBrand && "invisible absolute")} />
      <div
        data-tauri-drag-region
        className="flex min-w-0 flex-1 items-center overflow-hidden"
      >
        {editingTitle ? (
          <span ref={titleEditRef} className="flex min-w-0 flex-1 items-center gap-1">
            <Input
              ref={titleInputRef}
              aria-label={t(($) => $.shell.toolbar.projectName)}
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void commitTitle();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setEditingTitle(false);
                }
              }}
              className="h-6 min-w-0 flex-1 rounded border bg-muted px-1.5 text-sm focus:border-primary"
            />
            <Tooltip label={t(($) => $.shell.toolbar.saveName)}>
              <button
                type="button"
                onClick={() => void commitTitle()}
                aria-label={t(($) => $.shell.toolbar.saveNameAriaLabel)}
                className="flex size-6 items-center justify-center rounded text-emerald-600 hover:bg-accent dark:text-emerald-400"
              >
                <Check className="size-3.5" />
              </button>
            </Tooltip>
            <Tooltip label={t(($) => $.shell.toolbar.cancelRename)}>
              <button
                type="button"
                onClick={() => setEditingTitle(false)}
                aria-label={t(($) => $.common.actions.cancel)}
                className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            </Tooltip>
          </span>
        ) : (
          <Tooltip
            label={projectName || t(($) => $.shell.toolbar.untitledProject)}
            side="bottom"
            className="min-w-0 max-w-full"
          >
            <button
                data-testid="project-title"
              type="button"
              onClick={startEditTitle}
              className={cn("flex max-w-full min-w-0 items-center gap-1.5 rounded py-0.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground", !toolbarLayout.compactBrand && "px-1")}
            >
              <span
                aria-hidden="true"
                className={cn("size-2 shrink-0 rounded-full", toolbarLayout.compactBrand && "hidden")}
                style={{ backgroundColor: coverColor }}
              />
              <span className="min-w-0 truncate">
                {projectName || t(($) => $.shell.toolbar.untitledProject)}
              </span>
            </button>
          </Tooltip>
        )}
      </div>
      <span data-toolbar-part="title-minimum" aria-hidden className="pointer-events-none invisible absolute w-[10ch] text-sm" />
      </div>
      {projectId && <div data-toolbar-part="views" data-testid="toolbar-views" className="col-start-2 row-start-1 shrink-0">
        <ViewModeSwitch viewMode={viewMode} setViewMode={(mode) => {
          if (mode === "pdf" || mode === "split") dockPreview();
          setViewMode(mode);
        }} />
      </div>}

      <div data-toolbar-part="trailing" data-tauri-drag-region
        className={cn(toolbarLayout.stacked ? "contents" : "col-start-3 row-start-1 flex shrink-0 items-center justify-self-end gap-1", isMac && "pr-3")}>
      <div data-toolbar-part="actions" data-tauri-drag-region
        className={cn("flex w-max shrink-0 items-center gap-1", toolbarLayout.stacked && "col-span-3 row-start-2 justify-self-end px-2")}>
        <CollabToolbarSlot />
        <div data-toolbar-item="compile" className="flex w-max shrink-0 items-center gap-1">
          <CompileControls iconOnly={toolbarLayout.iconOnly} />
        </div>
        {projectId ? (
          <Suspense fallback={null}>
            <OverleafSyncButton />
          </Suspense>
        ) : null}
        {engineError && <Tooltip label={engineErrorMessage(engineError)}>
          <span data-toolbar-item="engine-error" className="flex size-7 shrink-0 items-center justify-center text-destructive">
            <AlertTriangle className="size-4" /><span className="sr-only">{engineErrorMessage(engineError)}</span>
          </span>
        </Tooltip>}
        <ToolbarAction name="export" order={TOOLBAR_OVERFLOW.export} hidden={hideExport}>
        <DropdownMenu open={dlOpen} onOpenChange={setExportMenuOpen}>
          <Tooltip label={t(($) => $.shell.toolbar.export)}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-7 text-muted-foreground hover:text-foreground"
                aria-label={t(($) => $.shell.toolbar.export)}
              >
                <Download className="size-4" />
              </Button>
            </DropdownMenuTrigger>
          </Tooltip>
          <DropdownMenuContent align="end" className="w-60">{exportMenuItems}
          </DropdownMenuContent>
        </DropdownMenu>

        </ToolbarAction>
        <ToolbarAction name="fork" order={TOOLBAR_OVERFLOW.fork} hidden={hideFork}>
          <Tooltip label={t(($) => $.shell.toolbar.forkProject)}>
            <Button variant="ghost" size="icon" aria-label={t(($) => $.shell.toolbar.forkProject)}
              className="size-7 text-muted-foreground hover:text-foreground" onClick={showForkDialog} disabled={!projectId}>
              <GitFork className="size-4" />
            </Button>
          </Tooltip>
        </ToolbarAction>
        <ToolbarAction name="history" order={TOOLBAR_OVERFLOW.history} hidden={hideHistory}>
          <ProjectHistoryActions />
        </ToolbarAction>
        <CollabShareSlot />
        {workspaceHidden && !assistantHasSidebarToggle && <ToolbarAction name="sidebar"><SidebarCollapseToggle /></ToolbarAction>}
        <WorkspaceDockControls overflow={toolbarLayout.overflow} onFork={showForkDialog} layoutControl={layoutControl}>
          {hideExport && <DropdownMenuSub onOpenChange={(open) => { if (open) prepareExportMenu(); }}>
            <DropdownMenuSubTrigger><Download className="mr-2 size-4" />{t(($) => $.shell.toolbar.export)}</DropdownMenuSubTrigger>
            <DropdownMenuPortal><DropdownMenuSubContent className="w-60">{exportMenuItems}</DropdownMenuSubContent></DropdownMenuPortal>
          </DropdownMenuSub>}
          {hideHistory && <DropdownMenuItem onSelect={() => useSettingsStore.getState().openVersioning()}>
            <History className="size-4" />{t(($) => $.shell.toolbar.versioning)}
          </DropdownMenuItem>}
          {hideLayout && <DropdownMenuSub>
            <DropdownMenuSubTrigger><LayoutGrid className="mr-2 size-4" />{t(($) => $.shell.toolbar.layout)}</DropdownMenuSubTrigger>
            <DropdownMenuPortal><DropdownMenuSubContent className="min-w-56 max-w-sm">{layoutMenuItems}</DropdownMenuSubContent></DropdownMenuPortal>
          </DropdownMenuSub>}
        </WorkspaceDockControls>
      </div>
      <div data-toolbar-part="captions" className={cn("shrink-0 empty:hidden", toolbarLayout.stacked && "col-start-3 row-start-1 justify-self-end")}>
        <WindowControls />
      </div>
      </div>
    </header>
    <ShareDialogHost />

    <NameDialog
      open={forkOpen}
      titleId="toolbar-fork-title"
      title={t(($) => $.shell.toolbar.forkProject)}
      description={
        <Trans
          ns="shell"
          i18nKey={($) => $.shell.toolbar.forkDescription}
          values={{ name: projectName }}
          components={{ name: <span className="font-medium text-foreground" /> }}
        />
      }
      value={forkName}
      onChange={setForkName}
      onSubmit={() => void submitFork()}
      onClose={closeFork}
      closeLabel={t(($) => $.shell.toolbar.closeForkDialog)}
      placeholder={t(($) => $.shell.toolbar.newProjectName)}
      submitLabel={t(($) => $.shell.toolbar.fork)}
      submitIcon={<GitFork className="size-4" />}
      busy={forkBusy}
    />
    <SavedLayoutNameDialog />
    </>
  );
}
