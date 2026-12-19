import { EmptyState } from "@/components/ui/empty";
import { EmptyArt } from "@/components/ui/empty-art";
import { activeViews, FIRST_GROUP } from "@oleafly/workspace/groups";
import { DragMark } from "@oleafly/workspace/DragMark";
import type { Rect } from "@oleafly/workspace/geometry";
import { createEditorStateCache } from "@oleafly/editor/CodeMirrorEditor";
import { type ReactNode, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { lazy } from "@/lib/preloadable";
import { useTranslation } from "react-i18next";
import { Group, Panel, Separator, type GroupImperativeHandle, type Layout } from "react-resizable-panels";
import { registerEditorMutationOwner } from "@/lib/editor-mutation-lease";
import { Info, Settings2 } from "lucide-react";
import { Breadcrumbs } from "./Breadcrumbs";
import { CodeMirrorEditor } from "./CodeMirrorEditor";
import { EditorContextMenu } from "./EditorContextMenu";
import { EditorToolbar, IconBtn, WysiwygModeSwitch } from "./EditorToolbar";
import { navigateToProjectRange } from "@/lib/project-intelligence/navigation";
import { MarkdownToolbar } from "./MarkdownToolbar";
import { TypstToolbar } from "./TypstToolbar";
import { SelectionActionMenu } from "./SelectionActionMenu";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { getEditorView, wrapSelection } from "./cm/controller";
import { editorKeyTaken, runMarkdownFormatting } from "./markdown-keymap";
import { useFilesStore } from "@/store/files";
import { isManagedProjectPath, isReadOnlyLink } from "@/lib/project-paths";
import { inWidgetControl } from "@/lib/field-history";
import { ChangedOnDiskBanner } from "./ChangedOnDiskBanner";
import { NoteMarkdownBanner } from "./NoteMarkdownBanner";
import { CloseAssistantTabsButton, EditorTabRow, EditorTabStrip } from "./EditorTabStrip";
import { BinaryFileNotice, openFileKind, PersonalNoteTab, ProjectNoteTab, wholeFileView } from "./file-views";
import { LazyEditorGroupLayers, LazyEditorGroups, loadEditorGroups, loadedEditorGroups } from "./groups/load-editor-groups";
import { hasStoredEditorGroups, selectEditorGroups, useEditorGroups } from "@/store/editor-groups";
import { useDiffStore, diffKey } from "@/store/diff";
import { useSettingsStore } from "@/store/settings";
import { activeNoteTab, editsAsMarkdown, useNoteTabsStore } from "@/store/note-tabs";
import { isEditorNoteFile } from "@/lib/project-notes";
import { fileNoteView, type NoteTabView, personalNoteView, useKeptNoteTabs } from "./kept-note-tabs";
import { useZenStore } from "@/store/zen";
import { useGoToLineStore } from "@/store/go-to-line";
import { logError } from "@/lib/log";
import { cn, isMac } from "@/lib/utils";
import { CollabRemovedFileSlot } from "@/components/collab/CollabSlots";
import {
  type FormattingProfile,
  formattingForPath,
  formattingProfileForPath,
  pathUsesEngineSource,
} from "@/lib/document-engine";
import { fileMode, setActiveFileMode, useFileMode, useVisualModeStore } from "@/store/visual-mode";
import {
  type EditorMode,
  getMarkdownSplitSize,
  isMarkdownPath,
  type MarkdownSplitLayout,
  setMarkdownSplitSize,
  sourcePreviewKind,
} from "@/lib/wysiwyg-mode";
import {
  PANEL_STYLE,
  panelLimitProps,
  percent,
  useSeparatorHitArea,
  useSeparatorKeyboard,
  type PanelLimits,
} from "@/lib/panel-layout";
import { flushWysiwygPendingEdits, setWysiwygVisibilityController } from "./wysiwyg/controller";
import { ProofreadingNotifications } from "./ProofreadingNotifications";
import { OpeningIndicator } from "@/components/ui/opening-indicator";
const WysiwygEditor = lazy(() =>
  import("./wysiwyg/WysiwygEditor").then((m) => ({ default: m.WysiwygEditor })));
const MarkdownPreview = lazy(() => import("./MarkdownPreview").then((module) => ({ default: module.MarkdownPreview })));
const MARKDOWN_SOURCE_PANEL = "markdown-source-pane";
const MARKDOWN_PREVIEW_PANEL = "markdown-preview-pane";
const MARKDOWN_PANE_LIMITS: PanelLimits = { minSize: 20 };
const MARKDOWN_SPLIT_LIMITS = {
  [MARKDOWN_SOURCE_PANEL]: MARKDOWN_PANE_LIMITS,
  [MARKDOWN_PREVIEW_PANEL]: MARKDOWN_PANE_LIMITS,
};
const FORMATTING_SHORTCUTS: ReadonlyMap<string, "bold" | "italic"> = new Map([
  ["b", "bold"],
  ["i", "italic"],
]);

const DiagramMainFileView = lazy(() => import("./DiagramMainFileView"));
const EditorOutlineRail = lazy(
  () => import("./EditorOutlineRail").then((module) => ({ default: module.EditorOutlineRail })),
  { warm: true },
);
const SourcePreview = lazy(() => import("./source-preview"));
const BibViewBar = lazy(() => import("./BibViewBar"));
const StatusLine = lazy(
  () => import("./status-line/StatusLine").then((module) => ({ default: module.StatusLine })),
  { warm: true },
);
const GoToLinePopover = lazy(
  () => import("./go-to-line/GoToLinePopover").then((module) => ({ default: module.GoToLinePopover })),
  { warm: true },
);
const DiffView = lazy(() => import("./diff/DiffView").then((module) => ({ default: module.DiffView })));

const NO_RECTS: Readonly<Record<string, Rect>> = {};

function keepEditorFocus(event: MouseEvent) {
  const view = getEditorView();
  if (!view || event.target !== view.scrollDOM) return;
  event.preventDefault();
  view.focus();
}

function appearanceTabFor(visual: boolean, markdownFile: boolean, profile: FormattingProfile): "visual" | "editor" {
  return visual && (markdownFile || profile === "latex" || profile === "typst") ? "visual" : "editor";
}

function shownNoteView({
  projectId,
  activePath,
  noteTab,
  noteFile,
  diffFocused,
}: Readonly<{
  projectId: string | null;
  activePath: string | null;
  noteTab: string | null;
  noteFile: boolean;
  diffFocused: boolean;
}>): NoteTabView | null {
  if (!projectId) return null;
  if (noteTab) return personalNoteView(projectId, noteTab);
  if (!diffFocused && noteFile && activePath) return fileNoteView(projectId, activePath);
  return null;
}

function EditorStatusLine({ hidden, visual }: Readonly<{ hidden: boolean; visual: boolean }>) {
  if (hidden) return null;
  return (
    <Suspense fallback={<div aria-hidden className="h-6.5 shrink-0 border-t bg-background" />}>
      <StatusLine visual={visual} />
    </Suspense>
  );
}

export function Editor() {
  const { t } = useTranslation(["common", "editor"]);
  const zen = useZenStore((s) => s.active);
  const goToLineOpen = useGoToLineStore((s) => s.open);
  const interactionRoot = useRef<HTMLDivElement>(null);
  const [cache] = useState(createEditorStateCache);
  const [rects, setRects] = useState(NO_RECTS);
  const [landing, setLanding] = useState<Rect | null>(null);
  useEffect(() => {
    const root = interactionRoot.current;
    if (!zen || !root) return;
    root.addEventListener("mousedown", keepEditorFocus);
    return () => root.removeEventListener("mousedown", keepEditorFocus);
  }, [zen]);
  useLayoutEffect(() => registerEditorMutationOwner({
    projectId: () => useFilesStore.getState().projectId,
    setLocked: (locked) => {
      const element = interactionRoot.current;
      if (!element) return;
      element.inert = locked;
      if (locked) element.setAttribute("aria-busy", "true");
      else element.removeAttribute("aria-busy");
    },
  }), []);
  const activePath = useFilesStore((s) => s.activePath);
  const manifestHome = useFilesStore((s) => s.manifestHome);
  const managedFile = !!activePath && isManagedProjectPath(activePath, manifestHome);
  const linkedFile = useFilesStore(
    (s) => !!s.activePath && isReadOnlyLink(s.activePath, s.tree),
  );
  const diffs = useDiffStore((s) => s.diffs);
  const activeKey = useDiffStore((s) => s.activeKey);
  const diffFocused = activeKey !== null && diffs.some((d) => diffKey(d) === activeKey);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.shiftKey || !(isMac ? e.metaKey : e.ctrlKey)) return;
      const el = document.activeElement as HTMLElement | null;
      if (!el?.closest(".cm-editor")) return;
      if (inWidgetControl(el)) return;
      const { activePath: path, engine, engineLoaded } = useFilesStore.getState();
      const key = e.key.toLowerCase();
      const action = FORMATTING_SHORTCUTS.get(key);
      if (!action) return;
      const f = formattingForPath(engine, engineLoaded, path, action);
      if (f?.kind !== "wrap") return;
      const markdown = formattingProfileForPath(engine, engineLoaded, path) === "markdown";
      if (e.defaultPrevented && (markdown || key !== "i" || editorKeyTaken("Mod-i"))) return;
      e.preventDefault();
      if (markdown) runMarkdownFormatting(getEditorView(), action);
      else wrapSelection(f.before, f.after);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const hasOpenFile = activePath !== null;
  const { isOpaqueFile } = openFileKind(activePath);
  const projectId = useFilesStore((s) => s.projectId);
  const projectLoading = useFilesStore((s) => s.loading);
  const groups = useEditorGroups(selectEditorGroups(projectId));
  if (!groups && rects !== NO_RECTS) setRects(NO_RECTS);
  useEffect(() => {
    if (!projectId || projectLoading || groups || !hasStoredEditorGroups(projectId)) return;
    loadEditorGroups()
      .then((module) => module.restoreEditorGroups(projectId))
      .catch((error: unknown) => logError("restore the editor groups", error));
  }, [groups, projectId, projectLoading]);
  const dock = useCallback(() => {
    const root = interactionRoot.current;
    const module = loadedEditorGroups();
    return module && root ? module.editorTabDock(root, setLanding) : null;
  }, []);
  const projectKind = useFilesStore((s) => s.projectKind);
  const mainDoc = useFilesStore((s) => s.mainDoc);
  const isDiagramMainFile = projectKind === "diagram" && activePath === mainDoc;
  const engineLoaded = useFilesStore((s) => s.engineLoaded);
  const engine = useFilesStore((s) => s.engine);
  const formattingProfile = useFilesStore((s) => s.engine.capabilities.formatting_profile);
  const isMarkdownFile = isMarkdownPath(activePath);
  const sourcePreview = sourcePreviewKind(activePath);
  const notesOn = useSettingsStore((s) => s.notes);
  const noteTab = useNoteTabsStore((s) => (notesOn ? activeNoteTab(s, projectId) : null));
  const asMarkdown = useNoteTabsStore((s) => editsAsMarkdown(s, projectId, activePath));
  const noteFile = useFilesStore(
    (s) =>
      !asMarkdown &&
      s.activePath !== null &&
      isEditorNoteFile(s.activePath, s.files[s.activePath]?.content, { notes: notesOn, projectKind: s.projectKind }),
  );
  const shownNote = shownNoteView({ projectId, activePath, noteTab, noteFile, diffFocused });
  const keptNotes = useKeptNoteTabs(shownNote, projectId, notesOn);
  const grouped = groups ? new Set(activeViews(groups.layout.root)) : null;
  const toolbarProfile = formattingProfileForPath(engine, engineLoaded, activePath);
  const showLatexToolbar = toolbarProfile === "latex";
  const markdownIsEngineSource =
    engineLoaded && formattingProfile === "markdown" && pathUsesEngineSource(engine, activePath);
  const showMarkdownToolbar = toolbarProfile === "markdown";
  const showTypstToolbar = toolbarProfile === "typst";

  const fileViewMode = useFileMode(activePath);
  const wysiwyg = fileViewMode === "visual";
  const markdownSplitLayout = useVisualModeStore((s) => s.markdownSplitLayout);
  const loadVisualMode = useVisualModeStore((s) => s.loadProject);
  useLayoutEffect(() => {
    loadVisualMode(projectId);
  }, [projectId, loadVisualMode]);
  useEffect(() => {
    if (projectId && activePath) useVisualModeStore.getState().remember(activePath);
  }, [projectId, activePath]);
  const toggleWysiwyg = () => setActiveFileMode(wysiwyg ? "code" : "visual");
  const appearanceTab = appearanceTabFor(wysiwyg, isMarkdownFile, toolbarProfile);
  const splitCapable = isMarkdownFile || sourcePreview !== null;
  const markdownSplit = splitCapable && fileViewMode === "both";
  const stackMarkdownSplit = markdownSplitLayout === "stacked";
  const markdownSourceSize = getMarkdownSplitSize(projectId);
  const saveMarkdownSplitSize = useCallback((layout: Layout) => {
    const sourceSize = layout[MARKDOWN_SOURCE_PANEL];
    if (projectId && sourceSize !== undefined && layout[MARKDOWN_PREVIEW_PANEL] !== undefined) {
      setMarkdownSplitSize(projectId, sourceSize);
    }
  }, [projectId]);
  const markdownGroupRef = useRef<GroupImperativeHandle>(null);
  const markdownSplitHitArea = useSeparatorHitArea(0.25);
  const onMarkdownSeparatorKeyDown = useSeparatorKeyboard(markdownGroupRef, MARKDOWN_SPLIT_LIMITS);
  const markdownVisual = wysiwyg && isMarkdownFile;
  const previewOnly = wysiwyg && sourcePreview !== null;
  const sourceHidden = markdownVisual || previewOnly;
  const changeDocumentMode = (mode: EditorMode, layout?: MarkdownSplitLayout) => {
    if (markdownVisual) flushWysiwygPendingEdits();
    if (layout) useVisualModeStore.getState().setMarkdownSplitLayout(layout);
    setActiveFileMode(mode);
  };
  const showBreadcrumbs =
    !zen &&
    !isDiagramMainFile && /\.(?:tex|latex|ltx|typ)$/iu.test(activePath ?? "");

  useEffect(() => {
    setWysiwygVisibilityController((visible) => {
      const path = useFilesStore.getState().activePath;
      if ((fileMode(useVisualModeStore.getState(), path) === "visual") !== visible) {
        setActiveFileMode(visible ? "visual" : "code");
      }
    });
    return () => setWysiwygVisibilityController(null);
  }, []);

  const revealSource = (from: number) => {
    if (!activePath) return;
    if (previewOnly) changeDocumentMode("both");
    void navigateToProjectRange({ path: activePath, range: { from, to: from }, source: "outline" });
  };

  const loading = <OpeningIndicator />;

  const renderSourcePreview = (besideSource = false) =>
    projectId && activePath ? (
      <Suspense fallback={loading}>
        <SourcePreview
          kind={sourcePreview}
          projectId={projectId}
          path={activePath}
          onReveal={revealSource}
          besideSource={besideSource}
        />
      </Suspense>
    ) : null;

  const renderTextArea = () => (
    <div className="flex min-h-0 flex-1 flex-col">
      {managedFile ? (
        <output
          data-testid="managed-file-notice"
          className="flex items-start gap-2 border-b px-4 py-2 text-sm text-muted-foreground"
        >
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>{t(($) => $.editor.shell.managedFileReadOnly, { file: activePath })}</span>
        </output>
      ) : null}
      <ChangedOnDiskBanner />
      <NoteMarkdownBanner />
      {linkedFile && !managedFile ? (
        <output
          data-testid="linked-file-notice"
          className="flex items-start gap-2 border-b px-4 py-2 text-sm text-muted-foreground"
        >
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>{t(($) => $.editor.shell.linkedFileReadOnly, { file: activePath })}</span>
        </output>
      ) : null}
      {showBreadcrumbs ? <Breadcrumbs visual={wysiwyg} /> : null}
      <div className="relative min-h-0 flex-1 overflow-hidden">
      {isMarkdownFile ? (
        <div
          aria-hidden={!markdownVisual}
          inert={!markdownVisual ? true : undefined}
          className={cn(
            "absolute inset-0",
            !markdownVisual && "invisible pointer-events-none select-none",
          )}
        >
          <Suspense fallback={loading}>
            <WysiwygEditor wysiwyg={markdownVisual} />
          </Suspense>
        </div>
      ) : null}
      {previewOnly ? <div className="absolute inset-0">{renderSourcePreview()}</div> : null}
      <div
        aria-hidden={sourceHidden}
        inert={sourceHidden ? true : undefined}
        className={cn(
          "absolute inset-0",
          sourceHidden && "invisible pointer-events-none select-none",
        )}
      >
        <Group
          orientation={stackMarkdownSplit ? "vertical" : "horizontal"}
          groupRef={markdownGroupRef}
          onLayoutChanged={saveMarkdownSplitSize}
          resizeTargetMinimumSize={markdownSplitHitArea}
        >
          <Panel
            id={MARKDOWN_SOURCE_PANEL}
            defaultSize={percent(markdownSourceSize)}
            {...panelLimitProps(MARKDOWN_PANE_LIMITS)}
            style={PANEL_STYLE}
          >
            <div className="relative h-full">
              <EditorContextMenu>
                <CodeMirrorEditor active={!sourceHidden} cache={cache} />
              </EditorContextMenu>
              <Suspense fallback={null}>
                <EditorOutlineRail />
              </Suspense>
            </div>
            <SelectionActionMenu />
          </Panel>
          {markdownSplit && <>
            <Separator
              id="markdown-split-resize"
              disableDoubleClick
              aria-label={`${t(($) => $.editor.toolbar.code)} / ${sourcePreview ? t(($) => $.editor.toolbar.preview) : t(($) => $.editor.preview.markdown)}`}
              onKeyDownCapture={onMarkdownSeparatorKeyDown}
              className={cn("shrink-0 select-none bg-border/60 transition-colors hover:bg-primary/30 focus-visible:bg-focus focus-visible:text-focus-foreground",
                stackMarkdownSplit ? "h-1" : "w-1")}
            />
            <Panel
              id={MARKDOWN_PREVIEW_PANEL}
              defaultSize={percent(100 - markdownSourceSize)}
              {...panelLimitProps(MARKDOWN_PANE_LIMITS)}
              style={PANEL_STYLE}
            >
              {sourcePreview ? (
                renderSourcePreview(true)
              ) : (
                <Suspense fallback={<OpeningIndicator />}>
                  <MarkdownPreview key={`${projectId}:${activePath}`} />
                </Suspense>
              )}
            </Panel>
          </>}
        </Group>
      </div>
      </div>
      <EditorStatusLine hidden={previewOnly} visual={markdownVisual} />
    </div>
  );

  const wholeFile = (className: string, view: ReactNode) => (
    <div className={cn("min-h-0 flex-1", className)}>
      <Suspense fallback={loading}>{view}</Suspense>
    </div>
  );

  const renderFileArea = () => {
    if (isDiagramMainFile && wysiwyg && projectId && activePath) {
      return wholeFile("overflow-hidden", <DiagramMainFileView projectId={projectId} path={activePath} />);
    }
    if (isDiagramMainFile) {
      return (
        <div className="min-h-0 flex-1 overflow-hidden">
          <EditorContextMenu>
            <CodeMirrorEditor cache={cache} />
          </EditorContextMenu>
          <SelectionActionMenu />
        </div>
      );
    }
    const whole = projectId && activePath ? wholeFileView(projectId, activePath) : null;
    if (whole) return wholeFile(whole.className, whole.view);
    if (isOpaqueFile && activePath) return <BinaryFileNotice path={activePath} />;
    return renderTextArea();
  };

  const renderNote = (view: NoteTabView, shown: boolean) => (
    <div key={view.key} hidden={!shown} className={shown ? "flex min-h-0 flex-1 flex-col" : undefined}>
      <ErrorBoundary surface="editor" resetKey={`${view.key}\u0000${shown}`}>
        <Suspense fallback={loading}>
          {view.kind === "personal" ? (
            <PersonalNoteTab projectId={view.projectId} noteId={view.noteId} shown={shown} />
          ) : (
            <ProjectNoteTab projectId={view.projectId} path={view.path} shown={shown} />
          )}
        </Suspense>
      </ErrorBoundary>
    </div>
  );

  const renderBody = () => {
    if (shownNote) return null;
    if (diffFocused) {
      return (
        <ErrorBoundary
          fallback={
            <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground">
              {t(($) => $.editor.shell.diffCrashed)}
            </div>
          }
        >
          <Suspense fallback={loading}>
            <DiffView />
          </Suspense>
        </ErrorBoundary>
      );
    }
    if (!hasOpenFile) {
      return (
        <EmptyState
          className="flex-1 p-8"
          icon={<EmptyArt name="file" className="max-w-[18rem]" />}
          title={t(($) => $.editor.shell.noFileOpen)}
          description={t(($) => $.editor.shell.noFileOpenHint)}
        />
      );
    }
    return (
      <>
        {showLatexToolbar && (
          <div className="shrink-0">
            <EditorToolbar wysiwyg={wysiwyg} onToggleWysiwyg={toggleWysiwyg} />
          </div>
        )}
        {showMarkdownToolbar && (
          <div className="shrink-0">
            <MarkdownToolbar
              wysiwyg={markdownVisual}
              onToggleWysiwyg={isMarkdownFile ? toggleWysiwyg : undefined}
              mode={isMarkdownFile ? fileViewMode : undefined}
              splitLayout={markdownSplitLayout}
              onModeChange={isMarkdownFile ? changeDocumentMode : undefined}
              showProjectInfo={markdownIsEngineSource}
            />
          </div>
        )}
        {sourcePreview && !zen && (
          <div
            className={cn(
              "min-h-9 shrink-0 items-center border-b px-2",
              sourcePreview === "bib" ? "@container grid grid-cols-[auto_minmax(0,1fr)_auto] gap-2" : "flex",
            )}
          >
            <WysiwygModeSwitch
              wysiwyg={previewOnly}
              onToggle={toggleWysiwyg}
              secondLabel={
                sourcePreview === "bib" ? t(($) => $.editor.bibList.library) : t(($) => $.editor.toolbar.preview)
              }
              mode={fileViewMode}
              splitLayout={markdownSplitLayout}
              onModeChange={changeDocumentMode}
            />
            {sourcePreview === "bib" && activePath ? (
              <Suspense fallback={null}>
                <BibViewBar path={activePath} />
              </Suspense>
            ) : null}
          </div>
        )}
        {showTypstToolbar && (
          <div className="shrink-0">
            <TypstToolbar
              wysiwyg={wysiwyg}
              onToggleWysiwyg={/\.typ$/iu.test(activePath ?? "") ? toggleWysiwyg : undefined}
            />
          </div>
        )}
        {renderFileArea()}
      </>
    );
  };

  const mainRect = groups ? (rects[groups.focused] ?? null) : null;
  const actions = (
    <>
      <CloseAssistantTabsButton />
      <IconBtn
        title={t(($) => $.editor.shell.editorSettings)}
        onClick={() => useSettingsStore.getState().openSettingsAt("appearance", appearanceTab)}
      >
        <Settings2 className="size-4" aria-hidden />
      </IconBtn>
    </>
  );

  return (
    <div
      ref={interactionRoot}
      data-tour="project-editor"
      data-dock-host=""
      className="relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-background"
    >
      {groups ? (
        <Suspense fallback={null}>
          <LazyEditorGroups
            groups={groups}
            zen={zen}
            diffFocused={diffFocused}
            actions={actions}
            dock={dock}
            onRects={setRects}
          />
        </Suspense>
      ) : (
        !zen && (
          <EditorTabRow toggle actions={actions}>
            <EditorTabStrip diffFocused={diffFocused} dock={dock} />
          </EditorTabRow>
        )
      )}
      <div
        data-dock-body={groups ? undefined : FIRST_GROUP}
        className={groups ? "pointer-events-none absolute inset-0" : "flex min-h-0 flex-1 flex-col"}
      >
        <div
          data-editor-main=""
          style={mainRect ?? undefined}
          className={cn(
            "flex min-h-0 min-w-0 flex-col",
            !groups && "flex-1",
            groups && (mainRect ? "pointer-events-auto absolute" : "invisible absolute inset-0"),
          )}
        >
          <CollabRemovedFileSlot />
          {!diffFocused && !noteTab && !noteFile ? (
            <ProofreadingNotifications
              path={activePath}
              surface={markdownVisual ? "visual" : "source"}
            />
          ) : null}
          {renderBody()}
          {keptNotes.map(({ view, shown }) =>
            shown || !grouped?.has(view.kind === "personal" ? `n:${view.noteId}` : `f:${view.path}`)
              ? renderNote(view, shown)
              : null,
          )}
        </div>
        {groups ? (
          <Suspense fallback={null}>
            <LazyEditorGroupLayers groups={groups} rects={rects} cache={cache} />
          </Suspense>
        ) : null}
      </div>
      {landing && <DragMark kind="landing" rect={landing} data-dock-landing="" />}
      {goToLineOpen ? (
        <Suspense fallback={null}>
          <GoToLinePopover />
        </Suspense>
      ) : null}
    </div>
  );
}
