import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const COVER_SIZE = {
  xs: "size-3 rounded-full",
  lg: "h-12 w-9 rounded-[4px]",
} as const;

export function ProjectCoverMark({
  color,
  size = "xs",
  className,
  children,
}: Readonly<{ color: string; size?: keyof typeof COVER_SIZE; className?: string; children?: ReactNode }>) {
  return (
    <span
      aria-hidden="true"
      data-project-cover={color}
      style={{ backgroundColor: color }}
      className={cn("relative block shrink-0 overflow-hidden border border-black/10", COVER_SIZE[size], className)}
    >
      {children}
    </span>
  );
}
