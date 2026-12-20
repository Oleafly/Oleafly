import type * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center whitespace-nowrap rounded-full border font-medium leading-none",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-primary text-primary-foreground",
        secondary:
          "border-transparent bg-secondary text-secondary-foreground",
        outline: "border-border text-foreground",
        quiet: "border-border bg-muted text-foreground",
        muted: "border-transparent bg-muted text-foreground/60",
        primaryGhost:
          "border-primary/20 bg-primary/10 text-primary",
        countTint:
          "border-primary/20 bg-primary/10 text-[color-mix(in_oklab,var(--primary)_82%,black)] dark:border-primary/30 dark:bg-primary/15 dark:text-[color-mix(in_oklab,var(--primary)_70%,white)]",
        success:
          "border-transparent bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
        warning:
          "border-transparent bg-amber-500/10 text-amber-700 dark:text-amber-300",
        destructive: "border-transparent bg-destructive/10 text-destructive",
        info: "border-transparent bg-sky-500/10 text-sky-700 dark:text-sky-300",
        cyan: "border-transparent bg-cyan-500/10 text-cyan-700 dark:text-cyan-300",
        comment: "border-transparent bg-comment-active text-comment-ink",
        onPrimary: "border-transparent bg-primary-foreground/20 text-primary-foreground",
        tag: "border-[color-mix(in_srgb,var(--tag-ink)_14%,transparent)] bg-[color-mix(in_srgb,var(--tag)_50%,transparent)] text-(--tag-ink) dark:border-transparent dark:bg-[color-mix(in_srgb,var(--tag)_16%,transparent)] dark:text-(--tag)",
      },
      size: {
        default: "px-2 py-0.5 text-xs",
        sm: "px-1.5 py-0.5 text-[0.625rem]",
        count:
          "absolute -right-0.5 -top-0.5 h-3.5 min-w-[0.875rem] border-background px-1 text-[0.5625rem] font-bold",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export type BadgeVariant = NonNullable<VariantProps<typeof badgeVariants>["variant"]>;

export const TAG_COLORS = {
  red: "#ffadad",
  orange: "#ffd6a5",
  yellow: "#fdffb6",
  green: "#caffbf",
  cyan: "#9bf6ff",
  blue: "#a0c4ff",
  violet: "#bdb2ff",
  pink: "#ffc6ff",
  white: "#fffffc",
} as const;

export type TagColor = keyof typeof TAG_COLORS;

const TAG_INKS: Readonly<Record<TagColor, string>> = {
  red: "#b91c1c",
  orange: "#9a3412",
  yellow: "#a16207",
  green: "#15803d",
  cyan: "#0e7490",
  blue: "#1d4ed8",
  violet: "#6d28d9",
  pink: "#a21caf",
  white: "#525252",
};

export function tagStyle(color: TagColor): React.CSSProperties {
  return { "--tag": TAG_COLORS[color], "--tag-ink": TAG_INKS[color] } as React.CSSProperties;
}

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {
  asChild?: boolean;
}

function Badge({ className, variant, size, asChild = false, ...props }: BadgeProps) {
  const Component = asChild ? Slot : "span";
  return <Component className={cn(badgeVariants({ variant, size }), className)} {...props} />;
}

export { Badge, badgeVariants };
