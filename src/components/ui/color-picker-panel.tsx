import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pipette } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  type ColorFormat,
  formatColor,
  type Hsv,
  hexToRgb,
  hsvToRgb,
  parseColor,
  rgbToHex,
  rgbToHsv,
} from "@/lib/color-space";
import { cn } from "@/lib/utils";

const FALLBACK = "#3b82f6";
const FORMATS: readonly { value: ColorFormat; label: string }[] = [
  { value: "hex", label: "HEX" },
  { value: "rgb", label: "RGB" },
  { value: "hsl", label: "HSL" },
];
const STEP = 0.02;
const HUE_STEP = 3;
const TRACK = "relative h-3 w-full cursor-pointer touch-none rounded-full border-2 border-transparent focus-visible:border-focus";
const THUMB =
  "pointer-events-none absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white drop-shadow";

interface EyeDropperLike {
  open(): Promise<{ sRGBHex: string }>;
}

function eyeDropper(): (new () => EyeDropperLike) | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { EyeDropper?: new () => EyeDropperLike }).EyeDropper ?? null;
}

function unit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function hsvOf(hex: string, hue: number): Hsv {
  const next = rgbToHsv(hexToRgb(hex) ?? hexToRgb(FALLBACK) ?? { r: 59, g: 130, b: 246 });
  return next.s === 0 || next.v === 0 ? { ...next, h: hue } : next;
}

function dragHandlers(onMove: (x: number, y: number) => void) {
  const move = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    onMove(unit((event.clientX - box.left) / box.width), unit((event.clientY - box.top) / box.height));
  };
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      event.currentTarget.setPointerCapture?.(event.pointerId);
      move(event);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) move(event);
    },
  };
}

export function ColorPickerPanel({
  value,
  onChange,
  className,
}: Readonly<{ value: string; onChange: (hex: string) => void; className?: string }>) {
  const { t } = useTranslation(["common"]);
  const [hsv, setHsv] = useState<Hsv>(() => hsvOf(value, 0));
  const [format, setFormat] = useState<ColorFormat>("hex");
  const [draft, setDraft] = useState<string | null>(null);
  const hex = rgbToHex(hsvToRgb(hsv));

  const seen = useRef(value);
  useEffect(() => {
    if (seen.current === value) return;
    seen.current = value;
    if (!hexToRgb(value)) return;
    setHsv((current) => (rgbToHex(hsvToRgb(current)) === value.toLowerCase() ? current : hsvOf(value, current.h)));
  }, [value]);

  const apply = (next: Hsv) => {
    setHsv(next);
    setDraft(null);
    onChange(rgbToHex(hsvToRgb(next)));
  };
  const applyHex = (next: string) => apply(hsvOf(next, hsv.h));
  const commit = () => {
    if (draft === null) return;
    const parsed = parseColor(draft, format);
    if (parsed) applyHex(parsed);
    setDraft(null);
  };

  const area = dragHandlers((x, y) => apply({ ...hsv, s: x, v: 1 - y }));
  const hue = dragHandlers((x) => apply({ ...hsv, h: Math.min(359.99, x * 360) }));

  const areaKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, Partial<Hsv>> = {
      ArrowLeft: { s: unit(hsv.s - STEP) },
      ArrowRight: { s: unit(hsv.s + STEP) },
      ArrowUp: { v: unit(hsv.v + STEP) },
      ArrowDown: { v: unit(hsv.v - STEP) },
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    event.stopPropagation();
    apply({ ...hsv, ...move });
  };
  const hueKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    const delta = { ArrowLeft: -HUE_STEP, ArrowDown: -HUE_STEP, ArrowRight: HUE_STEP, ArrowUp: HUE_STEP }[event.key];
    if (delta === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    apply({ ...hsv, h: (hsv.h + delta + 360) % 360 });
  };

  const Picker = eyeDropper();
  const pickFromScreen = () => {
    if (!Picker) return;
    new Picker()
      .open()
      .then((result) => applyHex(result.sRGBHex))
      .catch(() => undefined);
  };

  return (
    <div data-testid="color-picker-panel" className={cn("flex w-56 flex-col gap-3 p-1", className)}>
      <div
        role="slider"
        tabIndex={0}
        aria-label={t(($) => $.common.colorPicker.area)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(hsv.s * 100)}
        aria-valuetext={t(($) => $.common.colorPicker.areaValue, {
          saturation: Math.round(hsv.s * 100),
          brightness: Math.round(hsv.v * 100),
        })}
        {...area}
        onKeyDown={areaKeys}
        className="relative h-36 w-full cursor-crosshair touch-none rounded-md border-2 border-transparent focus-visible:border-focus"
        style={{
          backgroundImage: "linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent)",
          backgroundColor: `hsl(${hsv.h} 100% 50%)`,
          backgroundOrigin: "border-box",
        }}
      >
        <span
          aria-hidden
          className={cn(THUMB, "top-auto translate-y-1/2")}
          style={{ left: `${hsv.s * 100}%`, bottom: `${hsv.v * 100}%`, backgroundColor: hex }}
        />
      </div>
      <div className="flex items-center gap-2">
        {Picker ? (
          <Button
            type="button"
            variant="secondary"
            size="icon"
            className="size-8 shrink-0"
            aria-label={t(($) => $.common.colorPicker.eyedropper)}
            onClick={pickFromScreen}
          >
            <Pipette aria-hidden />
          </Button>
        ) : null}
        <div
          role="slider"
          tabIndex={0}
          aria-label={t(($) => $.common.colorPicker.hue)}
          aria-valuemin={0}
          aria-valuemax={360}
          aria-valuenow={Math.round(hsv.h)}
          {...hue}
          onKeyDown={hueKeys}
          className={TRACK}
          style={{
            backgroundImage: "linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)",
            backgroundOrigin: "border-box",
          }}
        >
          <span aria-hidden className={THUMB} style={{ left: `${(hsv.h / 360) * 100}%`, backgroundColor: `hsl(${hsv.h} 100% 50%)` }} />
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <SegmentedControl<ColorFormat>
          size="sm"
          ariaLabel={t(($) => $.common.colorPicker.format)}
          value={format}
          onValueChange={(next) => {
            setFormat(next);
            setDraft(null);
          }}
          options={FORMATS}
          className="w-full"
          itemClassName="flex-1"
        />
        <Input
          aria-label={t(($) => $.common.colorPicker.value)}
          value={draft ?? formatColor(hex, format)}
          spellCheck={false}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Enter") commit();
            if (event.key === "Escape" && draft !== null) {
              event.preventDefault();
              setDraft(null);
            }
          }}
          className="h-7 w-full px-2 font-mono text-xs"
        />
      </div>
    </div>
  );
}
