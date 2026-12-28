import { useTranslation } from "react-i18next";
import { LIVE_ENGINE_NAMES } from "@/features/live-pages/availability";
import { downloadPercent, useTexyonStore } from "@/features/live-pages/latex/install";
import { type LiveStage, useLivePagesStore } from "@/features/live-pages/store";
import { type DocumentStartupStage, DocumentStartupProgress, type StartupStageStatus } from "./preview-startup";

const STAGES: readonly LiveStage[] = ["engine", "files", "pages", "drawing"];

function statusOf(stage: LiveStage, current: LiveStage): StartupStageStatus {
  const distance = STAGES.indexOf(stage) - STAGES.indexOf(current);
  if (distance < 0) return "complete";
  return distance === 0 ? "running" : "pending";
}

/** The steps of a document that opens on the live pages, like the ones of a PDF. */
export function LiveStartup() {
  const { t } = useTranslation(["preview"]);
  const current = useLivePagesStore((state) => state.stage);
  const engine = useLivePagesStore((state) => state.engine) ?? "latex";
  const progress = useTexyonStore((state) => state.progress);
  const name = LIVE_ENGINE_NAMES[engine];

  const engineDetail = (): string => {
    if (progress?.phase === "downloading") {
      return t(($) => $.preview.live.steps.downloading, { engine: name, percent: downloadPercent(progress) });
    }
    if (progress) return t(($) => $.preview.live.steps.installing, { engine: name });
    if (current !== "engine") return t(($) => $.preview.live.steps.engineReady, { engine: name });
    return engine === "typst"
      ? t(($) => $.preview.live.steps.engineMayDownload, { engine: name })
      : t(($) => $.preview.live.steps.engineStarting, { engine: name });
  };
  const details: Record<LiveStage, string> = {
    engine: engineDetail(),
    files: t(($) => $.preview.live.steps.filesDetail),
    pages: t(($) => $.preview.live.steps.pagesDetail),
    drawing: t(($) => $.preview.live.steps.drawingDetail),
  };
  const labels: Record<LiveStage, string> = {
    engine: t(($) => $.preview.live.steps.engine),
    files: t(($) => $.preview.live.steps.files),
    pages: t(($) => $.preview.live.steps.pages),
    drawing: t(($) => $.preview.live.steps.drawing),
  };
  const stages: DocumentStartupStage[] = STAGES.map((stage) => ({
    id: stage,
    label: labels[stage],
    detail: details[stage],
    status: statusOf(stage, current),
  }));
  return <DocumentStartupProgress stages={stages} />;
}
