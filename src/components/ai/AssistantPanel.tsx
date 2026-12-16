import { type HTMLAttributes, Suspense, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AssistantLayoutParts, AssistantScopeLayout } from "@/components/ai/assistant-scope";
import { COMPOSER_GROWTH_EVENT, COMPOSER_SHELL_SELECTOR, composerGrowth } from "@/components/ai/composer/contract";
import { HeaderActions } from "@/components/ai/header/HeaderActions";
import { type AgentTabBarData, useAgentTabFrame, usePublishedAgentTabChrome } from "@/components/ai/tabs/agent-tab-frame";
import { Contained } from "@/components/Contained";
import type { AttachedNoticeItem, AttachedNoticeStackProps, NoticeBannerLaneProps } from "@/components/ui/attached-notice";
import { CodeBlockActionsProvider } from "@/components/ui/markdown";
import { useScrollEdges, VERTICAL_FADE } from "@/hooks/use-sideways-scroll";
import { lazy } from "@/lib/preloadable";
import { cn } from "@/lib/utils";

type DataAttributes = { readonly [key: `data-${string}`]: string | undefined };

type AssistantPanelRootProps = Omit<HTMLAttributes<HTMLElement>, "children"> & DataAttributes;
type AssistantPanelHeaderProps = Omit<HTMLAttributes<HTMLDivElement>, "children"> & DataAttributes;

const AttachedNoticeStack = lazy(
  () => import("@/components/ui/attached-notice").then((module) => ({ default: module.AttachedNoticeStack })),
  { warm: true },
);
const NoticeBannerLane = lazy(
  () => import("@/components/ui/attached-notice").then((module) => ({ default: module.NoticeBannerLane })),
  { warm: true },
);
const TerminalRunAction = lazy(
  () => import("@/components/dock/TerminalRunAction").then((module) => ({ default: module.TerminalRunAction })),
  { warm: true },
);

const OVERLAY_HEIGHT = "--composer-overlay-height";
const STATUS_HEIGHT = "--assistant-status-height";
const FLOOR_HEIGHT = "--composer-floor-height";
const NO_NOTICES: readonly AttachedNoticeItem[] = [];
const LANE = "w-full px-3 @min-[40rem]:px-12";
const END_SPACER = `calc(var(${OVERLAY_HEIGHT}, 0px) + 0.75rem + var(${STATUS_HEIGHT}, 0px) + var(--timeline-anchor-space, 0px))`;

function Notices(props: AttachedNoticeStackProps) {
  if (props.items.length === 0) return null;
  return (
    <Contained>
      <Suspense fallback={null}>
        <AttachedNoticeStack {...props} />
      </Suspense>
    </Contained>
  );
}

function Banners(props: NoticeBannerLaneProps) {
  if (props.items.length === 0) return null;
  return (
    <Contained>
      <Suspense fallback={null}>
        <NoticeBannerLane {...props} />
      </Suspense>
    </Contained>
  );
}

function dataOf(props: AssistantPanelHeaderProps | undefined): string {
  if (!props) return "";
  return JSON.stringify(Object.entries(props).filter(([key, value]) => key.startsWith("data-") && typeof value === "string"));
}

function useBarData(props: AssistantPanelHeaderProps | undefined): AgentTabBarData | undefined {
  const key = dataOf(props);
  return useMemo(
    () => (key ? (Object.fromEntries(JSON.parse(key) as [string, string][]) as AgentTabBarData) : undefined),
    [key],
  );
}

export function AssistantPanel({
  parts,
  rootProps,
  headerProps,
}: Readonly<{
  parts: AssistantLayoutParts;
  rootProps?: AssistantPanelRootProps;
  headerProps?: AssistantPanelHeaderProps;
}>) {
  const newThread = !parts.hasMessages;
  const frame = useAgentTabFrame();
  const barData = useBarData(headerProps);
  usePublishedAgentTabChrome(
    frame?.tabId ?? null,
    { header: parts.header, logo: parts.agentLogo ?? null, working: parts.working, barData },
    parts.stop,
  );
  const areaRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const overlayHeight = useRef(0);
  const grown = useRef(0);
  const [statusHolder, setStatusHolder] = useState<HTMLDivElement | null>(null);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const { scrollRef } = parts;
  const attachScroller = useCallback(
    (node: HTMLDivElement | null) => {
      scrollRef.current = node;
      setScroller(node);
    },
    [scrollRef],
  );
  useScrollEdges(scroller, { axis: "y" });

  const measure = useCallback(() => {
    const area = areaRef.current;
    const dock = dockRef.current;
    if (!area || !dock) return;
    const shell = dock.querySelector(COMPOSER_SHELL_SELECTOR);
    const box = dock.getBoundingClientRect();
    const growth = shell ? composerGrowth(shell) : 0;
    const height = newThread && shell ? box.bottom - shell.getBoundingClientRect().top - growth : box.height;
    if (growth !== grown.current) {
      scrollRef.current?.dispatchEvent(new CustomEvent(COMPOSER_GROWTH_EVENT, { detail: growth - grown.current }));
      grown.current = growth;
    }
    if (height !== overlayHeight.current || !area.style.getPropertyValue(OVERLAY_HEIGHT)) {
      overlayHeight.current = height;
      area.style.setProperty(OVERLAY_HEIGHT, `${height}px`);
    }
    if (shell) {
      const floor = box.bottom - shell.getBoundingClientRect().bottom;
      area.style.setProperty(FLOOR_HEIGHT, `${Math.max(0, Math.round(floor))}px`);
    } else area.style.removeProperty(FLOOR_HEIGHT);
    if (statusHolder) area.style.setProperty(STATUS_HEIGHT, `${statusHolder.getBoundingClientRect().height}px`);
    else area.style.removeProperty(STATUS_HEIGHT);
  }, [newThread, scrollRef, statusHolder]);
  const hasArea = !parts.setup;
  useLayoutEffect(() => {
    if (!hasArea) return;
    measure();
    const dock = dockRef.current;
    if (!dock || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(dock);
    if (statusHolder) observer.observe(statusHolder);
    return () => observer.disconnect();
  }, [hasArea, measure, statusHolder]);

  const notices = parts.notices ?? NO_NOTICES;
  const end = (
    <div data-assistant-end className="relative min-h-4 shrink-0" style={{ height: END_SPACER }}>
      {parts.status && !newThread ? (
        <div ref={setStatusHolder} data-assistant-status className="absolute inset-x-0 top-0">
          {parts.status}
        </div>
      ) : null}
    </div>
  );

  const area = (
    <div ref={areaRef} data-assistant-area className="relative flex min-h-0 flex-1 flex-col">
      <Banners items={parts.banners ?? []} className="mt-[var(--assistant-top-inset,0px)] shrink-0" />
      <div data-assistant-body className="@container relative min-h-0 flex-1">
        <div
          ref={attachScroller}
          data-keep-scroll
          onScroll={parts.onScroll}
          className={cn(
            "h-full overflow-y-auto overflow-x-hidden overscroll-contain [overflow-anchor:none] [scrollbar-gutter:stable_both-edges]",
            VERTICAL_FADE,
          )}
        >
          {newThread ? (
            <div className={cn(LANE, "flex min-h-full flex-col pt-[calc(0.75rem+var(--assistant-top-inset,0px))]")}>
              <div data-assistant-home className="my-auto flex flex-col gap-4 py-4">
                {parts.homeLead}
                {parts.home}
              </div>
              {parts.queue}
              {end}
            </div>
          ) : (
            <div className={cn(LANE, "pt-[calc(0.75rem+var(--assistant-top-inset,0px))]")}>
              {parts.timeline}
              {parts.queue}
              {end}
            </div>
          )}
        </div>
        {parts.overlays}
        {parts.scrollToEnd}
        <div data-composer-overlay="floating" className="pointer-events-none absolute inset-x-0 bottom-0 z-10">
          <div className={cn(LANE, "relative")}>
            <div
              aria-hidden
              data-composer-floor
              className="absolute inset-x-0 bottom-0 -z-10 bg-background"
              style={{ height: `var(${FLOOR_HEIGHT}, 0px)` }}
            />
            <div
              ref={dockRef}
              data-composer-dock
              className="pointer-events-none shrink-0 pb-3 [&>*]:pointer-events-auto"
            >
              {parts.stack}
              <Notices items={notices} placement="attached" />
              {parts.composer}
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <section
      aria-label={parts.label}
      data-composer-panel
      data-tour={frame && !frame.shown ? undefined : "ai-assistant"}
      data-runtime={parts.runtime}
      {...rootProps}
      className={cn("flex h-full min-h-0 flex-col bg-background text-foreground", rootProps?.className)}
    >
      {frame ? null : (
        <div
          data-testid={parts.header.testId}
          {...headerProps}
          className={cn("flex h-9 shrink-0 flex-nowrap items-center gap-1.5 px-2", headerProps?.className)}
        >
          {parts.header.badge ? <div className="flex shrink-0 items-center">{parts.header.badge}</div> : null}
          <HeaderActions actions={parts.header.actions} />
        </div>
      )}
      {hasArea ? (
        <CodeBlockActionsProvider actions={TerminalRunAction}>{area}</CodeBlockActionsProvider>
      ) : (
        <div data-assistant-setup className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto p-6">
          {parts.setup}
        </div>
      )}
      {parts.dialogs}
      {parts.header.host}
    </section>
  );
}

export function assistantPanelLayout(label: string): AssistantScopeLayout {
  return { render: (parts) => <AssistantPanel parts={{ ...parts, label }} /> };
}
