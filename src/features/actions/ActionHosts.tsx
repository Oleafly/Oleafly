import { Suspense } from "react";
import { loadNamespace } from "@/i18n";
import { lazy } from "@/lib/preloadable";
import { useAskStore } from "./ask";

const Dialogs = lazy(() => Promise.all([import("./ActionDialogs"), loadNamespace("automation")]).then(([module]) => ({ default: module.ActionDialogs })));
export const preloadActionDialogs = (): void => void Dialogs.preload().catch(() => {});

export function ActionDialogHost() {
  const needed = useAskStore((state) => state.request !== null || state.trust !== null || state.result !== null);
  return needed ? (
    <Suspense fallback={null}>
      <Dialogs />
    </Suspense>
  ) : null;
}
