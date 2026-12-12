import {
  type KeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { GroupImperativeHandle, Layout, LayoutChangedMeta, PanelProps } from "react-resizable-panels";
import { useRootFontSize } from "@/components/ui/text-width";
import type { ReviewLayout, ReviewViewChoice } from "@/features/pdf-review/store";
import { readString, writeString } from "@/lib/local-storage";
import { type PanelLimits, useSeparatorKeyboard } from "@/lib/panel-layout";
import { DOCK_PANEL, PAGE_PANEL } from "./PdfReviewDock";

export const DOCK_WIDTH_KEY = "oleafly.pdfReview.dockWidth";
const SAVE_MS = 250;
const SIDE = { size: 22, min: 18, max: 32 };
const PAGE_MIN = 30;
const COMPACT = 36;
const COLLAPSED = 0.5;
const ZEN: ReviewLayout = { view: "diff", split: true };
const FILL_GROUP = "[&>#pdf-review-dock]:grow! [&>#pdf-review-page]:grow-0!";
const HIDDEN_PAGE: PageProps = { className: "invisible absolute inset-0", disabled: true, inert: true, "aria-hidden": true };

type PageProps = Pick<PanelProps, "className" | "disabled" | "inert" | "aria-hidden">;

interface ElementSize {
  width: number;
  height: number;
}

export interface PdfReviewDockView {
  fill: boolean;
  groupClass?: string;
  pageProps?: PageProps;
  size: number;
  min: string;
  max: string;
  pageMin: string;
  collapsible: boolean;
  label: string;
  onLayout: (layout: Layout, meta: LayoutChangedMeta) => void;
  onSeparatorKey: (event: KeyboardEvent<HTMLElement>) => void;
}

export interface ReviewDock {
  dock: PdfReviewDockView | null;
  shown: ReviewViewChoice | null;
  fits: boolean;
  compact: boolean;
}

const NO_SIZE: ElementSize = { width: 0, height: 0 };

export function useSizeOf(element: HTMLElement | null): ElementSize {
  const [size, setSize] = useState<ElementSize>(NO_SIZE);
  useLayoutEffect(() => {
    if (!element) return;
    const read = () =>
      setSize((current) =>
        current.width === element.clientWidth && current.height === element.clientHeight
          ? current
          : { width: element.clientWidth, height: element.clientHeight },
      );
    read();
    if (typeof ResizeObserver === "undefined") return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(read);
    });
    observer.observe(element);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [element]);
  return size;
}

export function useElementSize<T extends HTMLElement>(): [(node: T | null) => void, ElementSize] {
  const [node, setNode] = useState<T | null>(null);
  return [setNode, useSizeOf(node)];
}

function rememberedWidth(): number | null {
  const value = Number(readString(DOCK_WIDTH_KEY));
  return Number.isFinite(value) && value > 0 ? value : null;
}

function placeDock(groupRef: RefObject<GroupImperativeHandle | null>, share: number): void {
  const group = groupRef.current;
  if (!group) return;
  const current = group.getLayout();
  if (current[DOCK_PANEL] === undefined || current[PAGE_PANEL] === undefined) return;
  group.setLayout({ [DOCK_PANEL]: share, [PAGE_PANEL]: 100 - share });
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

export function sideBySide(bodyWidth: number, rem: number): boolean {
  return bodyWidth <= 0 || bodyWidth >= (SIDE.min + PAGE_MIN) * rem;
}

export function dockWidthPx(remembered: number | null, rem: number, bodyWidth = 0): number {
  const room = bodyWidth > 0 ? bodyWidth - PAGE_MIN * rem : Number.POSITIVE_INFINITY;
  return clamp(remembered ?? SIDE.size * rem, SIDE.min * rem, Math.min(SIDE.max * rem, room));
}

export function dockLimits(total: number, rem: number, collapsible: boolean): Record<string, PanelLimits> {
  if (total <= 0) return {};
  const percent = (px: number) => Math.min(100, (px / total) * 100);
  return {
    [DOCK_PANEL]: {
      minSize: percent(SIDE.min * rem),
      maxSize: Math.max(0, Math.min(percent(SIDE.max * rem), 100 - percent(PAGE_MIN * rem))),
      collapsible,
      collapsedSize: 0,
    },
    [PAGE_PANEL]: { minSize: percent(PAGE_MIN * rem) },
  };
}

interface DockOptions {
  layout: ReviewLayout | null;
  ready?: boolean;
  zen: boolean;
  body: HTMLElement | null;
  groupRef: RefObject<GroupImperativeHandle | null>;
  label: string;
  onHide: () => void;
  onResized: () => void;
}

export function useReviewDock({ layout, ready = true, zen, body, groupRef, label, onHide, onResized }: DockOptions): ReviewDock {
  const size = useSizeOf(body);
  const rem = useRootFontSize();
  const fits = sideBySide(size.width, rem);
  const wanted = layout && zen ? ZEN : layout;
  let shown: ReviewViewChoice | null = null;
  if (wanted) shown = wanted.split && fits ? "both" : wanted.view;
  const mounted = ready && (shown === "both" || shown === "diff");
  const [stored] = useState(rememberedWidth);
  const remembered = useRef(stored);
  const placement = `${mounted}:${size.width > 0}`;
  const [frozen, setFrozen] = useState({ placement: "", size: 0 });
  if (frozen.placement !== placement) setFrozen({ placement, size: dockWidthPx(remembered.current, rem, size.width) });

  const limits = useMemo(() => dockLimits(size.width, rem, !zen), [size.width, rem, zen]);
  const keyResize = useSeparatorKeyboard(groupRef, limits);
  const latest = useRef({ body, rem, zen, onHide, onResized, keyResize });
  latest.current = { body, rem, zen, onHide, onResized, keyResize };
  const keyed = useRef(false);
  const placing = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    },
    [],
  );
  useLayoutEffect(() => {
    placing.current = mounted;
  }, [mounted]);
  useEffect(() => {
    if (!mounted || shown !== "both" || placing.current || size.width <= 0) return;
    placeDock(groupRef, (dockWidthPx(remembered.current, rem, size.width) / size.width) * 100);
  }, [mounted, shown, size.width, rem, groupRef]);

  const onLayout = useCallback(
    (next: Layout, meta: LayoutChangedMeta) => {
      const share = next[DOCK_PANEL];
      const { body: group, rem: unit, zen: locked } = latest.current;
      const total = group?.clientWidth ?? 0;
      if (placing.current && share !== undefined) {
        placing.current = false;
        if (total <= 0) return;
        placeDock(groupRef, (dockWidthPx(remembered.current, unit, total) / total) * 100);
        return;
      }
      if (!meta.isUserInteraction && !keyed.current) return;
      if (share === undefined || total <= 0) return;
      if (share < COLLAPSED) {
        if (!locked) latest.current.onHide();
        return;
      }
      const px = (share / 100) * total;
      remembered.current = px;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        saveTimer.current = null;
        writeString(DOCK_WIDTH_KEY, String(Math.round(px)));
        latest.current.onResized();
      }, SAVE_MS);
    },
    [groupRef],
  );

  const onSeparatorKey = useCallback((event: KeyboardEvent<HTMLElement>) => {
    keyed.current = true;
    try {
      latest.current.keyResize(event);
    } finally {
      keyed.current = false;
    }
  }, []);

  const dock = useMemo(
    () =>
      mounted
        ? {
            fill: shown === "diff",
            groupClass: shown === "diff" ? FILL_GROUP : undefined,
            pageProps: shown === "diff" ? HIDDEN_PAGE : undefined,
            size: frozen.size,
            min: `${SIDE.min}rem`,
            max: `${SIDE.max}rem`,
            pageMin: `${PAGE_MIN}rem`,
            collapsible: !zen,
            label,
            onLayout,
            onSeparatorKey,
          }
        : null,
    [mounted, shown, frozen.size, zen, label, onLayout, onSeparatorKey],
  );
  return { dock, shown, fits, compact: size.width > 0 && size.width < COMPACT * rem };
}
