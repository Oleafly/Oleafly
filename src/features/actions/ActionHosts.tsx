import { Suspense } from "react";
import { loadNamespace } from "@/i18n";
import { lazy } from "@/lib/preloadable";
import { useAskStore } from "./ask";

const Dialogs = lazy(() => Promise.all([import("./ActionDialogs"), loadNamespace("automation")]).then(([module]) => ({ default: module.ActionDialogs })));
/** Brings the dialogs' code in while a menu is still open, so they appear without a pause. */
export const preloadActionDialogs = (): void => void Dialogs.preload().catch(() => {});

/** Questions, approvals and results in a window. Nothing loads until an action needs one. */
export function ActionDialogHost() {
  const needed = useAskStore((state) => state.request !== null || state.trust !== null || state.result !== null);
  return needed ? (
    <Suspense fallback={null}>
      <Dialogs />
    </Suspense>
  ) : null;
}
