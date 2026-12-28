import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { PdfLoadState, PdfViewerHandle, PdfViewPosition } from "@/components/pdf/PdfViewer";
import { readJson, writeJson } from "@/lib/local-storage";

const SAVE_DELAY_MS = 200;
const SAME_SPOT = 0.0001;

interface StoredPosition extends PdfViewPosition {
  at: number;
}

const positionKey = (projectId: string | null) => `oleafly.pdf.page.${projectId}`;

function positionOf(value: unknown): StoredPosition {
  const { page, fraction, at } = ((typeof value === "number" ? { page: value } : value) ?? {}) as Partial<StoredPosition>;
  return {
    page: typeof page === "number" && Number.isSafeInteger(page) && page > 0 ? page : 1,
    fraction: typeof fraction === "number" && fraction >= 0 && fraction <= 1 ? fraction : 0,
    at: typeof at === "number" && at > 0 ? at : 0,
  };
}

function stored(projectId: string | null): StoredPosition {
  return readJson(positionKey(projectId), { page: 1, fraction: 0, at: 0 }, positionOf);
}

export function readPdfPosition(projectId: string | null): PdfViewPosition {
  const { page, fraction } = stored(projectId);
  return { page, fraction };
}

interface Remembered {
  projectId: string | null;
  saved: StoredPosition;
  ready: boolean;
  offset: { top: number; left: number } | null;
  unsaved: boolean;
}

function remembered(projectId: string | null): Remembered {
  return { projectId, saved: stored(projectId), ready: false, offset: null, unsaved: false };
}

export function usePdfPosition(
  projectId: string | null,
  viewer: RefObject<PdfViewerHandle | null>,
  scrollBox?: RefObject<HTMLElement | null>,
  keepOffset = false,
  active = true,
) {
  const [first] = useState(() => remembered(projectId));
  const position = useRef(first);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { capture, flush, later, goTo } = useRef({
    capture() {
      const shown = position.current.ready ? (viewer.current?.getPosition?.() ?? null) : null;
      const { saved } = position.current;
      if (!shown || (shown.page === saved.page && Math.abs(shown.fraction - saved.fraction) < SAME_SPOT)) return false;
      position.current.saved = { ...shown, at: Date.now() };
      position.current.unsaved = true;
      return true;
    },
    flush() {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
      const { projectId: id, saved, unsaved } = position.current;
      if (!id || !unsaved) return;
      position.current.unsaved = false;
      if (stored(id).at <= saved.at) writeJson(positionKey(id), saved);
    },
    later() {
      const newest = stored(position.current.projectId);
      if (newest.at <= position.current.saved.at) return false;
      position.current.saved = newest;
      return true;
    },
    goTo() {
      const { page, fraction } = position.current.saved;
      const handle = viewer.current;
      if (handle?.gotoPosition) handle.gotoPosition({ page, fraction });
      else handle?.gotoPage(page);
    },
  }).current;
  if (position.current.projectId !== projectId) {
    flush();
    position.current = remembered(projectId);
  }
  useEffect(() => {
    const leave = () => {
      const box = scrollBox?.current;
      if (active && (!box || (box.isConnected && box.clientHeight > 0))) capture();
      flush();
    };
    const hidden = () => {
      if (document.visibilityState === "hidden") flush();
    };
    globalThis.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      globalThis.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [active, capture, flush, scrollBox]);
  useEffect(() => {
    if (active && position.current.ready && later()) goTo();
  }, [active, later, goTo]);
  useLayoutEffect(
    () => () => {
      const box = scrollBox?.current;
      if (!box || (box.isConnected && box.clientHeight > 0 && document.visibilityState !== "hidden")) capture();
      flush();
    },
    [capture, flush, scrollBox],
  );
  const record = (soon: boolean) => {
    if (!projectId || !active || !capture()) return;
    if (soon) flush();
    else timer.current ??= setTimeout(flush, SAVE_DELAY_MS);
  };
  return {
    savedPage() {
      later();
      return position.current.saved.page;
    },
    onLoad(state: PdfLoadState) {
      const box = scrollBox?.current;
      if (state.status === "loading") {
        if (keepOffset && box && position.current.ready) {
          position.current.offset = { top: box.scrollTop, left: box.scrollLeft };
        }
        flush();
        position.current.ready = false;
      }
      if (state.status === "ready") {
        const offset = position.current.offset;
        position.current.offset = null;
        if (!later() && keepOffset && offset && box) {
          box.scrollTop = offset.top;
          box.scrollLeft = offset.left;
        } else {
          goTo();
        }
        position.current.ready = true;
      }
    },
    onPage() {
      record(true);
    },
    onScroll() {
      record(false);
    },
  };
}
