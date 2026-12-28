import { type CSSProperties, useId } from "react";
import { cn } from "@/lib/utils";

export function GridPattern({
  width = 20,
  height = 20,
  x = -1,
  y = -1,
  strokeDasharray = "0",
  className,
  style,
}: Readonly<{
  width?: number;
  height?: number;
  x?: number;
  y?: number;
  strokeDasharray?: string;
  className?: string;
  style?: CSSProperties;
}>) {
  const id = useId().replaceAll(":", "");
  return (
    <svg
      aria-hidden="true"
      style={style}
      className={cn(
        "pointer-events-none absolute inset-0 h-full w-full fill-gray-400/50 stroke-gray-400/50 dark:fill-gray-400/20 dark:stroke-gray-400/20",
        className
      )}
    >
      <defs>
        <pattern
          id={id}
          width={width}
          height={height}
          patternUnits="userSpaceOnUse"
          x={x}
          y={y}
        >
          <path d={`M.5 ${height}V.5H${width}`} fill="none" strokeDasharray={strokeDasharray} />
        </pattern>
      </defs>
      <rect width="100%" height="100%" strokeWidth={0} fill={`url(#${id})`} />
    </svg>
  );
}
