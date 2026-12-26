import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { POPOVER_CONTENT, POPOVER_MOTION } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export type PopoverAnchor = { getBoundingClientRect(): DOMRect } | (() => DOMRect);
export type PopoverSide = "top" | "right" | "bottom" | "left";

const COLLISION_PADDING = 12;

export function sideWithRoom(
  anchor: DOMRect,
  size: { width: number; height: number },
  bounds: DOMRect,
  gap: number,
  order: readonly PopoverSide[],
): PopoverSide {
  const room: Record<PopoverSide, number> = {
    bottom: bounds.bottom - anchor.bottom,
    top: anchor.top - bounds.top,
    right: bounds.right - anchor.right,
    left: anchor.left - bounds.left,
  };
  const spare = (side: PopoverSide) => room[side] - gap - (side === "top" || side === "bottom" ? size.height : size.width);
  return order.find((side) => spare(side) >= 0) ?? order.reduce((best, side) => (spare(side) > spare(best) ? side : best));
}

function collisionBounds(boundary: Element | null | undefined): DOMRect {
  const box = boundary?.getBoundingClientRect() ?? new DOMRect(0, 0, window.innerWidth, window.innerHeight);
  return new DOMRect(
    box.left + COLLISION_PADDING,
    box.top + COLLISION_PADDING,
    Math.max(0, box.width - COLLISION_PADDING * 2),
    Math.max(0, box.height - COLLISION_PADDING * 2),
  );
}

interface AnchoredPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchor: PopoverAnchor;
  contextElement?: Element | null;
  container?: HTMLElement | null;
  collisionBoundary?: Element | null;
  side?: PopoverSide;
  sides?: readonly PopoverSide[];
  align?: "start" | "center" | "end";
  sideOffset?: number;
  hideWhenDetached?: boolean;
  bare?: boolean;
  className?: string;
  ariaLabel: string;
  onOpenAutoFocus?: (event: Event) => void;
  onCloseAutoFocus?: (event: Event) => void;
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  onInteractOutside?: (event: Event) => void;
  onFocusOutside?: (event: Event) => void;
  children: ReactNode;
}

function measure(anchor: PopoverAnchor) {
  return typeof anchor === "function" ? anchor() : anchor.getBoundingClientRect();
}

export function AnchoredPopover({
  open,
  onOpenChange,
  anchor,
  contextElement,
  container,
  collisionBoundary,
  side = "bottom",
  sides,
  align = "start",
  sideOffset = 4,
  hideWhenDetached = false,
  bare = false,
  className,
  ariaLabel,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onEscapeKeyDown,
  onInteractOutside,
  onFocusOutside,
  children,
}: Readonly<AnchoredPopoverProps>) {
  const latest = useRef(anchor);
  useLayoutEffect(() => {
    latest.current = anchor;
  }, [anchor]);
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const [roomy, setRoomy] = useState<PopoverSide | null>(null);
  useLayoutEffect(() => {
    if (!open || !sides || !content) return;
    const pick = () =>
      setRoomy(
        sideWithRoom(
          measure(latest.current),
          { width: content.offsetWidth, height: content.offsetHeight },
          collisionBounds(collisionBoundary),
          sideOffset,
          sides,
        ),
      );
    pick();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(pick) : null;
    observer?.observe(content);
    if (contextElement) observer?.observe(contextElement);
    window.addEventListener("scroll", pick, true);
    window.addEventListener("resize", pick);
    return () => {
      observer?.disconnect();
      window.removeEventListener("scroll", pick, true);
      window.removeEventListener("resize", pick);
    };
  }, [open, sides, content, contextElement, collisionBoundary, sideOffset]);
  const virtualRef = useMemo(
    () => ({
      current: {
        getBoundingClientRect: () => measure(latest.current),
        contextElement: contextElement ?? undefined,
      },
    }),
    [contextElement],
  );

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <PopoverPrimitive.Anchor virtualRef={virtualRef} />
      <PopoverPrimitive.Portal container={container ?? undefined}>
        <PopoverPrimitive.Content
          ref={setContent}
          aria-label={ariaLabel}
          side={sides ? (roomy ?? side) : side}
          align={align}
          sideOffset={sideOffset}
          collisionBoundary={collisionBoundary ?? undefined}
          collisionPadding={COLLISION_PADDING}
          hideWhenDetached={hideWhenDetached}
          onOpenAutoFocus={onOpenAutoFocus}
          onCloseAutoFocus={onCloseAutoFocus}
          onEscapeKeyDown={onEscapeKeyDown}
          onInteractOutside={onInteractOutside}
          onFocusOutside={onFocusOutside}
          data-bare={bare ? "" : undefined}
          data-glass={bare ? undefined : ""}
          className={cn(bare ? `${POPOVER_MOTION} rounded-lg` : POPOVER_CONTENT, className)}
        >
          {children}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
