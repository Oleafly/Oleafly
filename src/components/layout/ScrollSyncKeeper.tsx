import { useEffect } from "react";
import { logError } from "@/lib/log";
import { useSettingsStore } from "@/store/settings";

export function ScrollSyncKeeper() {
  const enabled = useSettingsStore((state) => state.scrollSync);
  useEffect(() => {
    if (!enabled) return;
    let stop: (() => void) | null = null;
    let live = true;
    import("@/features/scroll-sync").then(
      ({ startScrollSync }) => {
        if (live) stop = startScrollSync();
      },
      (error: unknown) => void logError("start scroll sync", error),
    );
    return () => {
      live = false;
      stop?.();
    };
  }, [enabled]);
  return null;
}
