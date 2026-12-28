import type { LivePlace } from "./frame";

type Jump = (place: LivePlace) => void;

let here: Jump | null = null;

/** Shows forward jumps on the live pages while they are on screen. */
export function onLiveJump(jump: Jump): () => void {
  here = jump;
  return () => {
    if (here === jump) here = null;
  };
}

export const liveJumpsShown = () => here !== null;

export function showLiveJump(place: LivePlace): void {
  here?.(place);
}
