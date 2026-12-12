import { Suspense } from "react";
import { lazy } from "@/lib/preloadable";
import { useTypstDocumentPanelStore } from "@/store/typst-document-panels";

const DocumentInsightsDialog = lazy(() =>
  import("@/components/editor/DocumentInsightsPanel").then((module) => ({ default: module.DocumentInsightsDialog })),
);
const DocumentSettingsDialog = lazy(() =>
  import("@/components/editor/DocumentSettingsPanel").then((module) => ({
    default: module.DocumentSettingsDialog,
  })),
);

export function TypstDocumentPanels() {
  const panel = useTypstDocumentPanelStore((state) => state.panel);
  const anchored = useTypstDocumentPanelStore((state) => (state.panel ? state.anchors[state.panel] > 0 : false));
  const closePanel = useTypstDocumentPanelStore((state) => state.closePanel);
  if (!panel || anchored) return null;
  return (
    <Suspense fallback={null}>
      {panel === "insights" ? (
        <DocumentInsightsDialog onClose={closePanel} />
      ) : (
        <DocumentSettingsDialog onClose={closePanel} />
      )}
    </Suspense>
  );
}
