import { ChevronDown, type LucideIcon, MoreHorizontal } from "lucide-react";
import {
  type ComponentProps,
  type FocusEvent,
  Fragment,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverItem } from "@/components/ui/popover";
import { Tooltip } from "@/components/ui/tooltip";
import { MenuKeys } from "@/components/ui/kbd";
import { ariaKeyShortcuts } from "@/lib/keyboard";
import { cn } from "@/lib/utils";
import type { ShortcutId } from "@/store/shortcuts";
import { rootFontSize } from "@/components/ui/text-width";

export interface ToolbarControl {
  id: string;
  width: number;
  tools?: number;
  foldOrder?: number;
  render: () => ReactNode;
  renderMenu: () => ReactNode;
  active?: boolean;
  collapsed?: { width: number; tools?: number; render: () => ReactNode };
  shortcut?: ShortcutId;
  run?: () => void;
}

export interface ToolbarFitItem {
  readonly width: number;
  readonly tools?: number;
  readonly collapsed?: { readonly width: number; readonly tools?: number };
}

export interface ToolbarFit {
  readonly visible: number;
  readonly collapsed: boolean;
}

export interface ToolbarMetrics {
  readonly gap: number;
  readonly more: number;
  readonly frame: number;
}

export const ICON_BUTTON_WIDTH = 28;
export const DROPDOWN_TRIGGER_WIDTH = 42;
export const DIVIDER_WIDTH = 9;
export const MORE_BUTTON_WIDTH = 28;
export const CONTROL_GAP = 2;

const BAR_METRICS: ToolbarMetrics = { gap: CONTROL_GAP, more: MORE_BUTTON_WIDTH, frame: 0 };
const TAIL_METRICS: ToolbarMetrics = { gap: CONTROL_GAP, more: 0, frame: MORE_BUTTON_WIDTH + CONTROL_GAP };

const TOOLBAR_TRIGGER_CLASS =
  "flex h-7 w-auto shrink-0 items-center justify-center gap-0.5 rounded px-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground data-[state=open]:bg-accent";
export const COMPACT_TOOLBAR_BUTTON = "size-5.5 rounded-sm text-foreground/90 [&_svg]:size-3.25";
export const MENU_ICON = "size-4 text-muted-foreground";
export const MENU_ACTIVE = "bg-primary/10 text-foreground";

const MENU_SCROLL = "max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto";
const MENU_WAITING = "cursor-not-allowed opacity-40";

export function ToolbarDivider({ className }: Readonly<{ className?: string }> = {}): ReactElement {
  return <span aria-hidden className={cn("mx-1 h-5 w-px shrink-0 bg-border", className)} />;
}

export function dividerControl(id: string): ToolbarControl {
  return {
    id,
    width: DIVIDER_WIDTH,
    render: () => <ToolbarDivider />,
    renderMenu: () => null,
  };
}

export function groupControl(id: string, controls: readonly ToolbarControl[], divided: boolean): ToolbarControl {
  const widths = [...(divided ? [DIVIDER_WIDTH] : []), ...controls.map((control) => control.width)];
  return {
    id,
    width: widths.reduce((sum, width) => sum + width, 0) + CONTROL_GAP * Math.max(0, widths.length - 1),
    tools: controls.reduce((sum, control) => sum + (control.tools ?? 1), 0),
    active: controls.some((control) => control.active),
    render: () => (
      <>
        {divided && <ToolbarDivider />}
        {controls.map((control) => (
          <Fragment key={control.id}>{control.render()}</Fragment>
        ))}
      </>
    ),
    renderMenu: () => (
      <Fragment key={id}>
        {controls.map((control) => (
          <Fragment key={control.id}>{control.renderMenu()}</Fragment>
        ))}
      </Fragment>
    ),
  };
}

interface MeasuredSpace {
  readonly availableWidth: number;
  readonly fullWidth: number;
  readonly insetLeft: number;
  readonly insetRight: number;
}

function measure(container: HTMLElement, centered: boolean): MeasuredSpace {
  const width = container.clientWidth;
  const row = centered ? container.parentElement?.getBoundingClientRect() : undefined;
  if (!row || row.width === 0 || width === 0) return { availableWidth: width, fullWidth: width, insetLeft: 0, insetRight: 0 };
  const own = container.getBoundingClientRect();
  const before = own.left - row.left;
  const after = row.right - own.right;
  const edge = Math.max(before, after);
  return {
    availableWidth: Math.max(0, row.width - 2 * edge),
    fullWidth: width,
    insetLeft: edge - before,
    insetRight: edge - after,
  };
}

export function useAvailableWidth({ centered = false }: { readonly centered?: boolean } = {}) {
  const observerRef = useRef<ResizeObserver | null>(null);
  const [space, setSpace] = useState<MeasuredSpace>({
    availableWidth: Number.POSITIVE_INFINITY,
    fullWidth: Number.POSITIVE_INFINITY,
    insetLeft: 0,
    insetRight: 0,
  });

  const containerRef = useCallback(
    (container: HTMLDivElement | null) => {
      observerRef.current?.disconnect();
      observerRef.current = null;
      if (!container) return;

      const recompute = () => {
        const next = measure(container, centered);
        setSpace((current) =>
          current.availableWidth === next.availableWidth &&
          current.fullWidth === next.fullWidth &&
          current.insetLeft === next.insetLeft &&
          current.insetRight === next.insetRight
            ? current
            : next,
        );
      };
      recompute();
      // Non-browser runtimes (jsdom under test) have no ResizeObserver. The
      // measurement above still ran, so the toolbar lays out rather than throwing.
      if (typeof ResizeObserver === "undefined") return;
      const observer = new ResizeObserver(recompute);
      observer.observe(container);
      if (centered && container.parentElement) observer.observe(container.parentElement);
      observerRef.current = observer;
    },
    [centered],
  );

  return { containerRef, ...space };
}

function shownForm(item: ToolbarFitItem, step: ToolbarFit): { readonly width: number; readonly tools?: number } {
  return step.collapsed && item.collapsed ? item.collapsed : item;
}

export function fitTools(items: readonly ToolbarFitItem[], step: ToolbarFit): number {
  let tools = 0;
  for (let index = 0; index < step.visible; index++) tools += shownForm(items[index], step).tools ?? 1;
  return tools;
}

function keepsShown(items: readonly ToolbarFitItem[], wide: ToolbarFit, narrow: ToolbarFit): boolean {
  if (wide.visible < narrow.visible) return false;
  return !wide.collapsed || narrow.collapsed || !items.slice(0, narrow.visible).some((item) => item.collapsed);
}

function fitSteps(items: readonly ToolbarFitItem[], metrics: ToolbarMetrics): ToolbarFit[] {
  const steps: ToolbarFit[] = [];
  let folds = false;
  for (let visible = 0; visible <= items.length; visible++) {
    folds ||= visible > 0 && items[visible - 1].collapsed !== undefined;
    steps.push({ visible, collapsed: false });
    if (folds) steps.push({ visible, collapsed: true });
  }
  steps.sort(
    (left, right) =>
      fitTools(items, right) - fitTools(items, left) || Number(left.collapsed) - Number(right.collapsed) || right.visible - left.visible,
  );
  const widths = steps.map((step) => fitWidth(items, step, metrics));
  const nested = steps.filter((step) => step.visible === 0);
  for (const width of [...widths].sort((left, right) => left - right)) {
    const best = steps[widths.findIndex((used) => used <= width)];
    const held = nested[nested.length - 1];
    if (best !== held && keepsShown(items, best, held)) nested.push(best);
  }
  return nested.reverse();
}

export function fitWidth(items: readonly ToolbarFitItem[], step: ToolbarFit, metrics: ToolbarMetrics = BAR_METRICS): number {
  let used = metrics.frame;
  for (let index = 0; index < step.visible; index++) used += shownForm(items[index], step).width + (index > 0 ? metrics.gap : 0);
  if (step.visible < items.length) used += (step.visible > 0 ? metrics.gap : 0) + metrics.more;
  return used;
}

function fitIndex(
  items: readonly ToolbarFitItem[],
  steps: readonly ToolbarFit[],
  availableWidth: number,
  metrics: ToolbarMetrics,
): number {
  const index = steps.findIndex((step) => fitWidth(items, step, metrics) <= availableWidth);
  return index === -1 ? steps.length - 1 : index;
}

export function fitToolbar(
  items: readonly ToolbarFitItem[],
  availableWidth: number,
  metrics: ToolbarMetrics = BAR_METRICS,
): ToolbarFit {
  const steps = fitSteps(items, metrics);
  return steps[fitIndex(items, steps, availableWidth, metrics)];
}

export function fitCount(controls: readonly ToolbarFitItem[], availableWidth: number): number {
  return fitToolbar(controls, availableWidth).visible;
}

function keptOrder(controls: readonly ToolbarControl[]): ToolbarControl[] {
  const rank = (control: ToolbarControl) => control.foldOrder ?? Number.POSITIVE_INFINITY;
  return [...controls].sort((left, right) => rank(right) - rank(left) || controls.indexOf(left) - controls.indexOf(right));
}

export function toolbarUnits(pixels: number): number {
  return (pixels * 16) / rootFontSize();
}

const NO_TRIM = { signature: "", count: 0 };

function fitKey(items: readonly ToolbarFitItem[]): string {
  return items
    .map((item) => {
      const collapsed = item.collapsed ? `${item.collapsed.width}/${item.collapsed.tools ?? 1}` : "-";
      return `${item.width}/${item.tools ?? 1}/${collapsed}`;
    })
    .join(" ");
}

function metricsKey(metrics: ToolbarMetrics): string {
  return `${metrics.gap}/${metrics.more}/${metrics.frame}`;
}

export function useFittedCount(
  controls: readonly ToolbarControl[],
  showAllUntilMeasured = false,
  metrics: ToolbarMetrics = BAR_METRICS,
) {
  const [availableWidth, setAvailableWidth] = useState(Number.POSITIVE_INFINITY);
  const [trim, setTrim] = useState(NO_TRIM);
  const observerRef = useRef<ResizeObserver | null>(null);
  const elementRef = useRef<HTMLDivElement | null>(null);
  const chrome = metricsKey(metrics);
  const key = `${chrome} ${fitKey(controls)}`;
  const ladder = useRef<{ key: string; steps: ToolbarFit[] } | null>(null);
  if (ladder.current?.key !== key) ladder.current = { key, steps: fitSteps(controls, metrics) };
  const steps = ladder.current.steps;
  const fitted = useRef({ controls, steps, metrics, availableWidth, trimmed: 0 });
  const ref = useCallback((element: HTMLDivElement | null) => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    elementRef.current = element;
    if (!element) return;
    const recompute = () => {
      const width = showAllUntilMeasured && element.clientWidth === 0 ? Number.POSITIVE_INFINITY : element.clientWidth;
      const current = fitted.current;
      const unchanged =
        current.trimmed === 0 &&
        Number.isFinite(current.availableWidth) &&
        fitIndex(current.controls, current.steps, toolbarUnits(width), current.metrics) ===
          fitIndex(current.controls, current.steps, toolbarUnits(current.availableWidth), current.metrics) &&
        element.scrollWidth <= width + 1;
      if (unchanged) return;
      setAvailableWidth(width);
      setTrim(NO_TRIM);
    };
    recompute();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(recompute);
    observer.observe(element);
    observerRef.current = observer;
  }, [showAllUntilMeasured]);
  const signature = `${availableWidth}|${chrome}|${controls.map((control) => control.id).join(" ")}`;
  const trimmed = trim.signature === signature ? trim.count : 0;
  const index = Math.min(steps.length - 1, fitIndex(controls, steps, toolbarUnits(availableWidth), metrics) + trimmed);
  const { visible, collapsed } = steps[index];
  fitted.current = { controls, steps, metrics, availableWidth, trimmed };

  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!element || index === steps.length - 1) return;
    if (showAllUntilMeasured && element.clientWidth === 0) return;
    if (element.checkVisibility?.() === false) return;
    if (element.scrollWidth > element.clientWidth + 1) {
      setTrim({ signature, count: trimmed + 1 });
    }
  });

  return { containerRef: ref, visibleCount: visible, collapsed };
}

interface ToolbarFitOptions {
  readonly metrics?: ToolbarMetrics;
  readonly showAllUntilMeasured?: boolean;
}

export function useToolbarFit(controls: readonly ToolbarControl[], { metrics, showAllUntilMeasured }: ToolbarFitOptions = {}) {
  const kept = keptOrder(controls);
  const { containerRef, visibleCount, collapsed } = useFittedCount(kept, showAllUntilMeasured, metrics);
  const folds = (control: ToolbarControl) => kept.indexOf(control) >= visibleCount;
  return {
    containerRef,
    shown: controls.filter((control) => !folds(control)),
    hidden: controls.filter(folds),
    collapsed,
  };
}

type ContentFocus = (content: HTMLElement) => void;

function entryFocus(focus: ContentFocus | undefined): ((event: FocusEvent<HTMLDivElement>) => void) | undefined {
  if (!focus) return undefined;
  return (event) => {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    focus(event.currentTarget);
  };
}

export function ToolbarMenuButton({
  label,
  icon,
  active,
  chevron = true,
  compact = false,
  align = "start",
  side = "bottom",
  open,
  onOpenChange,
  onCloseAutoFocus,
  onContentFocus,
  className,
  contentClassName,
  badge,
  children,
}: Readonly<{
  label: string;
  icon: ReactNode;
  badge?: ReactNode;
  active?: boolean;
  chevron?: boolean;
  compact?: boolean;
  align?: "start" | "end";
  side?: "top" | "bottom";
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
  onContentFocus?: ContentFocus;
  className?: string;
  contentClassName?: string;
  children: ReactNode;
}>) {
  const [ownOpen, setOwnOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const dismissed = useRef(false);
  const shown = open ?? ownOpen;
  const change = (next: boolean) => {
    if (next) dismissed.current = false;
    if (open === undefined) setOwnOpen(next);
    onOpenChange?.(next);
  };
  const dismiss = () => {
    dismissed.current = true;
  };
  const closeFocus = (event: Event) => {
    onCloseAutoFocus?.(event);
    if (event.defaultPrevented || dismissed.current) return;
    event.preventDefault();
    requestAnimationFrame(() => {
      if (!document.activeElement || document.activeElement === document.body) trigger.current?.focus();
    });
  };
  return (
    <DropdownMenu open={shown} onOpenChange={change} modal={false}>
      <Tooltip label={label} side={side} className={cn("shrink-0", className)}>
        <DropdownMenuTrigger asChild>
          <button
            ref={trigger}
            type="button"
            aria-label={label}
            onClick={(event) => {
              if (event.detail === 0) change(!shown);
            }}
            className={cn(
              TOOLBAR_TRIGGER_CLASS,
              !chevron && "w-7 px-0",
              compact && COMPACT_TOOLBAR_BUTTON,
              active && MENU_ACTIVE,
              badge !== undefined && "relative",
            )}
          >
            {icon}
            {chevron && <ChevronDown aria-hidden className="size-3" />}
            {badge}
          </button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent
        align={align}
        side={side}
        onCloseAutoFocus={closeFocus}
        onEscapeKeyDown={dismiss}
        onInteractOutside={dismiss}
        onFocus={entryFocus(onContentFocus)}
        className={cn(MENU_SCROLL, contentClassName)}
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ToolbarMore({
  label,
  hidden,
  separated,
  compact,
  side,
  badge,
  open,
  onOpenChange,
  onCloseAutoFocus,
  className,
  tail,
}: Readonly<{
  label: string;
  hidden: readonly ToolbarControl[];
  tail?: ReactNode;
  separated?: boolean;
  compact?: boolean;
  side?: "top" | "bottom";
  badge?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
  className?: string;
}>) {
  return (
    <ToolbarMenuButton
      label={label}
      icon={<MoreHorizontal aria-hidden className="size-4" />}
      chevron={false}
      compact={compact}
      align="end"
      side={side}
      active={hidden.some((control) => control.active)}
      badge={badge}
      open={open}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={onCloseAutoFocus}
      className={className}
      contentClassName="min-w-56"
    >
      {hidden.map((control, index) => (
        <Fragment key={control.id}>
          {index > 0 && separated && <DropdownMenuSeparator />}
          {control.renderMenu()}
        </Fragment>
      ))}
      {tail && hidden.length > 0 ? <DropdownMenuSeparator /> : null}
      {tail}
    </ToolbarMenuButton>
  );
}

function preventSelect(event: Event) {
  event.preventDefault();
}

function useDescribedText(id: string | undefined, active: boolean): string {
  const [text, setText] = useState("");
  useLayoutEffect(() => {
    setText(active && id ? (document.getElementById(id)?.textContent?.trim() ?? "") : "");
  }, [id, active]);
  return text;
}

export function ToolbarMenuItem({
  icon: Icon,
  label,
  keys,
  checked,
  disabled,
  waiting,
  describedBy,
  onSelect,
}: Readonly<{
  icon: LucideIcon;
  label: string;
  keys?: string;
  checked?: boolean;
  disabled?: boolean;
  waiting?: boolean;
  describedBy?: string;
  onSelect: () => void;
}>) {
  const body = (
    <>
      <Icon aria-hidden className={MENU_ICON} />
      {label}
      {keys && <MenuKeys keys={keys} />}
    </>
  );
  return (
    <ToolbarMenuRow
      checked={checked}
      disabled={disabled}
      waiting={waiting}
      describedBy={describedBy}
      keys={keys}
      onSelect={onSelect}
    >
      {body}
    </ToolbarMenuRow>
  );
}

function ToolbarMenuRow({
  checked,
  disabled,
  waiting,
  describedBy,
  keys,
  onSelect,
  children,
}: Readonly<{
  checked?: boolean;
  disabled?: boolean;
  waiting?: boolean;
  describedBy?: string;
  keys?: string;
  onSelect: () => void;
  children: ReactNode;
}>) {
  const reason = useDescribedText(describedBy, waiting === true);
  const shared = {
    ...(waiting ? { "aria-disabled": true, onSelect: preventSelect } : { disabled, onSelect }),
    "aria-describedby": describedBy,
    "aria-keyshortcuts": ariaKeyShortcuts(keys),
  };
  const row =
    checked === undefined ? (
      <DropdownMenuItem {...shared} className={cn(waiting && MENU_WAITING)}>
        {children}
      </DropdownMenuItem>
    ) : (
      <DropdownMenuCheckboxItem {...shared} checked={checked} indicator="end" className={cn("gap-2", checked && MENU_ACTIVE, waiting && MENU_WAITING)}>
        {children}
      </DropdownMenuCheckboxItem>
    );
  if (waiting === undefined) return row;
  return (
    <Tooltip label={reason} suppressed={!waiting || reason === ""} side="left" className="block">
      {row}
    </Tooltip>
  );
}

export function ToolbarSubMenu({
  icon: Icon,
  label,
  ariaLabel,
  active,
  onContentFocus,
  children,
}: Readonly<{
  icon: LucideIcon;
  label: string;
  ariaLabel?: string;
  active?: boolean;
  onContentFocus?: ContentFocus;
  children: ReactNode;
}>) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger aria-label={ariaLabel} className={cn(active && MENU_ACTIVE)}>
        <Icon aria-hidden className={MENU_ICON} />
        {label}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className={MENU_SCROLL} onFocus={entryFocus(onContentFocus)}>
        {children}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

function stopKeys(event: KeyboardEvent) {
  event.stopPropagation();
}

export function ToolbarMenuHost({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <DropdownMenuItem
      className="p-0 focus:bg-accent"
      onSelect={(event) => event.preventDefault()}
      onPointerMove={(event) => event.preventDefault()}
      onPointerLeave={(event) => event.preventDefault()}
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.querySelector("button")?.click();
      }}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: keeps keys typed inside the hosted picker away from the menu's typeahead; the picker's own controls stay keyboard reachable */}
      <div className="w-full [&>*]:w-full" onKeyDown={stopKeys}>
        {children}
      </div>
    </DropdownMenuItem>
  );
}

export interface ToolbarDropdownItem {
  key: string;
  content: ReactNode;
  onSelect: () => void;
  checked?: boolean;
  keys?: string;
}

const DROPDOWN_HEADING = "px-2 py-1 text-[0.625rem] uppercase tracking-wide text-muted-foreground";

export function ToolbarDropdown({
  variant,
  icon: Icon,
  label,
  ariaLabel,
  chevron = true,
  heading,
  className,
  items,
  active,
}: Readonly<{
  variant: "bar" | "menu";
  icon: LucideIcon;
  label: string;
  ariaLabel: string;
  chevron?: boolean;
  heading?: string;
  className?: string;
  items: readonly ToolbarDropdownItem[];
  active?: boolean;
}>) {
  const rows = () =>
    items.map((item) => (
      <ToolbarMenuRow key={item.key} checked={item.checked} keys={item.keys} onSelect={item.onSelect}>
        {item.content}
        {item.keys && <MenuKeys keys={item.keys} />}
      </ToolbarMenuRow>
    ));
  if (variant === "menu") {
    return (
      <ToolbarSubMenu icon={Icon} label={label} ariaLabel={ariaLabel} active={active}>
        {rows()}
      </ToolbarSubMenu>
    );
  }
  if (items.some((item) => item.checked !== undefined)) {
    return (
      <ToolbarMenuButton label={ariaLabel} icon={<Icon aria-hidden className="size-4" />} chevron={chevron} active={active} contentClassName={className}>
        {heading && <div className={DROPDOWN_HEADING}>{heading}</div>}
        {rows()}
      </ToolbarMenuButton>
    );
  }
  return (
    <Popover
      ariaLabel={ariaLabel}
      className={className}
      triggerClassName={cn(TOOLBAR_TRIGGER_CLASS, chevron ? "[&>svg+svg]:size-3" : "w-7 px-0", active && MENU_ACTIVE)}
      trigger={
        <>
          <Icon className="size-4" />
          {chevron && <ChevronDown className="size-3" />}
        </>
      }
    >
      {heading && <div className={DROPDOWN_HEADING}>{heading}</div>}
      {items.map((item) => (
        <PopoverItem key={item.key} aria-keyshortcuts={ariaKeyShortcuts(item.keys)} onClick={item.onSelect}>
          {item.content}
          {item.keys && <MenuKeys keys={item.keys} />}
        </PopoverItem>
      ))}
    </Popover>
  );
}

export function toolbarPicker(id: string, width: number, render: (menuRow: boolean) => ReactNode): ToolbarControl {
  return {
    id,
    width,
    render: () => render(false),
    renderMenu: () => <ToolbarMenuHost key={id}>{render(true)}</ToolbarMenuHost>,
  };
}

export function ToolbarOverflow({
  controls,
  label,
  separated,
  open,
  onOpenChange,
  onCloseAutoFocus,
  pushMenu,
  moreBadge,
  showAllUntilMeasured,
  side,
  menuTail,
  moreFirst = false,
  className,
  ...rest
}: Readonly<
  {
    controls: readonly ToolbarControl[];
    label: string;
    menuTail?: ReactNode;
    moreFirst?: boolean;
    moreBadge?: (hidden: readonly ToolbarControl[]) => ReactNode;
    separated?: boolean;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    onCloseAutoFocus?: (event: Event) => void;
    pushMenu?: (shown: readonly ToolbarControl[]) => boolean;
    showAllUntilMeasured?: boolean;
    side?: "top" | "bottom";
  } & Omit<ComponentProps<"div">, "ref" | "children">
>) {
  const { containerRef, shown, hidden, collapsed } = useToolbarFit(controls, {
    showAllUntilMeasured,
    metrics: menuTail ? TAIL_METRICS : undefined,
  });
  const more = hidden.length > 0 || Boolean(menuTail);
  const moreButton = more && (
    <ToolbarMore
      label={label}
      hidden={hidden}
      separated={separated}
      side={side}
      badge={moreBadge?.(hidden)}
      open={open}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={onCloseAutoFocus}
      tail={menuTail}
      className={cn(pushMenu?.(shown) && "ml-auto")}
    />
  );
  return (
    <div ref={containerRef} {...rest} className={cn("flex min-w-0 flex-1 flex-nowrap items-center gap-0.5 overflow-hidden", className)}>
      {moreFirst ? moreButton : null}
      {shown.map((control) => (
        <Fragment key={control.id}>{collapsed && control.collapsed ? control.collapsed.render() : control.render()}</Fragment>
      ))}
      {moreFirst ? null : moreButton}
    </div>
  );
}
