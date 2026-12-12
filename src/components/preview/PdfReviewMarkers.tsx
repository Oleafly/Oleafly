import { type RefObject, useEffect, useState } from "react";
import { pdfPageBox } from "@/components/pdf/pdfController";
import { cn } from "@/lib/utils";

export interface ReviewMarker {
  key: string;
  page: number;
  y: number;
  active: boolean;
  elsewhere: boolean;
  removal?: boolean;
}

interface Placed {
  key: string;
  top: number;
  active: boolean;
  elsewhere: boolean;
  removal: boolean;
}

function place(scroller: HTMLElement, markers: readonly ReviewMarker[]): Placed[] {
  const total = scroller.scrollHeight;
  if (total <= 0) return [];
  const placed: Placed[] = [];
  for (const marker of markers) {
    const wrap = scroller.querySelector<HTMLElement>(`[data-page="${marker.page}"]`);
    if (!wrap) continue;
    const box = pdfPageBox(marker.page);
    const fraction = box && box.height > 0 ? Math.min(1, Math.max(0, marker.y / box.height)) : 0;
    const top = (wrap.offsetTop + fraction * wrap.offsetHeight) / total;
    placed.push({ key: marker.key, top, active: marker.active, elsewhere: marker.elsewhere, removal: marker.removal === true });
  }
  return placed;
}

function tickTone(marker: Omit<Placed, "key" | "top">): string {
  if (marker.active) return marker.removal ? "h-1 bg-diff-delete-text" : "h-1 bg-diff-insert-text";
  if (marker.elsewhere) return "bg-diff-insert-strong/50";
  return marker.removal ? "bg-diff-delete-strong" : "bg-diff-insert-strong";
}

export function PdfReviewMarkers({
  scrollerRef,
  markers,
}: Readonly<{ scrollerRef: RefObject<HTMLElement | null>; markers: readonly ReviewMarker[] }>) {
  const [placed, setPlaced] = useState<Placed[]>([]);
  const [track, setTrack] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        setPlaced(place(scroller, markers));
        setTrack((current) =>
          current?.top === scroller.offsetTop && current.height === scroller.clientHeight
            ? current
            : { top: scroller.offsetTop, height: scroller.clientHeight },
        );
      });
    };
    update();
    const content = scroller.firstElementChild;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(scroller);
    if (content) observer?.observe(content);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [scrollerRef, markers]);
  if (placed.length === 0) return null;
  return (
    <div
      aria-hidden
      className={cn("pointer-events-none absolute right-0 z-10 w-2.5", !track?.height && "inset-y-0")}
      style={track?.height ? { top: track.top, height: track.height } : undefined}
    >
      {placed.map((marker) => (
        <span
          key={marker.key}
          className={cn("absolute right-0.5 left-0.5 h-0.5 rounded-full", tickTone(marker))}
          style={{ top: `calc(${(marker.top * 100).toFixed(3)}% - 1px)` }}
        />
      ))}
    </div>
  );
}
