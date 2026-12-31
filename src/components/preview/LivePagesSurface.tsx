import { Suspense, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { open as openUrl } from "@tauri-apps/plugin-shell";
import { safePdfExternalUrl } from "@oleafly/preview/controller";
import { CircleX } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip } from "@/components/ui/tooltip";
import { openLiveError } from "@/features/live-pages/errors";
import type { LiveLink, LivePageInfo, LiveProblem } from "@/features/live-pages/frame";
import {
  currentPage,
  layoutPages,
  PAGE_PADDING,
  type PagePlace,
  placeAt,
  topOf,
  visiblePages,
} from "@/features/live-pages/layout";
import { livePages, retryLivePages, setLiveView, showLivePages, wantLiveText } from "@/features/live-pages/controller";
import { onLiveJump } from "@/features/live-pages/jump";
import { useLivePagesStore } from "@/features/live-pages/store";
import { logError } from "@/lib/log";
import { lazy } from "@/lib/preloadable";
import { cn } from "@/lib/utils";
import { type Flash, LivePage } from "./LivePage";
import { LiveStartup } from "./live-startup";
import { PdfSearchBar } from "./PdfSearchBar";
import { PdfStateMessage } from "./PdfStateMessage";
import { MAX_PREVIEW_SCALE, MIN_PREVIEW_SCALE } from "./preview-zoom";
import { useLiveOutline } from "./use-live-outline";
import { useLiveSearch } from "./use-live-search";
import type { PdfReader } from "./use-pdf-reader";
import { useShownOnce } from "./use-sliding-panel";

const PdfOutlinePanel = lazy(
  () => import("./PdfOutlinePanel").then((module) => ({ default: module.PdfOutlinePanel })),
  { warm: true, intent: "pdf-outline" },
);

const MAX_PAGE_PIXELS = 4096;
const SCALE_SETTLE_MS = 120;
const FLASH_MS = 1200;
/** An edit is on the page long before this. Longer runs say that they go on. */
const BUSY_NOTE_MS = 1000;

function LiveErrors({ errors }: Readonly<{ errors: readonly LiveProblem[] }>) {
  const { t } = useTranslation(["editor"]);
  const first = errors[0];
  if (!first) return null;
  const place = first.path ? `${first.path}${first.line ? `:${first.line}` : ""}` : null;
  return (
    <div className="absolute bottom-3 right-3 z-30">
      <Tooltip
        side="left"
        label={
          <span className="block max-w-72">
            {place ? <span className="block font-mono text-[0.625rem] opacity-80">{place}</span> : null}
            {first.message}
          </span>
        }
      >
        <button
          type="button"
          data-testid="live-errors"
          className="flex rounded-full bg-background shadow-sm"
          onClick={() => {
            openLiveError(first).catch((error: unknown) => logError("open a live error", error));
          }}
        >
          <Badge variant="destructive" className="gap-1">
            <CircleX aria-hidden className="size-3" />
            {t(($) => $.editor.statusLine.errors, { count: errors.length })}
          </Badge>
        </button>
      </Tooltip>
    </div>
  );
}

interface AskedPlace extends PagePlace {
  readonly top: number;
  readonly scale: number;
  readonly partial: boolean;
}

export interface LivePagesSurfaceProps {
  readonly reader: PdfReader;
  readonly projectId: string;
  readonly active: boolean;
}

export function LivePagesSurface({ reader, projectId, active }: Readonly<LivePagesSurfaceProps>) {
  const { t } = useTranslation(["common", "preview", "errors"]);
  const { pdfRef, scrollBoxRef, scale, pdfPageColors, fitMode, fitPreview, resumePosition, savedPage, searchOpen, outlineOpen } = reader;
  const markPage = useRef(reader.markPage);
  markPage.current = reader.markPage;
  const status = useLivePagesStore((state) => state.status);
  const busy = useLivePagesStore((state) => state.busy);
  const error = useLivePagesStore((state) => state.error);
  const pages = useLivePagesStore((state) => (state.projectId === projectId ? state.pages : NO_PAGES));
  const problems = useLivePagesStore((state) => state.problems);
  const errors = useMemo(() => problems.filter(({ severity }) => severity === "error"), [problems]);
  const gaveUp = useLivePagesStore((state) => state.gaveUp);
  const partial = useLivePagesStore((state) => state.partial);
  const drawn = useLivePagesStore((state) => state.drawn);
  const slow = useLasting(busy, BUSY_NOTE_MS);
  const [pointed, setPointed] = useState(false);
  const [focused, setFocused] = useState(false);
  const outlineMounted = useShownOnce(outlineOpen);
  const wordsWanted = pointed || focused || searchOpen || outlineOpen;
  const layout = useMemo(() => layoutPages(pages, scale), [pages, scale]);
  const [range, setRange] = useState<readonly [number, number]>([0, 0]);
  const [flash, setFlash] = useState<Flash | null>(null);
  const place = useRef<PagePlace>({ page: 0, fraction: 0 });
  const asked = useRef<AskedPlace | null>(null);
  const restored = useRef(false);
  const shownScale = useRef<number | null>(null);
  const now = useRef({ pages, layout, scale, partial });
  now.current = { pages, layout, scale, partial };

  useEffect(() => (active ? showLivePages() : undefined), [active]);
  // A pointer that only rests on the pages while someone types asks for nothing.
  useEffect(() => {
    if (busy) setPointed(false);
  }, [busy]);
  useEffect(() => {
    wantLiveText(wordsWanted);
    return () => wantLiveText(false);
  }, [wordsWanted]);

  const look = useCallback(() => {
    const box = scrollBoxRef.current;
    const { pages: shown, layout: placed, scale: at } = now.current;
    if (!box || shown.length === 0 || box.clientHeight === 0) return;
    place.current = placeAt(shown, placed, at, box.scrollTop);
    if (asked.current?.top !== box.scrollTop) asked.current = null;
    const next = visiblePages(placed, box.scrollTop, box.clientHeight);
    setRange((held) => (held[0] === next[0] && held[1] === next[1] ? held : next));
    markPage.current(currentPage(placed, box.scrollTop, box.clientHeight) + 1, shown.length);
  }, [scrollBoxRef]);

  const goTo = useCallback(
    (next: PagePlace) => {
      const box = scrollBoxRef.current;
      const { pages: shown, layout: placed, scale: at } = now.current;
      if (!box || shown.length === 0) return;
      box.scrollTop = topOf(shown, placed, at, next);
      look();
    },
    [look, scrollBoxRef],
  );

  const goToPage = useCallback((page: number) => goTo({ page: page - 1, fraction: 0 }), [goTo]);
  const goToSpot = useCallback(
    ({ page, y }: { page: number; y: number }) =>
      goTo({ page, fraction: Math.min(1, y / (now.current.pages[page]?.height ?? 1)) }),
    [goTo],
  );
  const search = useLiveSearch(reader, goToPage);
  const openOutlineItem = useLiveOutline(reader, goToSpot);
  const { step } = search;

  useImperativeHandle(
    pdfRef,
    () => ({
      gotoPage: goToPage,
      getPosition: () => {
        const { page, fraction } = asked.current ?? place.current;
        return now.current.pages.length > 0 ? { page: page + 1, fraction } : null;
      },
      gotoPosition: ({ page, fraction }) => {
        const next = { page: page - 1, fraction };
        goTo(next);
        const { scale: at, partial: cut } = now.current;
        asked.current = { ...next, top: scrollBoxRef.current?.scrollTop ?? 0, scale: at, partial: cut };
      },
      getFitScale: (mode) => {
        const box = scrollBoxRef.current;
        const page = now.current.pages[place.current.page] ?? now.current.pages[0];
        if (!box || !page) return null;
        const fit =
          mode === "width"
            ? (box.clientWidth - 2 * PAGE_PADDING) / page.width
            : (box.clientHeight - 2 * PAGE_PADDING) / page.height;
        return Math.min(MAX_PREVIEW_SCALE, Math.max(MIN_PREVIEW_SCALE, fit));
      },
      findNext: () => step(1),
      findPrevious: () => step(-1),
      activateOutlineItem: openOutlineItem,
    }),
    [goTo, goToPage, openOutlineItem, scrollBoxRef, step],
  );

  useLayoutEffect(() => {
    const box = scrollBoxRef.current;
    if (!box || pages.length === 0) return;
    if (!restored.current) {
      restored.current = true;
      resumePosition.current();
      look();
      return;
    }
    const held = asked.current;
    const sought = held && (held.partial || (fitMode && held.scale !== scale)) ? held : null;
    const top = topOf(pages, layout, scale, sought ?? place.current);
    if (Math.abs(box.scrollTop - top) > 1) box.scrollTop = top;
    if (sought) asked.current = { ...sought, top: box.scrollTop, scale, partial };
    look();
  }, [fitMode, layout, look, pages, partial, resumePosition, scale, scrollBoxRef]);

  const pageWidth = pages[0]?.width ?? 0;
  const pageHeight = pages[0]?.height ?? 0;
  useEffect(() => {
    if (pageWidth > 0 && pageHeight > 0 && fitMode) fitPreview(fitMode);
  }, [fitMode, fitPreview, pageHeight, pageWidth]);

  const waiting = pages.length === 0;
  const [first, last] = range;
  const largest = Math.max(pageWidth, pageHeight, 1);
  const pixelScale = Math.min(scale * (globalThis.devicePixelRatio || 1), MAX_PAGE_PIXELS / largest);
  useEffect(() => {
    if (!active) return;
    if (waiting) {
      // The first run typesets as far as the page the reader was on.
      const page = savedPage.current() - 1;
      setLiveView({ first: page, last: page, scale: pixelScale });
      return;
    }
    const show = () => {
      shownScale.current = pixelScale;
      setLiveView({ first, last, scale: pixelScale });
    };
    // While someone zooms, the pictures there are stretch until it rests.
    if (shownScale.current === pixelScale || !livePages.canvasOf(first)) {
      show();
      return;
    }
    const timer = setTimeout(show, SCALE_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [active, first, last, pixelScale, savedPage, waiting]);

  useEffect(
    () =>
      onLiveJump((spot) => {
        const box = scrollBoxRef.current;
        const { layout: placed, scale: at } = now.current;
        const top = (placed.tops[spot.page] ?? 0) + spot.y * at;
        if (box && (top < box.scrollTop || top + spot.height * at > box.scrollTop + box.clientHeight)) {
          box.scrollTop = Math.max(0, top - box.clientHeight / 3);
          look();
        }
        setFlash({ ...spot, at: performance.now() });
      }),
    [look, scrollBoxRef],
  );
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash]);

  const onLink = useCallback(
    (link: LiveLink) => {
      if (link.uri) {
        const url = safePdfExternalUrl(link.uri);
        if (url) openUrl(url).catch((error: unknown) => logError("open a link from the live pages", error));
        return;
      }
      if (link.spot) {
        goToSpot(link.spot);
        return;
      }
      const page = now.current.pages.findIndex((info) => info.destinations.some(({ name }) => name === link.destination));
      const spot = now.current.pages[page]?.destinations.find(({ name }) => name === link.destination);
      if (spot) goToSpot({ page, y: spot.y });
    },
    [goToSpot],
  );

  const failed = status === "failed";
  const broken = !failed && waiting && (gaveUp || (status === "ready" && errors.length > 0));
  const empty = !failed && !broken && waiting && status === "ready" && !partial;
  const opening = !failed && !broken && !empty && (waiting || !drawn);
  const note = partial
    ? t(($) => $.preview.live.rest)
    : slow && !opening && !waiting
      ? t(($) => $.preview.live.updating)
      : null;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only notes that the pointer or the focus is on the pages
    <div
      className="relative h-full min-h-0 bg-sidebar"
      data-testid="live-surface"
      data-status={status}
      data-busy={busy || undefined}
      onPointerMove={() => setPointed(true)}
      onPointerLeave={(event) => setPointed(event.buttons !== 0)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => setFocused(event.currentTarget.contains(event.relatedTarget))}
    >
      {outlineMounted ? (
        <Suspense fallback={null}>
          <PdfOutlinePanel
            id="pdf-outline-panel"
            open={outlineOpen && !waiting}
            state={reader.outlineState}
            pdfRef={pdfRef}
            onClose={() => reader.setOutlineOpen(false)}
          />
        </Suspense>
      ) : null}
      {searchOpen ? (
        <PdfSearchBar
          id="pdf-search-panel"
          inputRef={reader.searchInputRef}
          query={reader.searchInput}
          onQueryChange={reader.setSearchInput}
          state={reader.searchState}
          pdfRef={pdfRef}
          onClose={() => {
            reader.setSearchOpen(false);
            reader.setSearchInput("");
          }}
        />
      ) : null}
      <section
        ref={reader.attachScrollBox}
        aria-label={t(($) => $.preview.live.label)}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the pages scroll with the keyboard
        tabIndex={0}
        data-select-all-scope
        className={cn("isolate h-full overflow-auto", waiting && "invisible")}
        onScroll={() => {
          look();
          reader.onScrollPosition();
        }}
      >
        <div
          className="group/pdf relative mx-auto min-w-full"
          data-pdf-colors={pdfPageColors}
          style={{ width: layout.width, height: layout.height }}
        >
          {pages.slice(Math.max(0, first - 1), last + 2).map((info) => (
            <LivePage
              key={info.index}
              index={info.index}
              info={info}
              top={layout.tops[info.index] ?? 0}
              scale={scale}
              flash={flash?.page === info.index ? flash : null}
              wordsWanted={wordsWanted}
              matches={search.matchesOn(info.index)}
              onLink={onLink}
            />
          ))}
        </div>
      </section>
      {failed || broken || empty || opening ? (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-sidebar px-6">
          {failed ? (
            <PdfStateMessage
              kind="error"
              title={t(($) => $.preview.live.failedTitle)}
              detail={error ?? t(($) => $.preview.live.failedDetail)}
              onRetry={retryLivePages}
              retryLabel={t(($) => $.common.actions.retry)}
            />
          ) : broken ? (
            <PdfStateMessage
              kind="error"
              title={t(($) => $.errors.live_pages.failed)}
              detail={errors[0]?.message ?? t(($) => $.preview.live.failedDetail)}
            />
          ) : empty ? (
            <p className="text-sm text-muted-foreground" role="status">
              {t(($) => $.preview.live.empty)}
            </p>
          ) : (
            <LiveStartup />
          )}
        </div>
      ) : null}
      {note ? (
        <output
          data-testid="live-note"
          className="pointer-events-none absolute bottom-3 left-3 z-20 flex max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-full border bg-background px-3 py-1 text-xs text-muted-foreground shadow-sm"
        >
          <Spinner size="sm" />
          <span className="truncate">{note}</span>
        </output>
      ) : null}
      {failed || waiting ? null : <LiveErrors errors={errors} />}
    </div>
  );
}

/** Whether something has been true for a while. */
function useLasting(on: boolean, delay: number): boolean {
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!on) {
      setLasting(false);
      return;
    }
    const timer = setTimeout(() => setLasting(true), delay);
    return () => clearTimeout(timer);
  }, [delay, on]);
  return lasting;
}

const NO_PAGES: readonly LivePageInfo[] = [];
