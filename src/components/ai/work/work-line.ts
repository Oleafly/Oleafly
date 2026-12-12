import type { ComponentType } from "react";

export type WorkRowIcon = ComponentType<{ className?: string; "aria-hidden"?: boolean }>;

export const WORK_LINE = "flex min-h-6 w-full min-w-0 items-center gap-1.5 px-0.5 text-sm leading-relaxed";

export const WORK_ICON = "flex size-6 shrink-0 items-center justify-center text-muted-foreground";
