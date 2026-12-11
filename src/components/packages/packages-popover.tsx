import { type ComponentType, Suspense, useState } from "react";
import { Package } from "lucide-react";
import { LoadingState } from "@/components/ui/empty";
import { Popover } from "@/components/ui/popover";
import { Tooltip } from "@/components/ui/tooltip";
import { lazy } from "@/lib/preloadable";

type PanelProps = Readonly<{ open: boolean; onClose: () => void }>;

const LatexPanel = lazy(() =>
  import("./LatexPackagesDialog").then((module) => ({ default: module.LatexPackagesPanel })),
);
const TypstPanel = lazy(() =>
  import("@/components/typst-packages/TypstPackagesDialog").then((module) => ({ default: module.TypstPackagesPanel })),
);

function PackagesPopover({ label, loading, Panel }: Readonly<{ label: string; loading: string; Panel: ComponentType<PanelProps> }>) {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip label={label} side="bottom">
      <Popover
        ariaLabel={label}
        contentAriaLabel={label}
        align="right"
        closeOnClick={false}
        open={open}
        onOpenChange={setOpen}
        className="flex max-h-[min(70vh,36rem)] w-[30rem] max-w-[92vw] flex-col overflow-hidden p-0"
        trigger={<Package className="size-4" />}
      >
        <Suspense fallback={<LoadingState className="p-3" label={loading} />}>
          <Panel open={open} onClose={() => setOpen(false)} />
        </Suspense>
      </Popover>
    </Tooltip>
  );
}

export function LatexPackagesButton({ label, loading }: Readonly<{ label: string; loading: string }>) {
  return <PackagesPopover label={label} loading={loading} Panel={LatexPanel} />;
}

export function TypstPackagesButton({ label, loading }: Readonly<{ label: string; loading: string }>) {
  return <PackagesPopover label={label} loading={loading} Panel={TypstPanel} />;
}
