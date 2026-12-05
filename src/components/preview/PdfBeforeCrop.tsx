import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ReviewChange } from "@/features/pdf-review/model";
import { reviewBeforeDocument } from "@/features/pdf-review/store";
import type { SynctexRect } from "@/lib/tauri";

const PAD_X = 8;
const PAD_Y = 1;
const MAX_WIDTH_PX = 320;
const MAX_HEIGHT_PX = 220;

export function cropArea(boxes: readonly SynctexRect[], size: { width: number; height: number } | null): SynctexRect | null {
  if (boxes.length === 0) return null;
  const page = boxes[0].page;
  const onPage = boxes.filter((box) => box.page === page);
  const left = Math.min(...onPage.map((box) => box.x)) - PAD_X;
  const top = Math.min(...onPage.map((box) => box.y)) - PAD_Y;
  const right = Math.max(...onPage.map((box) => box.x + box.width)) + PAD_X;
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

export function PdfBeforeCrop({ change }: Readonly<{ change: ReviewChange }>) {
  const { t } = useTranslation(["annotations"]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing">("loading");
  const [area, setArea] = useState<SynctexRect | null>(null);
  const boxes = change.beforeBoxes.length > 0 ? change.beforeBoxes : change.beforeWords;
  useEffect(() => {
    const document = reviewBeforeDocument();
    const canvas = canvasRef.current;
    if (!document || !canvas || boxes.length === 0) {
      setState("missing");
      return;
    }
    let live = true;
    setState("loading");
    void (async () => {
      const size = await document.pageSize(boxes[0].page);
      const rect = cropArea(boxes, size);
      if (!live || !rect) {
        if (live) setState("missing");
        return;
      }
      const scale = Math.min(MAX_WIDTH_PX / rect.width, MAX_HEIGHT_PX / rect.height, 2);
      const ok = await document.renderClip(rect.page, rect, canvas, scale, window.devicePixelRatio || 1);
      if (!live) return;
      setArea(rect);
      setState(ok ? "ready" : "missing");
    })();
    return () => {
      live = false;
    };
  }, [boxes]);
  const highlights =
    area && state === "ready"
      ? change.beforeWords.filter((word) => word.page === area.page)
      : [];
  return (
    <figure className="mt-1.5 space-y-1">
      <figcaption className="text-[0.6875rem] font-medium text-muted-foreground">
        {t(($) => $.annotations.review.beforeTitle)}
      </figcaption>
      {state === "missing" ? (
        <p className="text-xs text-muted-foreground">{t(($) => $.annotations.review.beforeUnavailable)}</p>
      ) : null}
      <div className={state === "missing" ? "hidden" : "relative inline-block overflow-hidden rounded-sm border bg-white"}>
        <canvas
          ref={canvasRef}
          aria-label={t(($) => $.annotations.review.beforeLabel, { number: change.number })}
          role="img"
          className="block"
        />
        {area
          ? highlights.map((word) => (
              <span
                key={`${word.x}:${word.y}:${word.width}`}
                aria-hidden
                className="pointer-events-none absolute rounded-[1px] bg-diff-delete-strong/50"
                style={{
                  left: `${((word.x - area.x) / area.width) * 100}%`,
                  top: `${((word.y - area.y) / area.height) * 100}%`,
                  width: `${(word.width / area.width) * 100}%`,
                  height: `${(word.height / area.height) * 100}%`,
                }}
              />
            ))
          : null}
        {state === "loading" ? <div className="absolute inset-0 animate-pulse bg-muted/60" /> : null}
      </div>
    </figure>
  );
}
