import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { liveText } from "@/features/live-pages/controller";
import { useLivePagesStore } from "@/features/live-pages/store";
import type { LiveOutline } from "@/features/live-pages/text";
import { logError } from "@/lib/log";
import type { PdfReader } from "./use-pdf-reader";

/** Keeps the outline panel's list in step with the live pages while it is open. */
export function useLiveOutline(reader: PdfReader, goTo: (place: { page: number; y: number }) => void) {
  const { t } = useTranslation(["preview"]);
  const { outlineOpen, setOutlineState } = reader;
  const version = useLivePagesStore((state) => state.textVersion);
  const outline = useRef<LiveOutline | null>(null);

  useEffect(() => {
    void version;
    if (!outlineOpen) return;
    const text = liveText();
    if (text?.unreadable) {
      setOutlineState({ status: "error", items: [], message: t(($) => $.preview.live.unreadable) });
      return;
    }
    if (!text?.document()) {
      if (!outline.current) setOutlineState({ status: "loading", items: [] });
      return;
    }
    let current = true;
    text.outline().then(
      (next) => {
        if (!current) return;
        outline.current = next;
        const message = next.items.length === 0 ? t(($) => $.preview.live.emptyOutline) : undefined;
        setOutlineState({ status: "success", items: next.items, message });
      },
      (error: unknown) => {
        void logError("read the outline of the live pages", error);
        if (current) setOutlineState({ status: "error", items: [], message: t(($) => $.preview.live.unreadable) });
      },
    );
    return () => {
      current = false;
    };
  }, [outlineOpen, setOutlineState, t, version]);

  return useCallback(
    (id: string) => {
      outline.current
        ?.placeOf(id)
        .then((place) => place && goTo(place))
        .catch((error: unknown) => logError("go to a heading on the live pages", error));
    },
    [goTo],
  );
}
