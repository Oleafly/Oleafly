import { Fragment, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from "react";
import { useTranslation } from "react-i18next";
import {
  Accessibility,
  ChevronDown,
  ChevronUp,
  CircleArrowDown,
  ClipboardCopy,
  Columns2,
  Contrast,
  EyeOff,
  FileText,
  Globe,
  Layers,
  ListTree,
  Maximize,
  Minimize,
  MoreHorizontal,
  PanelTopClose,
  PanelTopOpen,
  PencilLine,
  Presentation,
  RectangleVertical,
  RefreshCw,
  RotateCw,
  Save,
  Search,
  Settings2,
  SquareArrowOutUpRight,
  SquareDashedMousePointer,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { SlidingHighlight } from "@/components/ui/sliding-highlight";
import { Tooltip } from "@/components/ui/tooltip";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem,
  DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuPortal,
  DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent,
  DropdownMenuSubTrigger, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useRootFontSize } from "@/components/ui/text-width";
import { DIVIDER_WIDTH, ICON_BUTTON_WIDTH, fitCount, useAvailableWidth, type ToolbarControl } from "@/components/ui/toolbar-overflow";
import type { PdfLayout, PdfRotation, PdfViewerHandle } from "@/components/pdf/PdfViewer";
import { i18n } from "@/i18n";
import { intentProps } from "@/lib/preloadable";
import { cn } from "@/lib/utils";
import { MAX_PREVIEW_SCALE, MIN_PREVIEW_SCALE } from "./preview-zoom";
import type { PdfSyncToggle } from "./use-pdf-sync";
import type { PdfAnnotationsToolbar } from "./use-pdf-annotations";
import { Spinner } from "@/components/ui/spinner";

type Setter<T> = Dispatch<SetStateAction<T>>;
export interface PdfToolbarControlsProps {
  isImage: boolean;
  hasDocument: boolean;
  numPages: number;
  page: number;
  pageInput: string;
  setPageInput: Setter<string>;
  jumpToPage: () => void;
  pdfRef: RefObject<PdfViewerHandle | null>;
  layout: PdfLayout;
  setLayout: Setter<PdfLayout>;
  outlineOpen: boolean;
  setOutlineOpen: Setter<boolean>;
  searchOpen: boolean;
  setSearchOpen: Setter<boolean>;
  searchInputRef: RefObject<HTMLInputElement | null>;
  setSearchInput: Setter<string>;
  scale: number;
  setScale: Setter<number>;
  setClampedScale: (scale: number) => void;
  userZoom: (mutate: () => void) => void;
  fitPreview: (mode: "width" | "height") => void;
  exporting?: boolean;
  exportDisplayedPreview?: () => void;
  downloadActionLabel?: () => string;
  onSave?: () => void;
  pdfSync?: PdfSyncToggle | null;
  inverted: boolean;
  setInverted: (value: boolean) => void;
  screenReaderMode: boolean;
  setScreenReaderMode: Setter<boolean>;
  rotation: PdfRotation;
  rotationPending: boolean;
  onRotate: () => void;
  isFs: boolean;
  setFsToolbarHidden: Setter<boolean>;
  toggleFullscreen: () => void;
  detached?: boolean;
  onWindow?: () => void;
  onSettings?: () => void;
  onPresent?: (mode: PresentMode) => void;
  onOpenInBrowser?: () => void;
  onCopyPath?: () => void;
  webPage?: boolean;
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
  onToggle,
}: Readonly<{ icon: ReactNode; label: string; checked: boolean; disabled?: boolean; title?: string; onToggle: () => void }>) {
  return (
    <DropdownMenuItem
      role="menuitemcheckbox"
      aria-checked={checked}
      disabled={disabled}
      title={title}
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

const ZOOM_PRESETS = [0.25, 0.5, 0.75, 1, 1.5, 2, 4];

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

export function PdfToolbarControls({
  isImage, hasDocument, numPages, page, pageInput, setPageInput, jumpToPage, pdfRef, layout, setLayout, outlineOpen, setOutlineOpen, searchOpen, setSearchOpen, searchInputRef, setSearchInput, scale, setScale, setClampedScale, userZoom, fitPreview, exporting = false, exportDisplayedPreview, downloadActionLabel, onSave, pdfSync = null, inverted, setInverted, screenReaderMode, setScreenReaderMode, rotation, rotationPending, onRotate, isFs, setFsToolbarHidden, toggleFullscreen, detached = false, onWindow, onSettings, onPresent, onOpenInBrowser, onCopyPath, webPage = false, annotations = null, pageHidden = false, keepAbove = null
}: Readonly<PdfToolbarControlsProps>) {
  const pdfShown = hasDocument && !webPage;
  const { t } = useTranslation(["preview", "ai", "annotations"]);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const { containerRef: pdfToolbarRef, availableWidth: pdfToolbarWidth } =
    useAvailableWidth();
  const rem = useRootFontSize();
  const iconControl = (
    id: string,
    Icon: typeof ZoomIn,
    label: string,
    onClick: () => void,
    options: {
      disabled?: boolean;
      active?: boolean;
      tooltip?: string;
      busy?: boolean;
      intent?: string;
    } = {},
  ): ToolbarControl => ({
    id,
    width: ICON_BUTTON_WIDTH,
    render: () => (
      <Tooltip label={options.tooltip ?? label}>
        <Button
          variant="ghost"
          size="icon"
          className={cn("size-7", options.active && "bg-accent text-foreground")}
          disabled={options.disabled || options.busy}
          onClick={onClick}
          aria-label={label}
          aria-busy={options.busy || undefined}
          aria-pressed={options.active}
          {...(options.intent ? intentProps(options.intent) : {})}
        >
          {options.busy ? (
            <Spinner size="sm" />
          ) : (
            <Icon className="size-3.5" />
          )}
        </Button>
      </Tooltip>
    ),
    renderMenu: () => (
      <DropdownMenuItem disabled={options.disabled} onSelect={onClick}>
        <Icon className="size-4" />
        {label}
      </DropdownMenuItem>
    ),
  });

  let saveLabel = t(($) => $.preview.actions.savePdf);
  if (isImage) saveLabel = t(($) => $.preview.actions.saveImage);
  if (webPage) saveLabel = t(($) => $.preview.actions.saveHtml);

  const saveMenuItems = (sync: PdfSyncToggle, onSave: () => void) => (
    <>
      <DropdownMenuItem disabled={!hasDocument} onSelect={onSave}>
        <Save className="size-4" />
        {saveLabel}
      </DropdownMenuItem>
      <SwitchMenuItem
        icon={<RefreshCw className="size-4" />}
        label={webPage ? t(($) => $.preview.sync.toggleHtml) : t(($) => $.preview.sync.toggle)}
        checked={sync.enabled}
        disabled={sync.busy}
        title={sync.path ?? undefined}
        onToggle={() => sync.setEnabled(!sync.enabled)}
      />
      {sync.note ? (
        <p className="max-w-64 px-2 pb-1.5 text-xs text-muted-foreground">{sync.note}</p>
      ) : null}
    </>
  );

  const saveControl = (onSave: () => void): ToolbarControl => {
    if (!pdfSync || isImage) {
      return iconControl("save", Save, saveLabel, onSave, { disabled: !hasDocument });
    }
    return {
      id: "save",
      width: ICON_BUTTON_WIDTH,
      render: () => (
        <DropdownMenu
          onOpenChange={(open) => {
            if (open) pdfSync.refresh();
          }}
        >
          <Tooltip label={saveLabel}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="size-7" aria-label={saveLabel}>
                <Save className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
          </Tooltip>
          <DropdownMenuContent align="end" className="min-w-56">
            {saveMenuItems(pdfSync, onSave)}
          </DropdownMenuContent>
        </DropdownMenu>
      ),
      renderMenu: () => <Fragment key="save">{saveMenuItems(pdfSync, onSave)}</Fragment>,
    };
  };

  const pdfDivider = (id: string): ToolbarControl => ({
    id,
    width: DIVIDER_WIDTH,
    render: () => <div className="mx-1 h-4 w-px shrink-0 bg-border" />,
    renderMenu: () => <DropdownMenuSeparator key={id} />,
  });

  const zoomOut = () =>
    userZoom(() => setScale((s) => Math.max(MIN_PREVIEW_SCALE, s - 0.2)));
  const zoomIn = () =>
    userZoom(() => setScale((s) => Math.min(MAX_PREVIEW_SCALE, s + 0.2)));
  const zoomMenuItems = () => (
    <>
      <DropdownMenuGroup>
        <DropdownMenuItem disabled={scale >= MAX_PREVIEW_SCALE} onSelect={zoomIn}>
          {t(($) => $.preview.zoom.in)}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={scale <= MIN_PREVIEW_SCALE} onSelect={zoomOut}>
          {t(($) => $.preview.zoom.out)}
        </DropdownMenuItem>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuItem onSelect={() => userZoom(() => fitPreview("width"))}>
          {t(($) => $.preview.zoom.fitToWidth)}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => userZoom(() => fitPreview("height"))}>
          {t(($) => $.preview.zoom.fitToHeight)}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => userZoom(() => setScale(1))}>
          {t(($) => $.preview.zoom.reset)}
        </DropdownMenuItem>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        {ZOOM_PRESETS.map((preset) => (
          <DropdownMenuItem
            key={preset}
            onSelect={() => userZoom(() => setClampedScale(preset))}
          >
            {t(($) => $.preview.zoom.percent, { percent: Math.round(preset * 100) })}
          </DropdownMenuItem>
        ))}
      </DropdownMenuGroup>
    </>
  );

  const buildPreviewToolbarGroups = () => {
    const layoutGroup: ToolbarControl[] = [];
    const pageGroup: ToolbarControl[] = [];
    const findGroup: ToolbarControl[] = [];
    const annotationGroup: ToolbarControl[] = [];
    const viewGroup: ToolbarControl[] = [];
    const zoomGroup: ToolbarControl[] = [];
    const inkGroup: ToolbarControl[] = [];
    const fileGroup: ToolbarControl[] = [];
    const windowGroup: ToolbarControl[] = [];
    if (numPages > 0 && !isImage && !webPage) {
      if (numPages > 1) {
        layoutGroup.push(
          {
            id: "layout",
            width: 62,
            render: () => (
              <div
                role="radiogroup"
                aria-label={t(($) => $.preview.pageLayout.group)}
                className="relative isolate flex shrink-0 items-center gap-0.5 rounded-md bg-muted/70 p-0.5"
              >
                <SlidingHighlight className="rounded-[4px] bg-background shadow-sm" />
                {PAGE_LAYOUTS.map(({ value, label, icon: Icon }) => (
                  <Tooltip key={value} label={label()}>
                    <Button
                      variant="ghost"
                      size="icon"
                      role="radio"
                      className={cn(
                        "size-6 rounded-[4px]",
                        layout === value && "text-foreground",
                      )}
                      onClick={() => setLayout(value)}
                      aria-label={label()}
                      aria-checked={layout === value}
                    >
                      <Icon className="size-3.5" />
                    </Button>
                  </Tooltip>
                ))}
              </div>
            ),
            renderMenu: () => (
              <DropdownMenuSub key="layout">
                <DropdownMenuSubTrigger>
                  <RectangleVertical className="size-4" />
                  {t(($) => $.preview.pageLayout.group)}
                </DropdownMenuSubTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuSubContent className="min-w-44">
                    <DropdownMenuRadioGroup
                      value={layout}
                      onValueChange={(value) =>
                        setLayout(value === "double" ? "double" : "single")
                      }
                    >
                      {PAGE_LAYOUTS.map(({ value, label, icon: Icon }) => (
                        <DropdownMenuRadioItem key={value} value={value}>
                          <Icon className="size-4" />
                          {label()}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuPortal>
              </DropdownMenuSub>
            ),
          },
        );
      }
      pageGroup.push(
        {
          id: "page-nav",
          width: 140,
          render: () => (
            <>
              <Tooltip label={t(($) => $.preview.pages.previous)}>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  disabled={page <= 1}
                  onClick={() => pdfRef.current?.gotoPage(page - (layout === "double" ? 2 : 1))}
                  aria-label={t(($) => $.preview.pages.previous)}
                >
                  <ChevronUp className="size-3.5" />
                </Button>
              </Tooltip>
              <div className="flex shrink-0 items-center gap-1 text-xs tabular-nums text-muted-foreground">
                <Input
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value.replace(/\D/g, ""))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      // Commit through onBlur only. Jumping here as well sends
                      // two scroll commands before the viewer can settle; the
                      // handled Enter must not reach native/default actions
                      // after the input has relinquished focus.
                      e.preventDefault();
                      e.stopPropagation();
                      e.currentTarget.blur();
                    }
                  }}
                  onBlur={jumpToPage}
                  onFocus={(e) => e.target.select()}
                  aria-label={t(($) => $.preview.pages.number)}
                  className="h-6 w-7 rounded border border-input bg-background px-0.5 py-0 text-center text-[0.6875rem] leading-none text-foreground focus:border-primary"
                />
                <span>{t(($) => $.preview.pages.ofTotal, { total: numPages })}</span>
              </div>
              <Tooltip label={t(($) => $.preview.pages.next)}>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  disabled={page >= numPages}
                  onClick={() => pdfRef.current?.gotoPage(page + (layout === "double" ? 2 : 1))}
                  aria-label={t(($) => $.preview.pages.next)}
                >
                  <ChevronDown className="size-3.5" />
                </Button>
              </Tooltip>
            </>
          ),
          renderMenu: () => (
            <DropdownMenuSub key="page-nav">
              <DropdownMenuSubTrigger>
                <FileText className="size-4" />
                {t(($) => $.preview.pages.pageOfTotal, {
                  page,
                  total: numPages,
                })}
              </DropdownMenuSubTrigger>
              <DropdownMenuPortal>
                <DropdownMenuSubContent className="min-w-44">
                  <DropdownMenuItem
                    disabled={page <= 1}
                    onSelect={() => pdfRef.current?.gotoPage(page - (layout === "double" ? 2 : 1))}
                  >
                    <ChevronUp className="size-4" />
                    {t(($) => $.preview.pages.previous)}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={page >= numPages}
                    onSelect={() => pdfRef.current?.gotoPage(page + (layout === "double" ? 2 : 1))}
                  >
                    <ChevronDown className="size-4" />
                    {t(($) => $.preview.pages.next)}
                  </DropdownMenuItem>
                </DropdownMenuSubContent>
              </DropdownMenuPortal>
            </DropdownMenuSub>
          ),
        },
      );
    }
    if (pdfShown && !isImage) {
      findGroup.push(
        iconControl(
          "outline",
          ListTree,
          t(($) => $.preview.outline.open),
          () => setOutlineOpen((open) => !open),
          { active: outlineOpen, intent: "pdf-outline" },
        ),
        iconControl("search", Search, t(($) => $.preview.search.open), () => {
          setSearchOpen((open) => {
            const next = !open;
            if (next) {
              requestAnimationFrame(() =>
                searchInputRef.current?.focus({ preventScroll: true }),
              );
            } else {
              setSearchInput("");
            }
            return next;
          });
        }, { active: searchOpen }),
      );
      if (annotations) {
        annotationGroup.push(
          iconControl(
            "annotate-region",
            SquareDashedMousePointer,
            t(($) => $.annotations.toolbar.region),
            annotations.toggleRegionMode,
            { active: annotations.regionMode },
          ),
          iconControl(
            "annotations",
            PencilLine,
            t(($) => $.annotations.toolbar.list, { n: annotations.count }),
            annotations.togglePanel,
            { active: annotations.panelOpen },
          ),
          iconControl("annotation-marks", EyeOff, t(($) => $.annotations.toolbar.hide), annotations.toggleMarks, {
            active: !annotations.marksShown,
          }),
        );
      }
    }
    if (!webPage) zoomGroup.push({
      id: "zoom",
      width: 128,
      render: () => (
        <>
          <Tooltip label={t(($) => $.preview.zoom.out)}>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              disabled={scale <= MIN_PREVIEW_SCALE}
              onClick={zoomOut}
              aria-label={t(($) => $.preview.zoom.out)}
            >
              <ZoomOut className="size-3.5" />
            </Button>
          </Tooltip>
          <DropdownMenu open={zoomMenuOpen} onOpenChange={setZoomMenuOpen}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 min-w-14 gap-1 px-1.5 text-xs tabular-nums text-muted-foreground"
                data-testid={detached ? "detached-preview-zoom" : undefined}
                aria-label={t(($) => $.preview.zoom.percentLabel, {
                  percent: Math.round(scale * 100),
                })}
                disabled={!hasDocument}
              >
                {t(($) => $.preview.zoom.percent, { percent: Math.round(scale * 100) })}
                <ChevronDown data-icon="inline-end" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="center" className="min-w-40">
              {zoomMenuItems()}
            </DropdownMenuContent>
          </DropdownMenu>
          <Tooltip label={t(($) => $.preview.zoom.in)}>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              disabled={scale >= MAX_PREVIEW_SCALE}
              onClick={zoomIn}
              aria-label={t(($) => $.preview.zoom.in)}
            >
              <ZoomIn className="size-3.5" />
            </Button>
          </Tooltip>
        </>
      ),
      renderMenu: () => (
        <DropdownMenuSub key="zoom">
          <DropdownMenuSubTrigger>
            <ZoomIn className="size-4" />
            {t(($) => $.preview.zoom.menuLabel, {
              percent: Math.round(scale * 100),
            })}
          </DropdownMenuSubTrigger>
          <DropdownMenuPortal>
            <DropdownMenuSubContent className="min-w-40">
              {zoomMenuItems()}
            </DropdownMenuSubContent>
          </DropdownMenuPortal>
        </DropdownMenuSub>
      ),
    });
    const invertLabel = webPage ? t(($) => $.preview.actions.invertPage) : t(($) => $.preview.actions.invert);
    let downloadTooltip = t(($) => $.preview.actions.downloadDisplayedPdf);
    if (isImage) downloadTooltip = t(($) => $.preview.actions.downloadImage);
    if (webPage) downloadTooltip = t(($) => $.preview.actions.downloadPageAsPdf);
    let downloadMenuLabel = t(($) => $.preview.actions.downloadPdf);
    if (isImage) downloadMenuLabel = t(($) => $.preview.actions.downloadImage);
    if (webPage) downloadMenuLabel = downloadTooltip;
    if (exportDisplayedPreview) {
      const download = exportDisplayedPreview;
      fileGroup.push(
      {
        id: "download",
        width: ICON_BUTTON_WIDTH,
        render: () => (
          <Tooltip label={downloadTooltip}>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              disabled={!hasDocument || exporting}
              onClick={() => void download()}
              aria-label={downloadActionLabel?.() ?? downloadMenuLabel}
            >
              {exporting ? (
                <Spinner size="sm" />
              ) : (
                <CircleArrowDown className="size-3.5" />
              )}
            </Button>
          </Tooltip>
        ),
        renderMenu: () => (
          <DropdownMenuItem
            key="download"
            disabled={!hasDocument || exporting}
            onSelect={() => void download()}
          >
            <CircleArrowDown className="size-4" />
            {downloadMenuLabel}
          </DropdownMenuItem>
        ),
      },
      );
    }
    if (onSave) fileGroup.push(saveControl(onSave));
    if (onCopyPath) {
      fileGroup.push(
        iconControl("copy-path", ClipboardCopy, t(($) => $.preview.actions.copyPath), onCopyPath, {
          disabled: !hasDocument,
        }),
      );
    }
    inkGroup.push(
      iconControl(
        "invert",
        Contrast,
        invertLabel,
        () => setInverted(!inverted),
        {
          disabled: !hasDocument,
          active: inverted,
          tooltip: inverted ? t(($) => $.preview.actions.restoreColors) : invertLabel,
        },
      ),
    );
    if (!webPage) inkGroup.push(
      iconControl(
        "screen-reader",
        Accessibility,
        t(($) => $.preview.actions.readerView),
        () => setScreenReaderMode(!screenReaderMode),
        {
          disabled: !hasDocument || isImage,
          active: screenReaderMode,
          tooltip: screenReaderMode
            ? t(($) => $.preview.actions.exitReaderView)
            : t(($) => $.preview.actions.readerView),
        },
      ),
    );
    if (!isImage && !webPage) {
      inkGroup.push(
        iconControl(
          "rotate",
          RotateCw,
          t(($) => $.preview.actions.rotate),
          onRotate,
          {
            disabled: !hasDocument,
            busy: rotationPending,
            tooltip: t(($) => $.preview.actions.rotateTooltip, {
              degrees: rotation,
            }),
          },
        ),
      );
    }
    const pushPreviewWindowControls = () => {
      if (!isFs && onWindow) {
        windowGroup.push(
          iconControl(
            "open-window",
            detached ? PanelTopClose : SquareArrowOutUpRight,
            detached ? t(($) => $.ai.shell.dockBack) : t(($) => $.preview.actions.openWindow),
            onWindow,
            { disabled: !hasDocument },
          ),
        );
      } else if (isFs) {
        windowGroup.push(
          iconControl(
            "hide-toolbar",
            PanelTopClose,
            t(($) => $.preview.actions.hideToolbar),
            () =>
              setFsToolbarHidden(true),
          ),
        );
      }
      if (onSettings) {
        windowGroup.push(
          iconControl(
            "pdf-settings",
            Settings2,
            t(($) => $.preview.actions.settings),
            onSettings,
          ),
        );
      }
    };
    pushPreviewWindowControls();
    viewGroup.push(
      iconControl(
        "fullscreen",
        isFs ? Minimize : Maximize,
        isFs
          ? t(($) => $.preview.actions.exitFullscreen)
          : t(($) => $.preview.actions.fullscreen),
        toggleFullscreen,
        { disabled: !hasDocument },
      ),
    );
    if (onOpenInBrowser) {
      viewGroup.push(
        iconControl("open-browser", Globe, t(($) => $.preview.html.open), onOpenInBrowser),
      );
    }
    if (onPresent && pdfShown && !isImage && numPages > 0) {
      viewGroup.push({
        id: "present",
        width: ICON_BUTTON_WIDTH,
        render: () => (
          <DropdownMenu>
            <Tooltip label={t(($) => $.preview.presentation.present)}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  aria-label={t(($) => $.preview.presentation.present)}
                >
                  <Presentation className="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
            </Tooltip>
            <DropdownMenuContent align="end" className="min-w-52">
              {PRESENT_MODES.map(({ mode, label }) => (
                <DropdownMenuItem key={mode} onSelect={() => onPresent(mode)}>
                  {label()}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ),
        renderMenu: () => (
          <DropdownMenuSub key="present">
            <DropdownMenuSubTrigger>
              <Presentation className="size-4" />
              {t(($) => $.preview.presentation.present)}
            </DropdownMenuSubTrigger>
            <DropdownMenuPortal>
              <DropdownMenuSubContent className="min-w-52">
                {PRESENT_MODES.map(({ mode, label }) => (
                  <DropdownMenuItem key={mode} onSelect={() => onPresent(mode)}>
                    {label()}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>
        ),
      });
    }
    return { layoutGroup, pageGroup, findGroup, annotationGroup, viewGroup, zoomGroup, inkGroup, fileGroup, windowGroup };
  };
  const { layoutGroup, pageGroup, findGroup, annotationGroup, viewGroup, zoomGroup, inkGroup, fileGroup, windowGroup } =
    buildPreviewToolbarGroups();

  const pageGroups = pageHidden ? [] : [findGroup, annotationGroup, viewGroup, zoomGroup, pageGroup, layoutGroup, inkGroup];
  const pdfControls: ToolbarControl[] = [...pageGroups, fileGroup, windowGroup]
    .filter((group) => group.length > 0)
    .flatMap((group, index) =>
      index === 0 ? group : [pdfDivider(`divider-${index}`), ...group],
    );

  const pdfVisibleCount = fitCount(pdfControls, pdfToolbarWidth * 16 / rem);
  const pdfVisibleControls = pdfControls.slice(0, pdfVisibleCount);
  const pdfOverflowControls = pdfControls.slice(pdfVisibleCount);

  return (
        <div
          data-tour="project-preview-zoom"
          ref={pdfToolbarRef}
          className="ml-auto flex min-w-7 flex-1 items-center justify-end gap-0.5 overflow-hidden"
        >
          {pdfVisibleControls.map((control) => (
            <Fragment key={control.id}>{control.render()}</Fragment>
          ))}
          {(pdfOverflowControls.length > 0 || keepAbove) && (
            <DropdownMenu
              onOpenChange={(open) => {
                if (open) pdfSync?.refresh();
              }}
            >
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  aria-label={t(($) => $.preview.toolbar.more)}
                >
                  <MoreHorizontal className="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-48">
                {pdfOverflowControls.map((control) => control.renderMenu())}
                {keepAbove ? (
                  <SwitchMenuItem
                    icon={<Layers className="size-4" />}
                    label={t(($) => $.preview.actions.keepAbove)}
                    checked={keepAbove.enabled}
                    onToggle={() => keepAbove.setEnabled(!keepAbove.enabled)}
                  />
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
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
