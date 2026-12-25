import { Suspense } from "react";
import { loadNamespace } from "@/i18n";
import { lazy } from "@/lib/preloadable";
import { useFilesStore } from "@/store/files";
import { useAskStore } from "./ask";
import { useRunStore } from "./runs";

const Dialogs = lazy(() => Promise.all([import("./ActionDialogs"), loadNamespace("automation")]).then(([module]) => ({ default: module.ActionDialogs })));
/** Brings the dialogs' code in while a menu is still open, so they appear without a pause. */
export const preloadActionDialogs = (): void => void Dialogs.preload().catch(() => {});

const Card = lazy(() => Promise.all([import("./RunCard"), loadNamespace("automation")]).then(([module]) => ({ default: module.RunCard })));

/** Questions, approvals and results. Nothing loads until an action needs one. */
export function ActionDialogHost() {
  const needed = useAskStore((state) => state.request !== null || state.trust !== null || state.result !== null);
  return needed ? (
    <Suspense fallback={null}>
      <Dialogs />
    </Suspense>
  ) : null;
}

export function RunCardHost() {
  const projectId = useFilesStore((state) => state.projectId);
  const run = useRunStore((state) => (state.card === null ? undefined : state.runs.find((entry) => entry.id === state.card)));
  return run && run.projectId === projectId ? (
    <Suspense fallback={null}>
      <Card key={run.id} run={run} />
    </Suspense>
  ) : null;
}
