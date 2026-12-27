import { memo, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PageTextLayer } from "@oleafly/preview/pageText";
import { PDF_PAGE_WRAP_CLASSES } from "@oleafly/preview/pageClasses";
import type { PdfSearchMatch } from "@oleafly/preview/pdfSearch";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip } from "@/components/ui/tooltip";
import type { LiveLink, LivePageInfo, LivePlace } from "@/features/live-pages/frame";
import { livePages, liveText, openLiveSource } from "@/features/live-pages/controller";
import { useLivePagesStore } from "@/features/live-pages/store";
import { logError } from "@/lib/log";
import { cn } from "@/lib/utils";

/** A page that comes right away needs no spinner. */
const SPINNER_DELAY_MS = 100;

export interface Flash extends LivePlace {
  readonly at: number;
}

export interface PageMatch {
  readonly match: PdfSearchMatch;
  readonly active: boolean;
}

/** Shows the page's picture, and an older one until a newer is drawn. */
function useDrawing(index: number, holder: RefObject<HTMLDivElement | null>): boolean {
  const [drawn, setDrawn] = useState(() => livePages.canvasOf(index) !== null);
  useLayoutEffect(() => {
    const attach = () => {
      const canvas = livePages.canvasOf(index);
      const element = holder.current;
      if (!canvas || !element) return;
      setDrawn(true);
      if (element.firstChild === canvas) return;
      canvas.className = "block size-full";
      element.replaceChildren(canvas);
    };
    attach();
    return livePages.watch(index, attach);
  }, [holder, index]);
  return drawn;
}

/** Lays the page's words over its picture, and takes them off while the page is newer. */
function useWords(
  index: number,
  scale: number,
  wanted: boolean,
  matches: readonly PageMatch[],
  holder: RefObject<HTMLDivElement | null>,
): readonly LiveLink[] | null {
  const { t } = useTranslation(["preview"]);
  const version = useLivePagesStore((state) => state.textVersion);
  const layer = useRef<{ key: string; words: PageTextLayer } | null>(null);
  const reading = useRef<string | null>(null);
  const [links, setLinks] = useState<readonly LiveLink[] | null>(null);
  const [laid, setLaid] = useState(0);
  const now = useRef({ scale, t });
  now.current = { scale, t };

  useEffect(() => {
    void version;
    const text = liveText();
    const key = text?.keyOf(index) ?? null;
    if (key === null) {
      reading.current = null;
      layer.current?.words.remove();
      layer.current = null;
      setLinks(null);
      return;
    }
    if (!wanted || !text || layer.current?.key === key || reading.current === key) return;
    reading.current = key;
    const lay = async () => {
      const [{ layPageText }, words] = await Promise.all([import("@oleafly/preview/pageText"), text.read(index)]);
      const element = holder.current;
      if (reading.current !== key || !element) return;
      const translate = now.current.t as unknown as (name: string, params?: Record<string, unknown>) => string;
      const next = await layPageText(words, {
        page: index + 1,
        scale: now.current.scale,
        holder: element,
        t: (name, params) => translate(`preview:package.${name}`, params),
      });
      if (reading.current !== key) {
        next.remove();
        return;
      }
      reading.current = null;
      layer.current?.words.remove();
      layer.current = { key, words: next };
      next.zoom(now.current.scale);
      setLinks(words.links);
      setLaid((count) => count + 1);
    };
    lay().catch((error: unknown) => {
      if (reading.current === key) reading.current = null;
      void logError("read the words of a live page", error);
    });
  }, [holder, index, version, wanted]);

  useLayoutEffect(() => layer.current?.words.zoom(scale), [scale]);

  useEffect(() => {
    void laid;
    layer.current?.words.mark(matches);
  }, [laid, matches]);

  useEffect(
    () => () => {
      reading.current = null;
      layer.current?.words.remove();
      layer.current = null;
    },
    [],
  );
  return links;
}

function selectionTouches(element: Element): boolean {
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed) return false;
  return Array.from({ length: selection.rangeCount }, (_, at) => selection.getRangeAt(at)).some((range) =>
    range.intersectsNode(element),
  );
}

/** A click goes to the source at that spot. Clicks on links aren't meant for the page. */
function useSourceClicks(index: number, scale: number, page: RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    const element = page.current;
    if (!element) return;
    const onClick = (event: MouseEvent) => {
      if ((event.target as Element).closest("button") || selectionTouches(element)) return;
      const box = element.getBoundingClientRect();
      openLiveSource(index, (event.clientX - box.left) / scale, (event.clientY - box.top) / scale).catch(
        (error: unknown) => logError("open the source of a live page", error),
      );
    };
    element.addEventListener("click", onClick);
    return () => element.removeEventListener("click", onClick);
  }, [index, page, scale]);
}

function PageLink({ link, scale, onFollow }: Readonly<{ link: LiveLink; scale: number; onFollow: (link: LiveLink) => void }>) {
  const { t } = useTranslation(["preview"]);
  const { uri, spot, destination } = link;
  const button = (
    <button
      type="button"
      tabIndex={-1}
      aria-label={uri ?? (spot ? t(($) => $.preview.live.page, { page: spot.page + 1 }) : (destination ?? undefined))}
      className="block size-full cursor-pointer"
      onClick={() => onFollow(link)}
    />
  );
  return (
    <div
      className="absolute z-[2]"
      style={{
        left: link.left * scale,
        top: link.top * scale,
        width: (link.right - link.left) * scale,
        height: (link.bottom - link.top) * scale,
      }}
    >
      {uri === null ? (
        button
      ) : (
        <Tooltip label={uri} className="size-full">
          {button}
        </Tooltip>
      )}
    </div>
  );
}

export const LivePage = memo(function LivePage({
  index,
  info,
  top,
  scale,
  flash,
  wordsWanted,
  matches,
  onLink,
}: Readonly<{
  index: number;
  info: LivePageInfo;
  top: number;
  scale: number;
  flash: Flash | null;
  wordsWanted: boolean;
  matches: readonly PageMatch[];
  onLink: (link: LiveLink) => void;
}>) {
  const { t } = useTranslation(["preview"]);
  const page = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLDivElement>(null);
  const drawn = useDrawing(index, picture);
  const found = useWords(index, scale, wordsWanted, matches, words);
  const links = found ?? info.links;
  useSourceClicks(index, scale, page);
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (drawn) {
      setLate(false);
      return;
    }
    const timer = setTimeout(() => setLate(true), SPINNER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [drawn]);

  return (
    // biome-ignore lint/a11y/useSemanticElements: a page of a document has no element of its own
    <div
      ref={page}
      role="group"
      aria-label={t(($) => $.preview.live.page, { page: index + 1 })}
      aria-busy={!drawn || undefined}
      data-testid="live-page"
      data-page={index + 1}
      data-pdf-rendered={drawn}
      className={cn(PDF_PAGE_WRAP_CLASSES, "absolute! left-1/2 -translate-x-1/2")}
      style={{ top, width: info.width * scale, height: info.height * scale }}
    >
      <div ref={picture} className="absolute inset-0" />
      {!drawn && late ? (
        <div className="absolute inset-0 flex items-center justify-center" data-testid="live-page-loading">
          <Spinner size="lg" className="text-muted-foreground" />
        </div>
      ) : null}
      <div ref={words} className="absolute inset-0" />
      {links.map((link) => (
        <PageLink
          key={`${link.left} ${link.top} ${link.uri ?? link.destination}`}
          link={link}
          scale={scale}
          onFollow={onLink}
        />
      ))}
      {flash ? (
        <div
          key={flash.at}
          aria-hidden
          data-testid="live-flash"
          className="pointer-events-none absolute z-[2] animate-out rounded-sm bg-primary/30 fade-out fill-mode-forwards duration-1000"
          style={{ left: flash.x * scale, top: flash.y * scale, width: flash.width * scale, height: flash.height * scale }}
        />
      ) : null}
    </div>
  );
});
