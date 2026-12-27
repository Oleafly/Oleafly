import { type CSSProperties, type RefObject, useEffect, useRef } from "react";
import { DotPattern } from "@/components/ui/dot-pattern";
import { GridPattern } from "@/components/ui/grid-pattern";
import type { BackgroundPattern } from "@/store/settings";

export const HOME_PATTERN_SPOTLIGHT_RADIUS = 240;
const SPOTLIGHT_DIAMETER = HOME_PATTERN_SPOTLIGHT_RADIUS * 2;
const SPOTLIGHT_MASK =
  "radial-gradient(circle closest-side, #000 0%, rgb(0 0 0 / 0.78) 28%, rgb(0 0 0 / 0.48) 54%, rgb(0 0 0 / 0.16) 80%, transparent 100%)";

const SPOTLIGHT_LAYER_STYLE: CSSProperties = {
  opacity: 0,
  maskImage: SPOTLIGHT_MASK,
  WebkitMaskImage: SPOTLIGHT_MASK,
  maskRepeat: "no-repeat",
  WebkitMaskRepeat: "no-repeat",
  maskSize: `${SPOTLIGHT_DIAMETER}px ${SPOTLIGHT_DIAMETER}px`,
  WebkitMaskSize: `${SPOTLIGHT_DIAMETER}px ${SPOTLIGHT_DIAMETER}px`,
  maskPosition: `${-SPOTLIGHT_DIAMETER}px ${-SPOTLIGHT_DIAMETER}px`,
  WebkitMaskPosition: `${-SPOTLIGHT_DIAMETER}px ${-SPOTLIGHT_DIAMETER}px`,
};

const LIGHT_DOT_HIGHLIGHT_STYLE: CSSProperties = {
  fill: "color-mix(in srgb, var(--foreground) 65%, transparent)",
};

const DARK_DOT_HIGHLIGHT_STYLE: CSSProperties = {
  backgroundImage:
    "radial-gradient(color-mix(in srgb, var(--foreground) 46%, transparent) 1px, transparent 1px)",
  backgroundSize: "22px 22px",
};

const LIGHT_GRID_HIGHLIGHT_STYLE: CSSProperties = {
  stroke: "color-mix(in srgb, var(--foreground) 34%, transparent)",
};

const DARK_GRID_HIGHLIGHT_STYLE: CSSProperties = {
  stroke: "color-mix(in srgb, var(--foreground) 22%, transparent)",
};

export function HomeBackgroundPattern({
  pattern,
  hostRef,
}: Readonly<{
  pattern: BackgroundPattern;
  hostRef: RefObject<HTMLDivElement | null>;
}>) {
  const spotlightRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (pattern === "none") return;
    const host = hostRef.current;
    const layer = spotlightRef.current;
    if (!host || !layer) return;

    let frame = 0;
    let clientX = 0;
    let clientY = 0;

    const paint = () => {
      frame = 0;
      const rect = host.getBoundingClientRect();
      const x = Math.round(clientX - rect.left - HOME_PATTERN_SPOTLIGHT_RADIUS);
      const y = Math.round(clientY - rect.top - HOME_PATTERN_SPOTLIGHT_RADIUS);
      const position = `${x}px ${y}px`;
      layer.style.setProperty("mask-position", position);
      layer.style.setProperty("-webkit-mask-position", position);
      layer.style.opacity = "1";
      layer.dataset.active = "true";
    };

    const onMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      clientX = event.clientX;
      clientY = event.clientY;
      if (!frame) frame = requestAnimationFrame(paint);
    };

    const onLeave = () => {
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      layer.style.opacity = "0";
      layer.dataset.active = "false";
    };

    host.addEventListener("pointermove", onMove, { passive: true });
    host.addEventListener("pointerleave", onLeave);
    window.addEventListener("blur", onLeave);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      host.removeEventListener("pointermove", onMove);
      host.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("blur", onLeave);
    };
  }, [pattern, hostRef]);

  if (pattern === "none") return null;

  return (
    <>
      {pattern === "grid" ? <GridPattern width={44} height={44} className="home-grid-fade" /> : null}
      {pattern === "dots" ? (
        <>
          <DotPattern width={22} height={22} radius={1} className="dark:hidden" />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 hidden dark:block dark:bg-[radial-gradient(oklch(1_0_0/0.17)_1px,transparent_1px)] dark:bg-[length:22px_22px]"
          />
        </>
      ) : null}
      <div
        ref={spotlightRef}
        aria-hidden="true"
        data-home-pattern-spotlight={pattern}
        data-active="false"
        style={SPOTLIGHT_LAYER_STYLE}
        className="pointer-events-none absolute inset-0 transition-opacity duration-200 motion-reduce:transition-none"
      >
        {pattern === "grid" ? (
          <>
            <GridPattern width={44} height={44} className="dark:hidden" style={LIGHT_GRID_HIGHLIGHT_STYLE} />
            <GridPattern width={44} height={44} className="hidden dark:block" style={DARK_GRID_HIGHLIGHT_STYLE} />
          </>
        ) : (
          <>
            <DotPattern width={22} height={22} radius={1} className="dark:hidden" style={LIGHT_DOT_HIGHLIGHT_STYLE} />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 hidden dark:block"
              style={DARK_DOT_HIGHLIGHT_STYLE}
            />
          </>
        )}
      </div>
    </>
  );
}
