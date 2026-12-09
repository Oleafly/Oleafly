import { readJson, writeJson } from "@/lib/local-storage";

export const MIN_PREVIEW_SCALE = 0.25;
export const MAX_PREVIEW_SCALE = 4;
const MAX_WHEEL_STEP = 1.25;

export type PreviewFitMode = "width" | "height" | null;

export interface PreviewZoomMemory {
  scale: number;
  fitMode: PreviewFitMode;
}

function zoomKey(projectId: string): string {
  return `oleafly.pdf.zoom.${projectId}`;
}

function zoomOf(value: unknown): PreviewZoomMemory | undefined {
  const { scale, fitMode = null } = (value ?? {}) as Partial<PreviewZoomMemory>;
  const fits = fitMode === null || fitMode === "width" || fitMode === "height";
  return typeof scale === "number" && scale >= MIN_PREVIEW_SCALE && scale <= MAX_PREVIEW_SCALE && fits ? { scale, fitMode } : undefined;
}

export function readPreviewZoom(projectId: string | null): PreviewZoomMemory | undefined {
  return projectId ? readJson(zoomKey(projectId), undefined, zoomOf) : undefined;
}

export function writePreviewZoom(projectId: string, memory: PreviewZoomMemory): void {
  writeJson(zoomKey(projectId), memory);
}

export function attachPreviewZoom(
  element: HTMLElement,
  readScale: () => number,
  writeScale: (updater: (scale: number) => number) => void,
) {
  const clamp = (value: number) =>
    Math.min(MAX_PREVIEW_SCALE, Math.max(MIN_PREVIEW_SCALE, value));
  const onWheel = (event: WheelEvent) => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    const factor = Math.min(MAX_WHEEL_STEP, Math.max(1 / MAX_WHEEL_STEP, Math.exp(-event.deltaY * 0.01)));
    writeScale((scale) => clamp(scale * factor));
  };
  let startScale: number | null = null;
  const onGestureStart = (event: Event) => {
    event.preventDefault();
    startScale = readScale();
  };
  const onGestureChange = (event: Event) => {
    event.preventDefault();
    const gestureScale = (event as Event & { scale?: number }).scale;
    const start = startScale;
    if (start !== null && typeof gestureScale === "number" && gestureScale > 0) {
      writeScale(() => clamp(start * gestureScale));
    }
  };
  const onGestureEnd = () => {
    startScale = null;
  };
  element.addEventListener("wheel", onWheel, { passive: false });
  element.addEventListener("gesturestart", onGestureStart, { passive: false });
  element.addEventListener("gesturechange", onGestureChange, { passive: false });
  element.addEventListener("gestureend", onGestureEnd);
  return () => {
    element.removeEventListener("wheel", onWheel);
    element.removeEventListener("gesturestart", onGestureStart);
    element.removeEventListener("gesturechange", onGestureChange);
    element.removeEventListener("gestureend", onGestureEnd);
  };
}
