import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { ACCENT_HIGHLIGHT, ACCENT_HIGHLIGHT_TEXT } from "@/components/ui/sliding-highlight";
import { cn } from "@/lib/utils";

export const NAV_HIGHLIGHT = `rounded-md ${ACCENT_HIGHLIGHT}`;

export type NavItemProps = Readonly<
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
    icon: LucideIcon;
    label: ReactNode;
    active: boolean;
    labelClassName?: string;
  }
>;

export const NavItem = forwardRef<HTMLButtonElement, NavItemProps>(function NavItem(
  { icon: Icon, label, active, labelClassName, className, type = "button", ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-current={active ? "page" : undefined}
      {...props}
      className={cn(
        "flex items-start gap-2.5 rounded-md border px-2.5 py-2 text-left text-sm transition-colors",
        active
          ? `border-transparent font-medium ${ACCENT_HIGHLIGHT_TEXT} focus-visible:border-focus focus-visible:bg-focus focus-visible:text-focus-foreground`
          : "border-transparent text-muted-foreground hover:bg-background/60 hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground",
        className,
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span className={cn("min-w-0 break-words", labelClassName)}>{label}</span>
    </button>
  );
});
