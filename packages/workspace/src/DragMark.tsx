import type { Rect } from "./geometry";

const MARK = {
  origin: "border-dashed border-primary/60 bg-primary/10",
  landing:
    "border-primary bg-primary/15 transition-[left,top,width,height] duration-100 motion-reduce:transition-none",
} as const;

export interface DragMarkProps {
  readonly kind: keyof typeof MARK;
  readonly rect: Readonly<Record<keyof Rect, number | string>>;
  readonly fixed?: boolean;
  readonly [data: `data-${string}`]: string | number | undefined;
}

export function DragMark({ kind, rect, fixed = false, ...data }: DragMarkProps) {
  const { left, top, width, height } = rect;
  return (
    <div
      aria-hidden
      data-drag-mark={kind}
      {...data}
      className={`pointer-events-none ${fixed ? "fixed" : "absolute z-30"} rounded-md border-2 ${MARK[kind]}`}
      style={{ left, top, width, height }}
    />
  );
}
