import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

export function PathArrow({ className }: Readonly<{ className?: string }>) {
  return <ChevronRight aria-hidden className={cn("size-4 shrink-0 text-muted-foreground/60 rtl:rotate-180", className)} />;
}
