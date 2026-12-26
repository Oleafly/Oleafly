import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PdfSearchMatch } from "@oleafly/preview/pdfSearch";
import { liveText } from "@/features/live-pages/controller";
import { useLivePagesStore } from "@/features/live-pages/store";
import type { PageMatch } from "./LivePage";
import { INITIAL_PDF_SEARCH_STATE, type PdfReader } from "./use-pdf-reader";

const PROGRESS_INTERVAL_MS = 80;
const NO_MATCHES: readonly PageMatch[] = [];

interface Found {
  readonly matches: readonly PdfSearchMatch[];
  readonly active: number;
}

const NOTHING: Found = { matches: [], active: -1 };

/** Searches the words of the live pages, and again when they change. */
export function useLiveSearch(reader: PdfReader, goToPage: (page: number) => void) {
  const { t } = useTranslation(["preview"]);
  const { searchOpen, deferredSearch, setSearchState } = reader;
  const version = useLivePagesStore((state) => state.textVersion);
  const total = useLivePagesStore((state) => state.pages.length);
  const query = searchOpen ? deferredSearch.trim() : "";
  const [found, setFound] = useState<Found>(NOTHING);
  const last = useRef({ query: "", found: NOTHING });
  last.current.found = found;

  useEffect(() => {
    void version;
    if (!query) {
      last.current.query = "";
      setFound(NOTHING);
      setSearchState(INITIAL_PDF_SEARCH_STATE);
      return;
    }
    const text = liveText();
    const document = text?.document() ?? null;
    const again = last.current.query === query;
    if (text?.unreadable) {
      last.current.query = "";
      setFound(NOTHING);
      setSearchState({ ...INITIAL_PDF_SEARCH_STATE, status: "error", query, message: t(($) => $.preview.live.unreadable) });
      return;
    }
    // Until typing rests, the matches found before stay counted.
    if (!document) {
      if (!again) {
        setFound(NOTHING);
        setSearchState({ ...INITIAL_PDF_SEARCH_STATE, status: "searching", query, totalPages: total });
      }
      return;
    }
    const controller = new AbortController();
    let shownAt = 0;
    const search = async () => {
      const { searchPdfDocument } = await import("@oleafly/preview/pdfSearch");
      const matches = await searchPdfDocument(document, query, controller.signal, ({ scannedPages, totalPages }) => {
        const now = performance.now();
        if (again || controller.signal.aborted || now - shownAt < PROGRESS_INTERVAL_MS) return;
        shownAt = now;
        setSearchState({ ...INITIAL_PDF_SEARCH_STATE, status: "searching", query, scannedPages, totalPages });
      });
      if (controller.signal.aborted) return;
      const active = matches.length === 0 ? -1 : again ? Math.min(Math.max(0, last.current.found.active), matches.length - 1) : 0;
      last.current.query = query;
      setFound({ matches, active });
      const first = matches[active];
      if (!again && first) goToPage(first.pageNumber);
    };
    search().catch(() => {
      if (controller.signal.aborted) return;
      setSearchState({ ...INITIAL_PDF_SEARCH_STATE, status: "error", query, message: t(($) => $.preview.package.search.failed) });
    });
    return () => controller.abort();
  }, [goToPage, query, setSearchState, t, total, version]);

  useEffect(() => {
    if (!query || last.current.query !== query) return;
    setSearchState({
      status: "success",
      query,
      current: found.active + 1,
      total: found.matches.length,
      scannedPages: total,
      totalPages: total,
    });
  }, [found, query, setSearchState, total]);

  const step = useCallback(
    (by: 1 | -1) => {
      const { matches, active } = last.current.found;
      if (matches.length === 0) return;
      const next = (active + by + matches.length) % matches.length;
      setFound({ matches, active: next });
      const match = matches[next];
      if (match) goToPage(match.pageNumber);
    },
    [goToPage],
  );

  const byPage = useMemo(() => {
    const pages = new Map<number, PageMatch[]>();
    found.matches.forEach((match, at) => {
      const list = pages.get(match.pageNumber - 1) ?? [];
      list.push({ match, active: at === found.active });
      pages.set(match.pageNumber - 1, list);
    });
    return pages;
  }, [found]);

  return { step, matchesOn: (page: number) => byPage.get(page) ?? NO_MATCHES };
}
