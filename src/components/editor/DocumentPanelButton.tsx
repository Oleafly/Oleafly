import { Suspense, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { ScanSearch, SlidersHorizontal } from "lucide-react";
import { LoadingState } from "@/components/ui/empty";
import { Popover } from "@/components/ui/popover";
import { Tooltip } from "@/components/ui/tooltip";
import { lazy } from "@/lib/preloadable";
import { cn } from "@/lib/utils";
import { type TypstDocumentPanel, useTypstDocumentPanelStore } from "@/store/typst-document-panels";

const PANELS = {
  insights: lazy(() => import("./DocumentInsightsPanel").then((module) => ({ default: module.DocumentInsightsPanel }))),
  settings: lazy(() => import("./DocumentSettingsPanel").then((module) => ({ default: module.DocumentSettingsPanel }))),
};

const WIDTHS: Readonly<Record<TypstDocumentPanel, string>> = {
  insights: "w-[28rem] max-h-[min(76vh,40rem)]",
  settings: "w-[32rem] max-h-[min(80vh,44rem)]",
};

export function DocumentPanelButton({ panel, testId }: Readonly<{ panel: TypstDocumentPanel; testId: string }>) {
  const { t } = useTranslation(["editor", "common"]);
  const open = useTypstDocumentPanelStore((state) => state.panel === panel);
  const label = panel === "insights" ? t(($) => $.editor.typstInsights.title) : t(($) => $.editor.typstSettings.title);
  const Icon = panel === "insights" ? ScanSearch : SlidersHorizontal;
  const Panel = PANELS[panel];
  useEffect(() => useTypstDocumentPanelStore.getState().anchorPanel(panel), [panel]);
  const close = () => {
    const store = useTypstDocumentPanelStore.getState();
    if (store.panel === panel) store.closePanel();
  };
  return (
    <Tooltip label={label} side="bottom">
      <Popover
        ariaLabel={label}
        contentAriaLabel={label}
        align="right"
        closeOnClick={false}
        open={open}
        onOpenChange={(next) => (next ? useTypstDocumentPanelStore.getState().openPanel(panel) : close())}
        className={cn("flex max-w-[92vw] flex-col overflow-hidden p-0", WIDTHS[panel])}
        trigger={<Icon data-testid={testId} className="size-4" />}
      >
        <Suspense fallback={<LoadingState size="compact" className="p-3" label={t(($) => $.common.state.loading)} />}>
          <Panel onClose={close} />
        </Suspense>
      </Popover>
    </Tooltip>
  );
}
