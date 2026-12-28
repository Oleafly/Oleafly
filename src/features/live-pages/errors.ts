import { useMemo } from "react";
import type { LiveProblem } from "./frame";
import { livePagesInFront, useLivePagesStore } from "./store";

/**
 * The errors on the live pages while they are on screen, and null otherwise.
 * Automatic compiles rest then, so the last compile doesn't know them.
 */
export function useLiveErrors(): readonly LiveProblem[] | null {
  const problems = useLivePagesStore((state) => (livePagesInFront(state) && state.status === "ready" ? state.problems : null));
  return useMemo(() => problems?.filter(({ severity }) => severity === "error") ?? null, [problems]);
}

export async function openLiveError({ path, line }: LiveProblem): Promise<void> {
  if (!path) return;
  const { openProjectLocation } = await import("@/lib/open-location");
  await openProjectLocation({ path, line: line ?? undefined });
}
