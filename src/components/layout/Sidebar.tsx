import { EmptyState } from "@/components/ui/empty";
import { EmptyArt } from "@/components/ui/empty-art";
import { memo, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { lazy } from "@/lib/preloadable";
import { useTranslation } from "react-i18next";
import { Search } from "lucide-react";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import type { SearchHit, TextSearchHit } from "@/lib/tauri";
import { useSearchModeStore } from "@/store/search-modes";
import { Badge } from "@/components/ui/badge";
import { Highlighted } from "@/components/ui/highlighted";
import { SearchModeMenu } from "@/components/ui/search-mode-menu";
import { useDocSearch } from "@/hooks/use-doc-search";
import { invalidPattern, matchColumns, textSearchTruncated } from "@/lib/text-search-query";
import { useScrollMemory } from "@/hooks/use-scroll-memory";
import { useScrollTopOnChange } from "@/hooks/use-scroll-top-on-change";
import { useSidebarViewMemory } from "@/hooks/use-sidebar-view-memory";
import { readSidebarView } from "@/store/sidebar-view-state";
import { gotoLine } from "@/components/editor/cm/controller";
import { registry } from "@oleafly/registry";
import { FileIcon } from "@/components/files/fileIcon";
import { FileTree } from "@/components/files/FileTree";
import { SidebarViews } from "@/components/layout/WorkspaceControls";
import { SidebarSection } from "@/components/layout/SidebarSection";
import { SidebarSectionStack, type StackSection } from "@/components/layout/SidebarSectionStack";
import { objectKey } from "@/lib/react-key";
import { basename } from "@/lib/path-utils";
import { InfoHint } from "@/components/ui/info-hint";
import { cn } from "@/lib/utils";
import { useInitialFocus } from "@/components/ui/use-initial-focus";
import { Input, SEARCH_INPUT } from "@/components/ui/input";
import { OpeningIndicator } from "@/components/ui/opening-indicator";
import { LinkedFoldersSection, useLinkedRoots } from "@/components/research/LinkedFoldersSection";
import { TaskOutputsSection, useTaskOutputs } from "@/components/research/TaskOutputsSection";
import { useResearchTasksEnabled } from "@/store/research-tasks-flag";
import { useSectionOrder } from "./section-order";
import { useHiddenSections } from "./hidden-sections";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuLabel,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { PANE_BAR_CLASS, usePaneBar } from "./pane-reorder";

const DocumentOutline = lazy(() =>
  import("@/components/layout/DocumentOutline").then((module) => ({
    default: memo(module.DocumentOutline),
  })), { warm: true });

const ProjectStructure = lazy(() =>
  import("@/components/layout/Outline").then((module) => ({
    default: memo(module.Outline),
  })), { warm: true });

const SourceTree = memo(FileTree);

const EXPLORER_GROUP_ID = "sidebar-explorer-sections-v3";

export function ProjectSearch() {
  const { t } = useTranslation(["shell", "common"]);
  const projectId = useFilesStore((s) => s.projectId);
  const openFile = useFilesStore((s) => s.openFile);
  const [remembered] = useState(() => readSidebarView(projectId, "search"));
  const [q, setQ] = useState(remembered?.query ?? "");
  const [queryEdits, setQueryEdits] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const mode = useSearchModeStore((state) => state.files);
  const { hits, loading, term, error } = useDocSearch(q, { projectId, mode });
  const patternError = invalidPattern(error);
  const truncated = textSearchTruncated(q.trim(), false);
  const searchInputRef = useInitialFocus<HTMLInputElement>();
  const resultsRef = useScrollTopOnChange(queryEdits);
  const settled = useRef<{ term: string; hits: readonly SearchHit[] } | null>(
    remembered?.term ? remembered : null,
  );
  if (!loading) settled.current = term ? { term, hits } : null;
  const shownHits =
    loading && settled.current?.term === term ? settled.current.hits : hits;
  useSidebarViewMemory(projectId, "search", {
    query: q,
    term: settled.current?.term ?? "",
    hits: settled.current?.hits ?? [],
  });
  useScrollMemory({ scrollRef: resultsRef, projectId, slot: "search" });
  const previousProjectId = useRef(projectId);
  useEffect(() => {
    if (previousProjectId.current === projectId) return;
    previousProjectId.current = projectId;
    const next = readSidebarView(projectId, "search");
    settled.current = next?.term ? next : null;
    setQ(next?.query ?? "");
  }, [projectId]);

  const open = async (hit: SearchHit) => {
    useSettingsStore.getState().revealEditor();
    await openFile(hit.path);
    if (hit.line > 0) window.setTimeout(() => gotoLine(hit.line, ...matchColumns(hit)), 80);
  };

  return (
    <SidebarSection
      id="project-search"
      title={t(($) => $.shell.projectSearch.title)}
      icon={<Search aria-hidden className="size-3.5 shrink-0" />}
      headingLevel="h2"
      open={!collapsed}
      onOpenChange={(next) => setCollapsed(!next)}
      className={collapsed ? "shrink-0" : "h-full"}
      contentClassName="flex min-h-0 flex-1 flex-col pb-0"
    >
      <div className="flex items-center gap-1 border-b border-sidebar-border p-2">
        <Input
          {...SEARCH_INPUT}
          ref={searchInputRef}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setQueryEdits((count) => count + 1);
          }}
          placeholder={t(($) => $.shell.projectSearch.placeholder)}
          data-testid="project-search-input"
          className="h-8 text-xs focus-visible:border-input focus-visible:bg-accent/40"
        />
        <SearchModeMenu value={mode} onChange={(next) => useSearchModeStore.getState().setMode("files", next)} />
      </div>
      <div ref={resultsRef} className="flex-1 overflow-auto p-1.5">
        {shownHits.map((hit) => (
          <button type="button"
            key={objectKey(hit, "search-hit")}
            data-testid="project-search-hit"
            onClick={() => void open(hit)}
            className="block w-full cursor-pointer rounded-md px-2 py-1.5 text-left hover:bg-primary/20"
          >
            <div className="flex items-center gap-1.5 text-sm">
              <FileIcon name={hit.path} className="size-3.5 shrink-0" />
              <span className="truncate font-medium">{basename(hit.path)}</span>
              {hit.line > 0 && (
                <Badge variant="primaryGhost" size="sm" className="ml-auto shrink-0 font-mono font-normal tabular-nums">
                  {hit.line}
                </Badge>
              )}
            </div>
            <div className="mt-0.5 truncate font-mono text-[0.6875rem] text-muted-foreground">
              <Highlighted
                text={hit.preview}
                ranges={(hit as Partial<TextSearchHit>).ranges ?? []}
                markClassName="bg-[#f97316]/15 text-[#c2410c] dark:text-[#f97316]"
              />
            </div>
          </button>
        ))}
        {q.trim() && !loading && shownHits.length === 0 && patternError ? (
          <p className="whitespace-pre-wrap px-2 py-6 font-mono text-xs text-muted-foreground">
            {t(($) => $.common.searchModes.invalid, { error: patternError })}
          </p>
        ) : null}
        {q.trim() && !loading && shownHits.length === 0 && !patternError ? (
          <EmptyState
            size="compact"
            className="px-2 py-6"
            icon={<EmptyArt name="search" className="max-w-[9rem]" />}
            description={t(($) => $.shell.projectSearch.noResults)}
          />
        ) : null}
        {!q.trim() && (
          <EmptyState
            size="compact"
            className="px-2 py-6"
            icon={<EmptyArt name="search" className="max-w-[9rem]" />}
            description={t(($) => $.shell.projectSearch.hint)}
          />
        )}
      </div>
      {truncated && (
        <p role="status" className="border-t border-sidebar-border px-3 py-2 text-xs text-muted-foreground">
          {t(($) => $.common.querySearch.issues.tooManyBranches)}
        </p>
      )}
    </SidebarSection>
  );
}

const SOURCE_PANEL = "source-tree-v";
const OUTLINE_PANEL = "document-outline-v";
const STRUCTURE_PANEL = "project-structure-v";
const TASK_OUTPUTS_PANEL = "task-outputs-v";
const LINKED_FOLDERS_PANEL = "linked-folders-v";
export const EXPLORER_ORDER_KEY = "oleafly.sidebar.explorer.order";
const EXPLORER_HIDDEN_KEY = "oleafly.sidebar.explorer.hidden";
const EXPLORER_SECTIONS = [SOURCE_PANEL, LINKED_FOLDERS_PANEL, TASK_OUTPUTS_PANEL, OUTLINE_PANEL, STRUCTURE_PANEL];
const EXPLORER_DEFAULT_HIDDEN = [TASK_OUTPUTS_PANEL];

export function FilesPanel() {
  const { t } = useTranslation(["workspace", "researchTools"]);
  const [sourceCollapsed, setSourceCollapsed] = useState(false);
  const [outlineCollapsed, setOutlineCollapsed] = useState(false);
  const [structureCollapsed, setStructureCollapsed] = useState(true);
  const [outputsCollapsed, setOutputsCollapsed] = useState(false);
  const [linkedCollapsed, setLinkedCollapsed] = useState(false);
  const linkedRoots = useLinkedRoots();
  const tasksEnabled = useResearchTasksEnabled();
  const outputs = useTaskOutputs();
  const [order, setOrder] = useSectionOrder(EXPLORER_ORDER_KEY, EXPLORER_SECTIONS);
  const [hidden, setHidden] = useHiddenSections(EXPLORER_HIDDEN_KEY, EXPLORER_DEFAULT_HIDDEN);
  const resizeLabel = useCallback(
    (first: string, second: string) => t(($) => $.workspace.explorer.resizeSections, { first, second }),
    [t],
  );
  const sections: StackSection[] = [
    {
      id: SOURCE_PANEL,
      title: t(($) => $.workspace.files.title),
      handleId: "source-tree-resize",
      collapsed: sourceCollapsed,
      onCollapsedChange: setSourceCollapsed,
      render: (collapsed, toggle) => <SourceTree collapsed={collapsed} onCollapsedChange={toggle} />,
    },
    ...(linkedRoots.length > 0
      ? [
          {
            id: LINKED_FOLDERS_PANEL,
            title: t(($) => $.researchTools.linked.title),
            handleId: "linked-folders-resize",
            collapsed: linkedCollapsed,
            onCollapsedChange: setLinkedCollapsed,
            render: (collapsed: boolean, toggle: (next: boolean) => void) => (
              <LinkedFoldersSection collapsed={collapsed} onCollapsedChange={toggle} />
            ),
          },
        ]
      : []),
    ...(outputs.length > 0
      ? [
          {
            id: TASK_OUTPUTS_PANEL,
            title: t(($) => $.researchTools.outputs.title),
            handleId: "task-outputs-resize",
            collapsed: outputsCollapsed,
            onCollapsedChange: setOutputsCollapsed,
            render: (collapsed: boolean, toggle: (next: boolean) => void) => (
              <TaskOutputsSection outputs={outputs} collapsed={collapsed} onCollapsedChange={toggle} />
            ),
          },
        ]
      : []),
    {
      id: OUTLINE_PANEL,
      title: t(($) => $.workspace.outline.title),
      handleId: "source-outline-resize",
      collapsed: outlineCollapsed,
      onCollapsedChange: setOutlineCollapsed,
      render: (collapsed, toggle) => (
        <Suspense fallback={<OpeningIndicator />}>
          <DocumentOutline collapsed={collapsed} onCollapsedChange={toggle} />
        </Suspense>
      ),
    },
    {
      id: STRUCTURE_PANEL,
      title: t(($) => $.workspace.structure.title),
      handleId: "outline-structure-resize",
      collapsed: structureCollapsed,
      onCollapsedChange: setStructureCollapsed,
      render: (collapsed, toggle) => (
        <Suspense fallback={<OpeningIndicator />}>
          <ProjectStructure collapsed={collapsed} onCollapsedChange={toggle} />
        </Suspense>
      ),
    },
  ];
  const menuSections = [
    { id: SOURCE_PANEL, title: t(($) => $.workspace.files.title), available: true },
    { id: LINKED_FOLDERS_PANEL, title: t(($) => $.researchTools.linked.title), available: linkedRoots.length > 0 },
    { id: TASK_OUTPUTS_PANEL, title: t(($) => $.researchTools.outputs.title), available: tasksEnabled },
    { id: OUTLINE_PANEL, title: t(($) => $.workspace.outline.title), available: true },
    { id: STRUCTURE_PANEL, title: t(($) => $.workspace.structure.title), available: true },
  ];
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div className="h-full min-h-0" data-testid="explorer-sections-area">
          <SidebarSectionStack
            groupId={EXPLORER_GROUP_ID}
            fillerId="explorer-filler-v"
            fillerHandleId="explorer-filler-resize"
            sections={order.flatMap((id) => sections.filter((section) => section.id === id && !hidden.includes(id)))}
            storageOrder={EXPLORER_SECTIONS}
            resizeLabel={resizeLabel}
            testId="explorer-stack"
            onReorder={setOrder}
          />
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-48" data-testid="explorer-sections-menu">
        <ContextMenuLabel className="flex items-center justify-between gap-2">
          {t(($) => $.workspace.explorer.sectionViews)}
          <InfoHint label={t(($) => $.workspace.explorer.sectionViewsAbout)} side="right" className="-my-1">
            {t(($) => $.workspace.explorer.sectionViewsHint, {
              explorer: t(($) => $.workspace.files.title),
              outline: t(($) => $.workspace.outline.title),
              structure: t(($) => $.workspace.structure.title),
            })}
          </InfoHint>
        </ContextMenuLabel>
        {order.flatMap((id) => menuSections.filter((section) => section.id === id)).map((section) => (
          <ContextMenuCheckboxItem
            key={section.id}
            indicator="end"
            checked={section.available && !hidden.includes(section.id)}
            disabled={!section.available}
            onCheckedChange={(checked) => setHidden(section.id, !checked)}
          >
            {section.title}
          </ContextMenuCheckboxItem>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  );
}

export function Sidebar() {
  const railTab = useSettingsStore((s) => s.railTab);
  const ActivePanel = registry.railTabs.find((t) => t.id === railTab)?.panel ?? FilesPanel;
  const paneBar = usePaneBar();
  return (
    <div className="flex h-full flex-col bg-sidebar">
      <div
        {...paneBar}
        className={cn(
          "flex h-9 shrink-0 items-center gap-0.5 border-b border-sidebar-border bg-background pl-1.5 pr-1",
          PANE_BAR_CLASS,
        )}
      >
        <SidebarViews />
      </div>
      <div className="min-h-0 flex-1">
        <Suspense fallback={<OpeningIndicator />}>
          <ActivePanel />
        </Suspense>
      </div>
    </div>
  );
}
