import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type KeyboardEventHandler,
  type ReactElement,
  type RefObject,
} from "react";
import {
  Group,
  Panel,
  Separator,
  type GroupImperativeHandle,
  type Layout,
  type LayoutChangedMeta,
  type PanelImperativeHandle,
} from "react-resizable-panels";
import { useTranslation } from "react-i18next";
import { KeptAliveSlot } from "@/components/layout/KeptAliveSlot";
import { heldSize, type LeavingPane, LeavingPaneView, usePaneSlide } from "@/components/layout/pane-slide";
import { i18n } from "@/i18n";
import {
  assistantMinimumWidth,
  editorMinimumWidth,
  fileSidebarWidth,
  panelAreaWidth,
  previewMinimumWidth,
  sidebarMinimumPercent,
  sidebarPanelGroupWidth,
} from "@/lib/assistant-layout";
import {
  PANEL_STYLE,
  expandedSize,
  handedOver,
  keptAtPixels,
  layoutToSettle,
  panelLimitProps,
  percent,
  useDismissiblePanelLayout,
  useOpenAtDefaultWidth,
  useSeparatorKeyboard,
  type DismissiblePanel,
  type PanelLimits,
} from "@/lib/panel-layout";
import { cn } from "@/lib/utils";
import { useFilesStore } from "@/store/files";
import { workspacePanelId } from "@/lib/workspace-layout";
import {
  isLeaf,
  PANES,
  panelIdOf,
  panesOf,
  renderedChildren,
  forgetSplitSizes,
  reportSplitSizes,
  separatorIdAfter,
  storageOrder,
  type PaneId,
  type PaneNode,
  type PaneShown,
  type PaneSplit,
  usePaneLayoutStore,
} from "@/store/pane-layout";

export interface PaneTreeConfig {
  readonly projectId: string | null;
  readonly shown: PaneShown;
  readonly workspaceHidden: boolean;
  readonly appFontSize: number;
  readonly hosts: Readonly<Record<PaneId, HTMLElement>>;
  readonly separatorHitArea: { coarse: number; fine: number };
  readonly rootRef: RefObject<HTMLDivElement | null>;
  readonly onAssistantDismiss: () => void;
  readonly onTerminalDismiss: () => void;
}

const PaneTreeContext = createContext<PaneTreeConfig | null>(null);

export const PaneTreeProvider = PaneTreeContext.Provider;

const TERMINAL_MIN_SIZE = 10;
const ASSISTANT_HEADER_REM = 2.25;
const ASSISTANT_COMPOSER_REM = 10.5;
const ASSISTANT_MESSAGES_REM = 4;
const SPLIT_LIMITS: Readonly<Record<string, PanelLimits>> = { horizontal: { minSize: 25 }, document: {} };

function usePaneTree(): PaneTreeConfig {
  const config = useContext(PaneTreeContext);
  if (!config) throw new Error("PaneTreeGroup needs a PaneTreeProvider");
  return config;
}

interface HandleProps {
  id: string;
  label: string;
  onKeyDownCapture: KeyboardEventHandler<HTMLElement>;
}

const HANDLE_TINT = cn(
  "pointer-events-none absolute opacity-0 transition-opacity",
  "bg-primary",
  "group-hover:opacity-100 group-focus-visible:opacity-100 group-data-[separator=hover]:opacity-100 group-data-[separator=active]:opacity-100",
);

function VHandle({ id, label, onKeyDownCapture }: Readonly<HandleProps>) {
  return (
    <Separator
      id={id}
      aria-label={label}
      disableDoubleClick
      onKeyDownCapture={onKeyDownCapture}
      style={{ cursor: "col-resize" }}
      className={cn(
        "resize-handle-col resize-reach-col group relative z-[12] -ml-0.5 w-[calc(0.625rem+1px)] shrink-0 select-none bg-background pl-0.5",
        "before:absolute before:inset-y-0 before:left-0.5 before:content-[''] before:[border-left:0.5px_solid_var(--border)]",
      )}
    >
      <span className={cn(HANDLE_TINT, "inset-y-0 left-[calc(0.125rem+0.5px)] w-0.5 -translate-x-1/2")} />
    </Separator>
  );
}

function HHandle({ id, label, onKeyDownCapture }: Readonly<HandleProps>) {
  return (
    <Separator
      id={id}
      aria-label={label}
      disableDoubleClick
      onKeyDownCapture={onKeyDownCapture}
      style={{ cursor: "row-resize" }}
      className={cn(
        "resize-handle-row resize-reach-row group relative z-[12] -mt-0.5 h-[calc(0.625rem+1px)] select-none bg-background pt-0.5",
        "before:absolute before:inset-x-0 before:top-0.5 before:content-[''] before:[border-top:0.5px_solid_var(--border)]",
      )}
    >
      <span className={cn(HANDLE_TINT, "inset-x-0 top-[calc(0.125rem+0.5px)] h-0.5 -translate-y-1/2")} />
    </Separator>
  );
}

function share(px: number, groupPx: number, fallback: number, cap: number): number {
  return groupPx > 0 ? Math.min(cap, (px / groupPx) * 100) : fallback;
}

function assistantMaxSize(workspaceHidden: boolean, row: boolean): number {
  if (workspaceHidden) return 100;
  return row ? 55 : 85;
}

const SIDEBAR_MAX_WIDTHS = 2.5;
const SIDEBAR_MAX_SHARE = 40;

function sidebarMaximumPercent(groupPx: number, appFontSize: number): number {
  const minimum = sidebarMinimumPercent(groupPx, false, appFontSize);
  return Math.max(minimum, share(fileSidebarWidth(appFontSize) * SIDEBAR_MAX_WIDTHS, groupPx, SIDEBAR_MAX_SHARE, SIDEBAR_MAX_SHARE));
}

const PANE_WIDTHS: Readonly<Partial<Record<PaneId, (appFontSize: number) => number>>> = {
  sidebar: fileSidebarWidth,
  editor: editorMinimumWidth,
  pdf: previewMinimumWidth,
  assistant: assistantMinimumWidth,
};

const DOCUMENT_PANES: ReadonlySet<PaneId> = new Set<PaneId>(["editor", "pdf"]);

function neededWidth(node: PaneNode, config: PaneTreeConfig, documents = true): number {
  if (isLeaf(node)) return documents || !DOCUMENT_PANES.has(node.pane) ? (PANE_WIDTHS[node.pane]?.(config.appFontSize) ?? 0) : 0;
  const widths = renderedChildren(node, config.shown).map((child) => neededWidth(child, config, documents));
  if (node.direction !== "row") return Math.max(0, ...widths);
  const panes = widths.reduce((sum, width) => sum + width, 0);
  return panes > 0 ? panelAreaWidth(panes) : 0;
}

const ROW_SLACK = 4;

interface RowRoom {
  readonly fits: boolean;
  readonly width: number;
}

function total(widths: readonly number[]): number {
  return widths.reduce((sum, width) => sum + width, 0);
}

function rowRoom(children: readonly PaneNode[], row: boolean, groupPx: number, config: PaneTreeConfig): RowRoom[] {
  const firm = children.map((child) => neededWidth(child, config, false));
  const extra = children.map((child, index) => neededWidth(child, config) - firm[index]);
  const left = groupPx - total(firm);
  const fits = row && groupPx > 0 && total(extra) <= left + ROW_SLACK;
  return children.map((_, index) => ({
    fits,
    width: firm[index] + Math.min(extra[index], Math.max(0, left - (total(extra) - extra[index]))),
  }));
}

function splitLimits(node: PaneSplit, row: boolean, groupPx: number, width: number): PanelLimits {
  const limits = SPLIT_LIMITS[node.id] ?? { minSize: 10 };
  const needed = row ? share(width, groupPx, 0, 70) : 0;
  return needed > (limits.minSize ?? 0) ? { ...limits, minSize: needed } : limits;
}

function limitsFor(node: PaneNode, row: boolean, groupPx: number, config: PaneTreeConfig, { fits, width }: RowRoom): PanelLimits {
  if (!isLeaf(node)) return splitLimits(node, row, groupPx, width);
  switch (node.pane) {
    case "sidebar":
      if (!row) return { minSize: 10 };
      return {
        minSize: groupPx > 0 ? sidebarMinimumPercent(groupPx, false, config.appFontSize) : 0,
        maxSize: sidebarMaximumPercent(groupPx, config.appFontSize),
      };
    case "assistant":
      return {
        minSize: row ? share(assistantMinimumWidth(config.appFontSize), groupPx, 22, 55) : 15,
        maxSize: assistantMaxSize(config.workspaceHidden, row),
        collapsible: true,
        collapsedSize: 0,
      };
    case "terminal":
      return { minSize: TERMINAL_MIN_SIZE, collapsible: true, collapsedSize: 0 };
    case "editor":
      return { minSize: fits ? share(editorMinimumWidth(config.appFontSize), groupPx, 15, 70) : 15 };
    case "pdf":
      return { minSize: fits ? share(previewMinimumWidth(config.appFontSize), groupPx, 15, 70) : 15 };
    default:
      return { minSize: 15 };
  }
}

function assistantMinimumHeight(appFontSize: number): number {
  const rem = appFontSize > 0 ? appFontSize : 16;
  return Math.ceil((ASSISTANT_HEADER_REM + ASSISTANT_COMPOSER_REM + ASSISTANT_MESSAGES_REM) * rem);
}

function holdsSidebarWidth(node: PaneNode): boolean {
  if (isLeaf(node)) return node.pane === "sidebar";
  return node.direction === "column" && panesOf(node).includes("sidebar");
}

function useMeasuredSize(row: boolean): [(element: HTMLDivElement | null) => void, number] {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState(0);
  useEffect(() => {
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      const measured = row ? rect.width : rect.height;
      if (measured) setSize(measured);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, row]);
  return [setElement, row ? sidebarPanelGroupWidth(size) : size];
}

function paneRegionLabel(pane: PaneId): string {
  if (pane === "pdf") return i18n.t(($) => $.shell.regions.preview);
  return i18n.t(($) => $.shell.regions[pane]);
}

function nodeLabel(node: PaneNode, shown: PaneShown): string {
  if (isLeaf(node)) return paneRegionLabel(node.pane);
  const first = renderedChildren(node, shown)[0];
  return first ? nodeLabel(first, shown) : "";
}

function largestOther(layout: Layout, panelId: string): string | null {
  let best: string | null = null;
  for (const [id, size] of Object.entries(layout)) {
    if (id !== panelId && (best === null || size > (layout[best] ?? 0))) best = id;
  }
  return best;
}

function panelClass(pane: PaneId | null, holding: boolean, row: boolean, atEnd: boolean): string {
  return cn(
    pane === "sidebar" ? "bg-sidebar" : "min-h-0 min-w-0",
    holding && "flex",
    holding && !row && "flex-col",
    holding && atEnd && "justify-end",
  );
}

function insertLeavingPanes(
  panels: ReactElement[],
  leaving: readonly LeavingPane[],
  row: boolean,
  hosts: Readonly<Record<PaneId, HTMLElement>>,
): void {
  for (const gone of leaving) {
    const before = gone.next === null ? -1 : panels.findIndex((panel) => panel.key === gone.next);
    const at = before < 0 ? panels.length : before;
    const pane = (PANES as readonly string[]).includes(gone.id) ? (gone.id as PaneId) : null;
    panels.splice(
      at,
      0,
      <LeavingPaneView
        key={`${gone.id}-leaving`}
        row={row}
        size={gone.size}
        atStart={at === 0}
        host={pane ? hosts[pane] : null}
        className={pane === "sidebar" ? "bg-sidebar" : "bg-background"}
      />,
    );
  }
}

export function PaneTreeGroup({
  node,
  root = false,
  held,
}: Readonly<{ node: PaneSplit; root?: boolean; held?: CSSProperties }>) {
  useTranslation(["shell"]);
  const config = usePaneTree();
  const row = node.direction === "row";
  const groupId = config.projectId ? workspacePanelId(config.projectId, node.id) : undefined;
  const rendered = renderedChildren(node, config.shown);
  const order = useMemo(() => storageOrder(node.children.map(panelIdOf)), [node]);
  const placement = node.children.map(panelIdOf).join(",");
  const visibleKey = storageOrder(rendered.map(panelIdOf)).join(",");
  const visibleOrder = useMemo(() => (visibleKey ? visibleKey.split(",") : []), [visibleKey]);
  const groupRef = useRef<GroupImperativeHandle>(null);
  const sidebarRef = useRef<PanelImperativeHandle>(null);
  const [measure, groupPx] = useMeasuredSize(row);
  const shownIds = rendered.map((node) => panelIdOf(node));
  const slide = usePaneSlide({ row, shown: shownIds });
  const { groupRef: slideRef } = slide;
  const elementRef = useCallback(
    (element: HTMLDivElement | null) => {
      groupElement.current = element;
      measure(element);
      slideRef(element);
      if (root) config.rootRef.current = element;
    },
    [config.rootRef, measure, root, slideRef],
  );
  const room = rowRoom(rendered, row, groupPx, config);
  const sharesWithTerminal = !row && rendered.some((child) => panesOf(child).includes("terminal"));
  const limitsKey = JSON.stringify(
    Object.fromEntries(
      rendered.map((child, index) => {
        const found = limitsFor(child, row, groupPx, config, room[index]);
        const limits =
          sharesWithTerminal && isLeaf(child) && child.pane === "assistant"
            ? { ...found, minSize: Math.max(found.minSize ?? 0, share(assistantMinimumHeight(config.appFontSize), groupPx, 15, 85)) }
            : found;
        const alone = rendered.length === 1;
        return [panelIdOf(child), alone && limits.maxSize !== undefined ? { ...limits, maxSize: 100 } : limits];
      }),
    ),
  );
  const limits = useMemo(() => JSON.parse(limitsKey) as Record<string, PanelLimits>, [limitsKey]);
  const shareOf = (child: PaneNode) => node.sizes[node.children.indexOf(child)] ?? 0;
  const terminalSize = groupId ? expandedSize(groupId, "terminal") : undefined;
  const dismissSize = (pane: PaneId, size: number) => {
    if (pane !== "terminal") return Math.max(size, limits[pane]?.minSize ?? 0);
    return terminalSize !== undefined && terminalSize >= TERMINAL_MIN_SIZE ? terminalSize : size;
  };
  const dismissKey = JSON.stringify(
    rendered.flatMap((child) =>
      isLeaf(child) && (child.pane === "assistant" || child.pane === "terminal")
        ? [[child.pane, dismissSize(child.pane, shareOf(child))] as const]
        : [],
    ),
  );
  const { onAssistantDismiss, onTerminalDismiss } = config;
  const dismissibles = useMemo<DismissiblePanel[]>(
    () =>
      (JSON.parse(dismissKey) as [PaneId, number][]).map(([id, defaultSize]) => ({
        id,
        defaultSize,
        onDismiss: id === "terminal" ? onTerminalDismiss : onAssistantDismiss,
      })),
    [dismissKey, onAssistantDismiss, onTerminalDismiss],
  );
  const layout = useDismissiblePanelLayout(groupRef, groupId, order, visibleOrder, limits, dismissibles);
  const separatorKeys = useSeparatorKeyboard(groupRef, limits);
  const onKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      resizingByKey.current = true;
      try {
        separatorKeys(event);
      } finally {
        resizingByKey.current = false;
      }
    },
    [separatorKeys],
  );
  const { onLayoutChange: trackDismissed } = layout;
  const reported = useRef<Layout | null>(null);
  const pdfShown = config.shown.pdf;
  const pdfHere = node.children.some((child) => isLeaf(child) && child.pane === "pdf") ? "pdf" : null;
  const pdfShownNow = useRef(pdfShown);
  pdfShownNow.current = pdfShown;
  const pdfWas = useRef(pdfShown);
  const withPdf = useRef<Layout | null>(null);
  const pending = useRef<Layout | null>(null);
  const settle = useCallback(() => {
    const group = groupRef.current;
    const target = pending.current;
    if (!group || !target) return;
    const next = layoutToSettle(group.getLayout(), target, pdfHere, pdfShownNow.current);
    if (next === "wait") return;
    pending.current = null;
    if (next) group.setLayout(next);
  }, [pdfHere]);
  const heir = rendered.find((child) => panesOf(child).includes("editor"));
  const heirId = heir ? panelIdOf(heir) : null;
  const sidebarPixels = useRef<number | null>(null);
  const resizingByKey = useRef(false);
  const groupElement = useRef<HTMLDivElement | null>(null);
  const keeping = useRef({ row, heirId, limits });
  keeping.current = { row, heirId, limits };
  const panelArea = useCallback(() => {
    const element = groupElement.current;
    if (!element) return 0;
    const extent = (box: DOMRect) => (keeping.current.row ? box.width : box.height);
    let area = extent(element.getBoundingClientRect());
    for (const separator of element.querySelectorAll(":scope > [data-separator]")) {
      const { marginLeft, marginRight, marginTop, marginBottom } = getComputedStyle(separator);
      const margins = keeping.current.row ? [marginLeft, marginRight] : [marginTop, marginBottom];
      area -= margins.reduce((sum, margin) => sum + (Number.parseFloat(margin) || 0), extent(separator.getBoundingClientRect()));
    }
    return area;
  }, []);
  const sidebarPixelsIn = useCallback(
    (next: Layout) => {
      if (!keeping.current.row || next.sidebar === undefined) return null;
      const area = panelArea();
      return area > 0 ? { pixels: (next.sidebar * area) / 100, area } : null;
    },
    [panelArea],
  );
  const restoreSidebarWidth = useCallback((bounds = keeping.current.limits) => {
    const group = groupRef.current;
    const kept = sidebarPixels.current;
    if (!group || kept === null) return;
    const current = group.getLayout();
    const measured = sidebarPixelsIn(current);
    if (!measured || Math.abs(measured.pixels - kept) < 1) return;
    const absorber = keeping.current.heirId;
    const target = keptAtPixels(current, "sidebar", kept, measured.area, absorber ?? largestOther(current, "sidebar") ?? "", bounds);
    if (target) group.setLayout(target);
  }, [sidebarPixelsIn]);
  const keepSidebarWidth = useCallback(
    (next: Layout) => {
      const measured = sidebarPixelsIn(next);
      if (!measured) return;
      const dragging = groupElement.current?.querySelector(':scope > [data-separator="active"]') != null;
      if (sidebarPixels.current === null || dragging || resizingByKey.current) {
        sidebarPixels.current = measured.pixels;
        return;
      }
      if (Math.abs(measured.pixels - sidebarPixels.current) >= 1) queueMicrotask(() => restoreSidebarWidth());
    },
    [restoreSidebarWidth, sidebarPixelsIn],
  );
  const { onLayoutChanged: persistLayout } = layout;
  const onLayoutChanged = useCallback(
    (next: Layout, meta: LayoutChangedMeta) => {
      if (meta.isUserInteraction) {
        const measured = sidebarPixelsIn(next);
        if (measured) sidebarPixels.current = measured.pixels;
      }
      persistLayout(next, meta);
    },
    [persistLayout, sidebarPixelsIn],
  );
  useLayoutEffect(() => {
    queueMicrotask(() => restoreSidebarWidth(limits));
  }, [limits, restoreSidebarWidth]);
  const onLayoutChange = useCallback(
    (next: Layout) => {
      reported.current = next;
      reportSplitSizes(node.id, next);
      trackDismissed(next);
      if (pending.current) queueMicrotask(settle);
      else if (pdfShownNow.current && pdfWas.current) withPdf.current = next;
      keepSidebarWidth(next);
    },
    [keepSidebarWidth, node.id, settle, trackDismissed],
  );
  useLayoutEffect(() => {
    const was = pdfWas.current;
    pdfWas.current = pdfShown;
    const before = withPdf.current;
    if (was === pdfShown || !before) return;
    if (pdfShown) pending.current = before;
    else pending.current = heirId ? handedOver(before, "pdf", heirId) : null;
    settle();
  }, [heirId, pdfShown, settle]);
  useEffect(() => () => forgetSplitSizes(node.id, reported.current), [node.id]);
  const holdsSidebar = row && rendered.some((child) => isLeaf(child) && child.pane === "sidebar");
  const sidebarWidth = fileSidebarWidth(config.appFontSize);
  const sidebarDefault = share(sidebarWidth, groupPx, 15, 65);
  const openAtDefaultWidth = useCallback(() => {
    sidebarPixels.current = sidebarWidth;
  }, [sidebarWidth]);
  const { projectId } = config;
  const firstOpening = useCallback(
    () => projectId === null || usePaneLayoutStore.getState().takeSidebarOpening(projectId),
    [projectId],
  );
  useOpenAtDefaultWidth({
    panelRef: sidebarRef,
    open: holdsSidebar,
    groupWidth: groupPx,
    defaultSize: sidebarDefault,
    firstOpening,
    beforeResize: openAtDefaultWidth,
  });
  useEffect(() => {
    if (!root) return;
    return () => {
      if (useFilesStore.getState().projectId !== projectId) usePaneLayoutStore.getState().forgetSidebarOpening();
    };
  }, [projectId, root]);
  const fill = rendered.reduce<PaneNode | undefined>(
    (best, child) => (best === undefined || shareOf(child) > shareOf(best) ? child : best),
    undefined,
  );

  const defaultSizeOf = (child: PaneNode): number | undefined => {
    if (child === fill) return undefined;
    if (!isLeaf(child)) return shareOf(child);
    if (child.pane === "sidebar" && row) return sidebarDefault;
    return child.pane === "assistant" || child.pane === "terminal" ? dismissSize(child.pane, shareOf(child)) : shareOf(child);
  };

  const sizingOf = (child: PaneNode) => {
    return row && holdsSidebarWidth(child) ? { groupResizeBehavior: "preserve-pixel-size" as const } : {};
  };

  const panelFor = (child: PaneNode) => {
    const id = panelIdOf(child);
    const defaultSize = defaultSizeOf(child);
    const pane = isLeaf(child) ? child.pane : null;
    const hold = slide.holds.get(id);
    return (
      <Panel
        key={id}
        panelRef={pane === "sidebar" ? sidebarRef : undefined}
        id={id}
        defaultSize={defaultSize === undefined ? undefined : percent(defaultSize)}
        {...panelLimitProps(limits[id] ?? {})}
        {...sizingOf(child)}
        style={PANEL_STYLE}
        className={panelClass(pane, hold !== undefined, row, hold?.end === true)}
      >
        {pane ? (
          <KeptAliveSlot
            host={config.hosts[pane]}
            className={cn("h-full min-h-0 min-w-0", hold && "shrink-0 grow")}
            style={heldSize(hold, row)}
            data-pane={pane}
            role={pane === "editor" ? "main" : "region"}
            aria-label={paneRegionLabel(pane)}
          />
        ) : (
          <PaneTreeGroup key={(child as PaneSplit).id} node={child as PaneSplit} held={heldSize(hold, row)} />
        )}
      </Panel>
    );
  };

  const Handle = row ? VHandle : HHandle;
  const panels = rendered.flatMap((child, index) => {
    const panel = panelFor(child);
    const previous = rendered[index - 1];
    if (!previous) return [panel];
    const id = separatorIdAfter(node, previous);
    const label = i18n.t(($) => $.workspace.explorer.resizeSections, {
      first: nodeLabel(previous, config.shown),
      second: nodeLabel(child, config.shown),
    });
    return [<Handle key={id} id={id} label={label} onKeyDownCapture={onKeyDown} />, panel];
  });
  insertLeavingPanes(panels, slide.leaving, row, config.hosts);

  return (
    <Group
      key={placement}
      groupRef={groupRef}
      elementRef={elementRef}
      orientation={row ? "horizontal" : "vertical"}
      defaultLayout={layout.defaultLayout}
      onLayoutChange={onLayoutChange}
      onLayoutChanged={onLayoutChanged}
      resizeTargetMinimumSize={config.separatorHitArea}
      className={cn(root ? "min-h-0 min-w-0 flex-1" : "h-full min-h-0 min-w-0", held && "shrink-0 grow")}
      style={held}
    >
      {panels}
    </Group>
  );
}
