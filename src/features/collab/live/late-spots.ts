import { type ChangeDesc, EditorSelection } from "@codemirror/state";

export interface Spot {
  head: number;
  anchor: number;
}

export interface LoggedChange {
  changes: ChangeDesc;
  at: number;
  remote: boolean;
}

export const ECHO_WINDOW_MS = 5_000;
export const ECHO_CHANGES = 64;

export function mapSpot(spot: Spot, changes: ChangeDesc, remote = false): Spot {
  if (spot.head === spot.anchor) {
    const at = changes.mapPos(spot.head, remote ? 1 : -1);
    return { head: at, anchor: at };
  }
  const range = EditorSelection.range(spot.anchor, spot.head).map(changes);
  return { head: range.head, anchor: range.anchor };
}

export function logChange(
  recent: readonly LoggedChange[],
  changes: ChangeDesc,
  at: number,
  remote: boolean,
): LoggedChange[] {
  const kept = recent.filter((entry) => at - entry.at <= ECHO_WINDOW_MS).slice(1 - ECHO_CHANGES);
  kept.push({ changes, at, remote });
  return kept;
}

export function lagsBehind(report: Spot, shown: Spot, recent: readonly LoggedChange[], now: number): boolean {
  const fresh = recent.filter((entry) => now - entry.at <= ECHO_WINDOW_MS);
  for (let start = fresh.length; start >= 0; start -= 1) {
    let spot: Spot | null = report;
    for (let index = start; spot && index < fresh.length; index += 1) {
      const { changes, remote } = fresh[index];
      spot = Math.max(spot.head, spot.anchor) <= changes.length ? mapSpot(spot, changes, remote) : null;
    }
    if (spot?.head === shown.head && spot.anchor === shown.anchor) return true;
  }
  return false;
}
