import { useEffect, useMemo, useRef, useState } from "react";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import type { SynctexRect } from "@/lib/tauri";
import { cn } from "@/lib/utils";

const CLIP_PAD_X = 8;
const PAD_Y = 2;
const MIN_SCALE = 0.25;
const SETTLE_MS = 150;

export interface PdfClipSource {
  pageSize(page: number): Promise<{ width: number; height: number } | null>;
  renderClip(page: number, rect: SynctexRect, canvas: HTMLCanvasElement, cssScale: number, pixelRatio: number): Promise<boolean>;
}

export function cropArea(boxes: readonly SynctexRect[], size: { width: number; height: number } | null): SynctexRect | null {
  if (boxes.length === 0) return null;
  const page = boxes[0].page;
  const onPage = boxes.filter((box) => box.page === page);
  const left = Math.min(...onPage.map((box) => box.x)) - CLIP_PAD_X;
  const top = Math.min(...onPage.map((box) => box.y)) - PAD_Y;
  const right = Math.max(...onPage.map((box) => box.x + box.width)) + CLIP_PAD_X;
  const bottom = Math.max(...onPage.map((box) => box.y + box.height)) + PAD_Y;
  const x = Math.max(0, left);
  const y = Math.max(0, top);
  return {
    page,
    x,
    y,
    width: Math.max(1, (size ? Math.min(size.width, right) : right) - x),
    height: Math.max(1, (size ? Math.min(size.height, bottom) : bottom) - y),
  };
}

function clipScale(area: Pick<SynctexRect, "width">, maxWidth: number, maxScale: number): number {
  return Math.max(MIN_SCALE, Math.min(maxScale, maxWidth / area.width));
}

const TONE = {
  removed:
    "bg-diff-delete-strong/55 before:absolute before:inset-x-0 before:top-1/2 before:h-[1.5px] before:-translate-y-1/2 before:bg-diff-delete-text",
  added: "bg-diff-insert-strong/60 after:absolute after:inset-x-0 after:bottom-0 after:h-[1.5px] after:bg-diff-insert-text",
} as const;

function usePixelRatio(): number {
  const [ratio, setRatio] = useState(() => window.devicePixelRatio || 1);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(`(resolution: ${ratio}dppx)`);
    const change = () => setRatio(window.devicePixelRatio || 1);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, [ratio]);
  return ratio;
}

export function PdfClip({
  source,
  boxes,
  marks,
  tone,
  maxWidth,
  maxScale,
  missing,
  className,
}: Readonly<{
  source: PdfClipSource | null;
  boxes: readonly SynctexRect[];
  marks: readonly SynctexRect[];
  tone: keyof typeof TONE;
  maxWidth: number;
  maxScale: number;
  missing: string;
  className?: string;
}>) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pixelRatio = usePixelRatio();
  const drawWidth = useDebouncedValue(maxWidth, SETTLE_MS);
  const drawScale = useDebouncedValue(maxScale, SETTLE_MS);
  const [sized, setSized] = useState<{ boxes: readonly SynctexRect[]; area: SynctexRect | null } | null>(null);
  const [drawn, setDrawn] = useState<"loading" | "ready" | "missing">("loading");
  const guess = useMemo(() => cropArea(boxes, null), [boxes]);
  const area = sized?.boxes === boxes ? sized.area : undefined;

  useEffect(() => {
    if (!source || boxes.length === 0) {
      setSized({ boxes, area: null });
      return;
    }
    let live = true;
    void source
      .pageSize(boxes[0].page)
      .catch(() => null)
      .then((size) => {
        if (live) setSized({ boxes, area: size ? cropArea(boxes, size) : null });
      });
    return () => {
      live = false;
    };
  }, [source, boxes]);

  const renderScale = area ? clipScale(area, drawWidth, drawScale) : 0;
  useEffect(() => {
    const canvas = canvasRef.current;
    if (area === undefined) {
      setDrawn("loading");
      return;
    }
    if (!area || !source || !canvas || renderScale <= 0) {
      setDrawn("missing");
      return;
    }
    let live = true;
    setDrawn((current) => (current === "ready" ? current : "loading"));
    void source
      .renderClip(area.page, area, canvas, renderScale, pixelRatio)
      .catch(() => false)
      .then((ok) => {
        if (live) setDrawn(ok ? "ready" : "missing");
      });
    return () => {
      live = false;
    };
  }, [source, area, renderScale, pixelRatio]);

  const shown = area ?? guess;
  const gone = drawn === "missing" || !shown;
  const scale = shown ? clipScale(shown, maxWidth, maxScale) : 1;
  const placed = drawn === "ready" && area ? marks.filter((mark) => mark.page === area.page) : [];
  return (
    <>
      {gone ? <span className="block text-xs text-muted-foreground">{missing}</span> : null}
      <span
        data-pdf-clip=""
        className={cn(gone ? "hidden" : "relative block overflow-hidden rounded-sm bg-white", className)}
        style={shown ? { width: `${shown.width * scale}px`, height: `${shown.height * scale}px` } : undefined}
      >
        <canvas ref={canvasRef} className="block size-full!" />
        {area
          ? placed.map((mark) => (
              <span
                key={`${mark.x}:${mark.y}:${mark.width}`}
                aria-hidden
                data-clip-mark={tone}
                className={cn("pointer-events-none absolute rounded-[1px]", TONE[tone])}
                style={{
                  left: `${((mark.x - area.x) / area.width) * 100}%`,
                  top: `${((mark.y - area.y) / area.height) * 100}%`,
                  width: `${(mark.width / area.width) * 100}%`,
                  height: `${(mark.height / area.height) * 100}%`,
                }}
              />
            ))
          : null}
        {drawn === "loading" ? <span aria-hidden className="absolute inset-0 animate-pulse bg-muted/60" /> : null}
      </span>
    </>
  );
}
