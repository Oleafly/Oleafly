import { type Dispatch, type SetStateAction, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FloatingBar } from "@/components/ui/floating-bar";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { cn } from "@/lib/utils";
import { MAX_PREVIEW_SCALE, MIN_PREVIEW_SCALE } from "./preview-zoom";
import type { PdfFitMode } from "./use-pdf-reader";

const ZOOM_PRESETS = [0.25, 0.5, 0.75, 1, 1.5, 2, 4];
const ZOOM_STEP = 0.2;
const REACH_PX = 160;
const SHOW_FOR_MS = 1500;

export function PdfZoomBar({
  scale,
  setScale,
  setClampedScale,
  userZoom,
  fitPreview,
  disabled,
  detached = false,
}: Readonly<{
  scale: number;
  setScale: Dispatch<SetStateAction<number>>;
  setClampedScale: (next: number) => void;
  userZoom: (mutate: () => void) => void;
  fitPreview: (mode: PdfFitMode) => boolean;
  disabled: boolean;
  detached?: boolean;
}>) {
  const { t } = useTranslation(["preview"]);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [flash, setFlash] = useState(false);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shownScale = useRef(scale);
  const showForAWhile = useRef(() => {
    setFlash(true);
    if (flashTimer.current !== null) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(false), SHOW_FOR_MS);
  });
  const percent = Math.round(scale * 100);
  const zoomOut = () => userZoom(() => setScale((value) => Math.max(MIN_PREVIEW_SCALE, value - ZOOM_STEP)));
  const zoomIn = () => userZoom(() => setScale((value) => Math.min(MAX_PREVIEW_SCALE, value + ZOOM_STEP)));

  useEffect(() => {
    if (shownScale.current === scale) return;
    shownScale.current = scale;
    showForAWhile.current();
  }, [scale]);

  useEffect(
    () => () => {
      if (flashTimer.current !== null) clearTimeout(flashTimer.current);
    },
    [],
  );

  useEffect(() => {
    const area = wrapRef.current?.parentElement;
    if (!area) return;
    const move = (event: PointerEvent) => {
      const close = area.getBoundingClientRect().bottom - event.clientY <= REACH_PX;
      setNear((current) => (current === close ? current : close));
    };
    const leave = () => setNear(false);
    const scrolled = () => showForAWhile.current();
    area.addEventListener("pointermove", move, { passive: true });
    area.addEventListener("pointerleave", leave);
    area.addEventListener("scroll", scrolled, { capture: true, passive: true });
    return () => {
      area.removeEventListener("pointermove", move);
      area.removeEventListener("pointerleave", leave);
      area.removeEventListener("scroll", scrolled, { capture: true });
    };
  }, []);

  return (
    <div
      ref={wrapRef}
      data-testid="pdf-zoom-bar"
      data-shown={near || menuOpen || flash ? "" : undefined}
      className="pointer-events-none absolute inset-x-0 bottom-12 z-20 flex justify-center"
    >
      <FloatingBar
        aria-label={t(($) => $.preview.zoom.menuLabel, { percent })}
        className={cn(
          "pointer-events-auto opacity-0 transition-opacity duration-150 focus-within:opacity-100 hover:opacity-100 motion-reduce:transition-none",
          (near || menuOpen || flash) && "opacity-100",
        )}
      >
        <TooltipIconButton
          label={t(($) => $.preview.zoom.out)}
          side="top"
          className="rounded-full"
          disabled={disabled || scale <= MIN_PREVIEW_SCALE}
          onClick={zoomOut}
        >
          <Minus aria-hidden />
        </TooltipIconButton>
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen} modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 min-w-16 gap-1 rounded-full px-2 text-sm font-semibold tabular-nums"
              data-testid={detached ? "detached-preview-zoom" : undefined}
              aria-label={t(($) => $.preview.zoom.percentLabel, { percent })}
              disabled={disabled}
            >
              {t(($) => $.preview.zoom.percent, { percent })}
              <ChevronDown aria-hidden className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="center" className="min-w-40">
            <DropdownMenuGroup>
              <DropdownMenuItem onSelect={() => userZoom(() => fitPreview("width"))}>
                {t(($) => $.preview.zoom.fitToWidth)}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => userZoom(() => fitPreview("height"))}>
                {t(($) => $.preview.zoom.fitToHeight)}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => userZoom(() => setScale(1))}>
                {t(($) => $.preview.zoom.reset)}
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              {ZOOM_PRESETS.map((preset) => (
                <DropdownMenuItem key={preset} onSelect={() => userZoom(() => setClampedScale(preset))}>
                  {t(($) => $.preview.zoom.percent, { percent: Math.round(preset * 100) })}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <TooltipIconButton
          label={t(($) => $.preview.zoom.in)}
          side="top"
          className="rounded-full"
          disabled={disabled || scale >= MAX_PREVIEW_SCALE}
          onClick={zoomIn}
        >
          <Plus aria-hidden />
        </TooltipIconButton>
      </FloatingBar>
    </div>
  );
}
