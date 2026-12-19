import * as React from "react";
import { cn } from "@/lib/utils";

type Phase = "closed" | "entering" | "opening" | "open" | "closing";

const TIMING = "duration-250 ease-drawer motion-reduce:transition-none";

function slideMs(element: HTMLElement): number {
  const seconds = Number.parseFloat(getComputedStyle(element).transitionDuration);
  return Number.isFinite(seconds) ? seconds * 1000 : 0;
}

function settled(phase: Phase): Phase {
  if (phase === "opening") return "open";
  if (phase === "closing") return "closed";
  return phase;
}

function nextPhase(phase: Phase, open: boolean, element: HTMLElement): Phase {
  if (open) {
    if (phase === "closed") return "entering";
    if (phase === "closing") return "opening";
    if (phase !== "entering") return phase;
    element.getBoundingClientRect();
    return slideMs(element) > 0 ? "opening" : "open";
  }
  if (phase === "closed" || phase === "closing") return phase;
  return slideMs(element) > 0 ? "closing" : "closed";
}

export function Collapse({
  open,
  keepMounted = false,
  wrapperClassName,
  className,
  children,
  ...props
}: Readonly<
  Omit<React.ComponentProps<"div">, "hidden"> & {
    open: boolean;
    keepMounted?: boolean | "shell";
    wrapperClassName?: string;
  }
>) {
  const slide = React.useRef<HTMLDivElement>(null);
  const [phase, setPhase] = React.useState<Phase>(open ? "open" : "closed");

  React.useLayoutEffect(() => {
    const element = slide.current;
    if (element) setPhase(nextPhase(phase, open, element));
    else if (open) setPhase("entering");
  }, [open, phase]);

  React.useEffect(() => {
    const element = slide.current;
    if (!element || (phase !== "opening" && phase !== "closing")) return;
    const settle = () => setPhase(settled);
    const ended = (event: TransitionEvent) => {
      if (event.target === element && event.propertyName === "grid-template-rows") settle();
    };
    element.addEventListener("transitionend", ended);
    const late = setTimeout(settle, slideMs(element) + 120);
    return () => {
      element.removeEventListener("transitionend", ended);
      clearTimeout(late);
    };
  }, [phase]);

  const shown = phase !== "closed";
  if (!shown && !keepMounted) return null;
  const expanded = phase === "opening" || phase === "open";
  return (
    <div
      ref={slide}
      hidden={!shown}
      className={cn(
        "grid grid-cols-[minmax(0,1fr)] transition-[grid-template-rows]",
        TIMING,
        expanded ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        wrapperClassName,
      )}
    >
      <div
        className={cn(
          "min-h-0 transition-opacity",
          TIMING,
          expanded ? "opacity-100" : "opacity-0",
          phase !== "open" && "overflow-hidden",
        )}
      >
        <div {...props} hidden={!shown} className={className}>
          {shown || keepMounted === true ? children : null}
        </div>
      </div>
    </div>
  );
}
