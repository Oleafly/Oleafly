import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const DANGER_HOVER = "hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "border-2 border-transparent bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:border-primary-foreground [&_kbd]:bg-primary-foreground/20 [&_kbd]:text-primary-foreground",
        destructive:
          "border-2 border-transparent bg-destructive text-destructive-foreground hover:bg-destructive/90 focus-visible:border-destructive-foreground",
        outline:
          "border border-input bg-background hover:bg-accent hover:text-accent-foreground focus-visible:border-focus focus-visible:bg-focus focus-visible:text-focus-foreground dark:bg-input/30 dark:hover:bg-input/50 dark:focus-visible:bg-focus",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/80 focus-visible:bg-focus focus-visible:text-focus-foreground",
        ghost: "hover:bg-accent hover:text-accent-foreground focus-visible:bg-focus focus-visible:text-focus-foreground",
        ghostPrimary: "text-primary hover:bg-primary/10 hover:text-primary focus-visible:bg-focus focus-visible:text-focus-foreground",
        link: "text-primary underline-offset-4 hover:underline focus-visible:bg-focus focus-visible:text-focus-foreground",
      },
      size: {
        default: "h-9 px-4 py-2",
        xs: "h-6 rounded-[min(var(--radius-md),0.375rem)] px-2 text-[0.6875rem] [&_svg]:size-3",
        sm: "h-8 rounded-[min(var(--radius-md),0.5rem)] px-3 text-xs",
        compact: "h-7 gap-1.5 rounded-[min(var(--radius-md),0.5rem)] px-2.5 text-xs [&_svg]:size-3.5",
        lg: "h-10 rounded-md px-8",
        icon: "h-9 w-9",
        "icon-compact": "size-7 rounded-[min(var(--radius-md),0.5rem)] [&_svg]:size-3.5",
      },
      danger: { true: DANGER_HOVER },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, danger, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, danger, className }))}
        ref={ref}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";

export { Button, buttonVariants, DANGER_HOVER };
