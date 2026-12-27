import { Fragment, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from "react";
import { useTranslation } from "react-i18next";
import {
  Accessibility,
  ChevronDown,
  ChevronUp,
  CircleArrowDown,
  ClipboardCopy,
  Columns2,
  Contrast,
  Download,
  FileText,
  Globe,
  Highlighter,
  Layers,
  ListTree,
  Maximize,
  Minimize,
  MoveVertical,
  PanelTopClose,
  PanelTopOpen,
  Presentation,
  RectangleVertical,
  RefreshCw,
  RotateCw,
  Save,
  Search,
  Settings2,
  SquareArrowOutUpRight,
  SquareDashedMousePointer,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageStepper, pageStepperWidth } from "@/components/ui/page-stepper";
import { Switch } from "@/components/ui/switch";
import { TabIndicator } from "@/components/ui/tab-indicator";
import { Tooltip } from "@/components/ui/tooltip";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import {
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@/components/ui/dropdown-menu";
import { textWidth } from "@/components/ui/text-width";
import {
  DROPDOWN_TRIGGER_WIDTH,
  ICON_BUTTON_WIDTH,
  MENU_ICON,
  ToolbarMenuButton,
  ToolbarMenuItem,
  ToolbarMore,
  ToolbarSubMenu,
  groupControl,
  useToolbarFit,
  type ToolbarControl,
} from "@/components/ui/toolbar-overflow";
import type { PdfLayout, PdfViewerHandle } from "@/components/pdf/PdfViewer";
import { i18n } from "@/i18n";
import { formatNumber } from "@/lib/intl";
import { intentProps } from "@/lib/preloadable";
import type { ReviewViewChoice } from "@/features/pdf-review/store";
import { ReviewViewSwitch } from "./pdf-review-view";
import type { PdfSyncToggle } from "./use-pdf-sync";
import type { PdfAnnotationsToolbar } from "./use-pdf-annotations";
import { Spinner } from "@/components/ui/spinner";

type Setter<T> = Dispatch<SetStateAction<T>>;
export interface PdfToolbarControlsProps {
  reviewView?: { choice: ReviewViewChoice; fits: boolean; onChoose: (choice: ReviewViewChoice) => void } | null;
  isImage: boolean;
  hasDocument: boolean;
  numPages: number;
  page: number;
  pageInput: string;
  setPageInput: Setter<string>;
  jumpToPage: () => void;
  pdfRef: RefObject<PdfViewerHandle | null>;
  layout: PdfLayout;
  shownPages: readonly number[];
  setLayout: (layout: PdfLayout) => void;
  outlineOpen: boolean;
  setOutlineOpen: Setter<boolean>;
  searchOpen: boolean;
  setSearchOpen: Setter<boolean>;
  searchInputRef: RefObject<HTMLInputElement | null>;
  setSearchInput: Setter<string>;
  exporting?: boolean;
  exportDisplayedPreview?: () => void;
  downloadActionLabel?: () => string;
  onSave?: () => void;
  pdfSync?: PdfSyncToggle | null;
  inverted: boolean;
  setInverted: (value: boolean) => void;
  screenReaderMode: boolean;
  setScreenReaderMode: Setter<boolean>;
  rotationPending: boolean;
  onRotate: () => void;
  isFs: boolean;
  setFsToolbarHidden: Setter<boolean>;
  toggleFullscreen: () => void;
  detached?: boolean;
  onWindow?: () => void;
  onPresent?: (mode: PresentMode) => void;
  onOpenInBrowser?: () => void;
  onCopyPath?: () => void;
  webPage?: boolean;
  /** Live pages: no layouts, rotation, reader view or files of their own. */
  live?: boolean;
  scrollSync?: PdfWindowToggle | null;
  annotations?: PdfAnnotationsToolbar | null;
  pageHidden?: boolean;
  keepAbove?: PdfWindowToggle | null;
}

export interface PdfWindowToggle {
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
}

function SwitchMenuItem({
  icon,
  label,
  checked,
  disabled = false,
  title,
  testId,
  onToggle,
}: Readonly<{
  icon: ReactNode;
  label: string;
  checked: boolean;
  disabled?: boolean;
  title?: string;
  testId?: string;
  onToggle: () => void;
}>) {
  return (
    <DropdownMenuItem
      role="menuitemcheckbox"
      aria-checked={checked}
      disabled={disabled}
      title={title}
      data-testid={testId}
      className="justify-between gap-4"
      onSelect={(event) => {
        event.preventDefault();
        onToggle();
      }}
    >
      <span className="flex items-center gap-2 whitespace-nowrap">
        {icon}
        {label}
      </span>
      <Switch checked={checked} tabIndex={-1} aria-hidden className="pointer-events-none" />
    </DropdownMenuItem>
  );
}

export type PresentMode = "start" | "page" | "presenter";

export const PRESENT_MODES: readonly { mode: PresentMode; label: () => string }[] = [
  { mode: "start", label: () => i18n.t(($) => $.preview.presentation.presentFromStart) },
  { mode: "page", label: () => i18n.t(($) => $.preview.presentation.presentFromPage) },
  { mode: "presenter", label: () => i18n.t(($) => $.preview.presentation.presentWithPresenter) },
];

const PAGE_LAYOUTS: readonly {
  value: PdfLayout;
  label: () => string;
  icon: typeof RectangleVertical;
}[] = [
  {
    value: "single",
    label: () => i18n.t(($) => $.preview.pageLayout.single),
    icon: RectangleVertical,
  },
  {
    value: "double",
    label: () => i18n.t(($) => $.preview.pageLayout.double),
    icon: Columns2,
  },
];

const KEPT = {
  hideToolbar: 1,
  keepAbove: 2,
  browser: 3,
  present: 4,
  layout: 5,
  rotate: 6,
  reader: 7,
  window: 8,
  fullscreen: 9,
  invert: 10,
  list: 14,
  region: 16,
  export: 20,
  outline: 30,
  search: 40,
  pages: 50,
  view: 60,
} as const;
const PAGES_MARGIN = 6;
const SEGMENT_CHROME = 34;
const SEGMENT_ICON = 26;
const SEGMENTS_FRAME = 8;

export function PdfToolbarControls({
  reviewView = null, isImage, hasDocument, numPages, page, pageInput, setPageInput, jumpToPage, pdfRef, layout, shownPages, setLayout, outlineOpen, setOutlineOpen, searchOpen, setSearchOpen, searchInputRef, setSearchInput,  exporting = false, exportDisplayedPreview, downloadActionLabel, onSave, pdfSync = null, inverted, setInverted, screenReaderMode, setScreenReaderMode, rotationPending, onRotate, isFs, setFsToolbarHidden, toggleFullscreen, detached = false, onWindow, onPresent, onOpenInBrowser, onCopyPath, webPage = false, live = false, annotations = null, pageHidden = false, keepAbove = null, scrollSync = null
}: Readonly<PdfToolbarControlsProps>) {
  const pdfShown = hasDocument && !webPage;
  const { t } = useTranslation(["preview", "ai", "annotations"]);
  const iconControl = (
    id: string,
    Icon: LucideIcon,
    label: string,
    onClick: () => void,
    options: {
      disabled?: boolean;
      active?: boolean;
      lit?: boolean;
      intent?: string;
      kept?: number;
      count?: number;
    } = {},
  ): ToolbarControl => {
    const total = options.count ?? 0;
    const counted = total > 99 ? "99+" : formatNumber(total);
    return {
      id,
      foldOrder: options.kept,
      active: options.active,
      width: ICON_BUTTON_WIDTH,
      render: () => (
        <span className="relative flex items-center self-stretch">
          <Tooltip label={label}>
            <Button
              variant="ghost"
              size="icon"
              className="relative size-7"
              disabled={options.disabled}
              onClick={onClick}
              aria-label={total > 0 ? `${label} ${formatNumber(total)}` : label}
              aria-pressed={options.active}
              {...(options.intent ? intentProps(options.intent) : {})}
            >
              <Icon className="size-3.5" />
              {total > 0 ? (
                <Badge aria-hidden size="count">
                  {counted}
                </Badge>
              ) : null}
            </Button>
          </Tooltip>
          {(options.lit ?? options.active) ? <TabIndicator className="bottom-0" /> : null}
        </span>
      ),
      renderMenu: () => (
        <ToolbarMenuItem
          key={id}
          icon={Icon}
          label={label}
          badge={
            total > 0 ? (
              <Badge aria-hidden size="sm">
                {counted}
              </Badge>
            ) : undefined
          }
          checked={options.active}
          disabled={options.disabled}
          onSelect={onClick}
        />
      ),
    };
  };

  const fileMenuItems = (): ReactNode[] => {
    let saveLabel = t(($) => $.preview.actions.savePdf);
    if (isImage) saveLabel = t(($) => $.preview.actions.saveImage);
    if (webPage) saveLabel = t(($) => $.preview.actions.saveHtml);

    const saveItems = (save: () => void) => (
      <Fragment key="save">
        <ToolbarMenuItem icon={Save} label={saveLabel} disabled={!hasDocument} onSelect={save} />
        {pdfSync && !isImage ? (
          <>
            <SwitchMenuItem
              icon={<RefreshCw className={MENU_ICON} />}
              label={webPage ? t(($) => $.preview.sync.toggleHtml) : t(($) => $.preview.sync.toggle)}
              checked={pdfSync.enabled}
              disabled={pdfSync.busy}
              title={pdfSync.path ?? undefined}
              testId="preview-sync-toggle"
              onToggle={() => pdfSync.setEnabled(!pdfSync.enabled)}
            />
            {pdfSync.note ? <p className="max-w-64 px-2 pb-1.5 text-xs text-muted-foreground">{pdfSync.note}</p> : null}
          </>
        ) : null}
      </Fragment>
    );

    let downloadLabel = t(($) => $.preview.actions.downloadPdf);
    if (isImage) downloadLabel = t(($) => $.preview.actions.downloadImage);
    if (webPage) downloadLabel = t(($) => $.preview.actions.downloadPageAsPdf);

    const items: ReactNode[] = [];
    if (exportDisplayedPreview) {
      const download = exportDisplayedPreview;
      items.push(
        <ToolbarMenuItem
          key="download"
          icon={CircleArrowDown}
          label={downloadActionLabel?.() ?? downloadLabel}
          disabled={!hasDocument || exporting}
          onSelect={() => void download()}
        />,
      );
    }
    if (onSave) items.push(saveItems(onSave));
    if (onCopyPath) {
      items.push(
        <ToolbarMenuItem
          key="copy-path"
          icon={ClipboardCopy}
          label={t(($) => $.preview.actions.copyPath)}
          disabled={!hasDocument}
          onSelect={onCopyPath}
        />,
      );
    }
    return items;
  };
  const fileItems = fileMenuItems();

  const refreshSync = (open: boolean) => {
    if (open) pdfSync?.refresh();
  };
  const exportLabel = t(($) => $.preview.toolbar.export);
  const paged = pdfShown && !isImage && !pageHidden;

  const outlineTools = (): ToolbarControl[] => {
    const tools: ToolbarControl[] = [];
    if (paged) {
      tools.push(
        iconControl("outline", ListTree, t(($) => $.preview.outline.open), () => setOutlineOpen((open) => !open), {
          active: outlineOpen,
          intent: "pdf-outline",
          kept: KEPT.outline,
        }),
        iconControl(
          "search",
          Search,
          t(($) => $.preview.search.open),
          () => {
            setSearchOpen((open) => {
              const next = !open;
              if (next) {
                requestAnimationFrame(() => searchInputRef.current?.focus({ preventScroll: true }));
              } else {
                setSearchInput("");
              }
              return next;
            });
          },
          { active: searchOpen, kept: KEPT.search },
        ),
      );
    }

    if (annotations && paged) {
      tools.push(
        iconControl("annotate-region", SquareDashedMousePointer, t(($) => $.annotations.toolbar.region), annotations.toggleRegionMode, {
          active: annotations.regionMode,
          kept: KEPT.region,
        }),
        iconControl("annotations", Highlighter, t(($) => $.annotations.panel.title), annotations.toggle, {
          active: annotations.shown,
          count: annotations.count,
          kept: KEPT.list,
        }),
      );
    }
    return tools;
  };

  const reviewTools = (): ToolbarControl[] => {
    const tools: ToolbarControl[] = [];
    if (reviewView) {
      const views = [
        { value: "preview", label: t(($) => $.annotations.review.view.preview) },
        { value: "diff", label: t(($) => $.annotations.review.view.diff) },
        { value: "both", label: t(($) => $.annotations.review.view.both) },
      ] as const;
      const switcher = (compact: boolean) => (
        <ReviewViewSwitch choice={reviewView.choice} fits={reviewView.fits} compact={compact} onChoose={reviewView.onChoose} />
      );
      tools.push({
        id: "review-view",
        foldOrder: KEPT.view,
        width: SEGMENTS_FRAME + views.reduce((sum, view) => sum + SEGMENT_CHROME + textWidth(view.label), 0),
        render: () => switcher(false),
        collapsed: { width: SEGMENTS_FRAME + views.length * SEGMENT_ICON, render: () => switcher(true) },
        renderMenu: () => (
          <ToolbarSubMenu key="review-view" icon={Columns2} label={t(($) => $.annotations.review.view.label)}>
            <DropdownMenuRadioGroup value={reviewView.choice} onValueChange={(value) => reviewView.onChoose(value as ReviewViewChoice)}>
              {views.map((view) => (
                <DropdownMenuRadioItem key={view.value} value={view.value} disabled={view.value === "both" && !reviewView.fits}>
                  {view.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </ToolbarSubMenu>
        ),
      });
    }
    return tools;
  };

  const pageTools = (): ToolbarControl[] => {
    const tools: ToolbarControl[] = [];
    if (numPages > 0 && !isImage && !webPage && !pageHidden) {
      const first = shownPages[0] ?? page;
      const last = shownPages.at(-1) ?? page;
      const ofTotal = t(($) => $.preview.pages.ofTotal, { total: numPages });
      const pages = (compact: boolean) => (
        <PageStepper
          className="mx-1.5"
          page={page}
          pages={numPages}
          shown={shownPages}
          value={pageInput}
          onValueChange={setPageInput}
          onCommit={jumpToPage}
          onGo={(next) => pdfRef.current?.gotoPage(next)}
          compact={compact}
          labels={{
            previous: t(($) => $.preview.pages.previous),
            next: t(($) => $.preview.pages.next),
            number: t(($) => $.preview.pages.number),
            total: ofTotal,
            summary: t(($) => $.preview.pages.pageOfTotal, { page, total: numPages }),
          }}
        />
      );
      tools.push({
        id: "page-nav",
        foldOrder: KEPT.pages,
        width: pageStepperWidth(numPages, ofTotal) + 2 * PAGES_MARGIN,
        render: () => pages(false),
        collapsed: { width: pageStepperWidth(numPages, null) + 2 * PAGES_MARGIN, render: () => pages(true) },
        renderMenu: () => (
          <ToolbarSubMenu key="page-nav" icon={FileText} label={t(($) => $.preview.pages.pageOfTotal, { page, total: numPages })}>
            <ToolbarMenuItem
              icon={ChevronUp}
              label={t(($) => $.preview.pages.previous)}
              disabled={first <= 1}
              onSelect={() => pdfRef.current?.gotoPage(first - 1)}
            />
            <ToolbarMenuItem
              icon={ChevronDown}
              label={t(($) => $.preview.pages.next)}
              disabled={last >= numPages}
              onSelect={() => pdfRef.current?.gotoPage(last + 1)}
            />
          </ToolbarSubMenu>
        ),
      });
    }
    return tools;
  };

  const displayTools = (): ToolbarControl[] => {
    const invertLabel = webPage ? t(($) => $.preview.actions.invertPage) : t(($) => $.preview.actions.invert);
    const tools: ToolbarControl[] = [];
    if (!pageHidden) {
      tools.push(
        iconControl("invert", Contrast, invertLabel, () => setInverted(!inverted), {
          disabled: !hasDocument,
          active: inverted,
          kept: KEPT.invert,
        }),
        iconControl(
          "fullscreen",
          isFs ? Minimize : Maximize,
          isFs ? t(($) => $.preview.actions.exitFullscreen) : t(($) => $.preview.actions.fullscreen),
          toggleFullscreen,
          { disabled: !hasDocument, lit: isFs, kept: KEPT.fullscreen },
        ),
      );
    }

    if (isFs) {
      tools.push(
        iconControl("hide-toolbar", PanelTopClose, t(($) => $.preview.actions.hideToolbar), () => setFsToolbarHidden(true), {
          kept: KEPT.hideToolbar,
        }),
      );
    }
    return tools;
  };

  const windowTools = (): ToolbarControl[] => {
    const tools: ToolbarControl[] = [];
    if (!isFs && onWindow) {
      tools.push(
        iconControl(
          "open-window",
          detached ? PanelTopClose : SquareArrowOutUpRight,
          detached ? t(($) => $.ai.shell.dockBack) : t(($) => $.preview.actions.openWindow),
          onWindow,
          { disabled: !hasDocument, kept: KEPT.window },
        ),
      );
    }

    if (keepAbove) {
      tools.push(
        iconControl("keep-above", Layers, t(($) => $.preview.actions.keepAbove), () => keepAbove.setEnabled(!keepAbove.enabled), {
          active: keepAbove.enabled,
          kept: KEPT.keepAbove,
        }),
      );
    }
    return tools;
  };

  const readingTools = (): ToolbarControl[] => {
    const tools: ToolbarControl[] = [];
    if (!pageHidden && !isImage && !webPage && !live) {
      tools.push(
        iconControl("reader", Accessibility, t(($) => $.preview.actions.readerView), () => setScreenReaderMode(!screenReaderMode), {
          disabled: !hasDocument,
          active: screenReaderMode,
          kept: KEPT.reader,
        }),
        ...(scrollSync
          ? [
              iconControl("scroll-sync", MoveVertical, t(($) => $.preview.actions.scrollSync), () => scrollSync.setEnabled(!scrollSync.enabled), {
                disabled: !hasDocument,
                active: scrollSync.enabled,
                kept: KEPT.reader,
              }),
            ]
          : []),
        iconControl("rotate", RotateCw, t(($) => $.preview.actions.rotate), onRotate, {
          disabled: !hasDocument || rotationPending,
          kept: KEPT.rotate,
        }),
      );
    }

    if (!pageHidden && numPages > 1 && !isImage && !webPage && !live) {
      tools.push({
        ...groupControl(
          "layout",
          PAGE_LAYOUTS.map(({ value, label, icon }) =>
            iconControl(`layout-${value}`, icon, label(), () => setLayout(value), { active: layout === value }),
          ),
          false,
        ),
        foldOrder: KEPT.layout,
      });
    }
    return tools;
  };

  const shareTools = (): ToolbarControl[] => {
    const tools: ToolbarControl[] = [];
    if (!pageHidden && onPresent && pdfShown && !isImage && numPages > 0) {
      const presentLabel = t(($) => $.preview.presentation.present);
      const presentModes = PRESENT_MODES.map(({ mode: start, label }) => (
        <DropdownMenuItem key={start} onSelect={() => onPresent(start)}>
          {label()}
        </DropdownMenuItem>
      ));
      tools.push({
        id: "present",
        foldOrder: KEPT.present,
        width: DROPDOWN_TRIGGER_WIDTH,
        render: () => (
          <ToolbarMenuButton
            label={presentLabel}
            icon={<Presentation aria-hidden className="size-3.5" />}
            align="end"
            contentClassName="min-w-56"
          >
            {presentModes}
          </ToolbarMenuButton>
        ),
        renderMenu: () => (
          <ToolbarSubMenu key="present" icon={Presentation} label={presentLabel}>
            {presentModes}
          </ToolbarSubMenu>
        ),
      });
    }

    if (!pageHidden && onOpenInBrowser) {
      tools.push(iconControl("open-browser", Globe, t(($) => $.preview.html.open), onOpenInBrowser, { kept: KEPT.browser }));
    }

    if (fileItems.length > 0) {
      tools.push({
        id: "export",
        foldOrder: KEPT.export,
        width: DROPDOWN_TRIGGER_WIDTH,
        render: () => (
          <ToolbarMenuButton
            label={exportLabel}
            icon={exporting ? <Spinner size="sm" /> : <Download aria-hidden className="size-3.5" />}
            align="end"
            onOpenChange={refreshSync}
            contentClassName="min-w-56"
          >
            {fileItems}
          </ToolbarMenuButton>
        ),
        renderMenu: () => (
          <ToolbarSubMenu key="export" icon={Download} label={exportLabel}>
            {fileItems}
          </ToolbarSubMenu>
        ),
      });
    }
    return tools;
  };

  const tools = [
    ...outlineTools(),
    ...reviewTools(),
    ...pageTools(),
    ...displayTools(),
    ...windowTools(),
    ...readingTools(),
    ...shareTools(),
  ];
  const { containerRef, shown, hidden, collapsed } = useToolbarFit(tools, { showAllUntilMeasured: true });

  return (
    <div
      data-tour="project-preview-zoom"
      ref={containerRef}
      className="-mb-px flex min-w-px flex-1 items-stretch self-stretch overflow-hidden"
    >
      <div className="mx-auto flex shrink-0 items-center gap-0.5">
        {shown.map((control) => (
          <Fragment key={control.id}>{collapsed && control.collapsed ? control.collapsed.render() : control.render()}</Fragment>
        ))}
        {hidden.length > 0 ? <ToolbarMore label={t(($) => $.preview.toolbar.more)} hidden={hidden} onOpenChange={refreshSync} /> : null}
      </div>
    </div>
  );
}

export function PdfSettingsButton({ onClick, children }: Readonly<{ onClick: () => void; children?: ReactNode }>) {
  const { t } = useTranslation(["preview"]);
  return (
    <div className="ml-auto flex shrink-0 items-center gap-1">
      {children}
      <TooltipIconButton label={t(($) => $.preview.actions.settings)} onClick={onClick}>
        <Settings2 className="size-3.5" />
      </TooltipIconButton>
    </div>
  );
}

export function PdfShowToolbarButton({ onShow }: Readonly<{ onShow: () => void }>) {
  const { t } = useTranslation(["preview"]);
  return (
    <Tooltip label={t(($) => $.preview.actions.showToolbar)}>
      <button
        type="button"
        onClick={onShow}
        aria-label={t(($) => $.preview.actions.showToolbar)}
        className="absolute right-3 top-3 z-20 flex size-8 items-center justify-center rounded-full bg-black/40 text-white/80 backdrop-blur transition-colors hover:bg-black/60 hover:text-white"
      >
        <PanelTopOpen className="size-4" />
      </button>
    </Tooltip>
  );
}
