import { Suspense } from "react";
import { lazy } from "@/lib/preloadable";
import { cn } from "@/lib/utils";

const InlineDiffPreview = lazy(() =>
  import("@/components/editor/diff/InlineDiffPreview").then((module) => ({
    default: module.InlineDiffPreview,
  })),
);

export function DiffPreview({
  path,
  oldText,
  newText,
  label,
  loadingLabel,
  className,
  editorClassName,
}: Readonly<{
  path: string;
  oldText: string;
  newText: string;
  label: string;
  loadingLabel: string;
  className?: string;
  editorClassName?: string;
}>) {
  return (
    <div className={cn("overflow-hidden rounded-md border transition-colors focus-within:border-focus", className)}>
      <Suspense fallback={<p className="px-3 py-2 text-[0.6875rem] text-muted-foreground">{loadingLabel}</p>}>
        <InlineDiffPreview path={path} oldText={oldText} newText={newText} ariaLabel={label} className={editorClassName} />
      </Suspense>
    </div>
  );
}
