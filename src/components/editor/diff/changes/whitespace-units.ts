import { type Change, type DiffConfig, diff } from "@codemirror/merge";
import type { TurnUnit } from "@/lib/agent-turns";

const INLINE_SPACE = /[^\S\n]+/g;

function lineBreaks(text: string): number {
  let count = 0;
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) count++;
  return count;
}

export function whitespaceOnly(before: string, after: string): boolean {
  if (before === after) return false;
  if (lineBreaks(before) !== lineBreaks(after)) return false;
  return before.replace(INLINE_SPACE, "") === after.replace(INLINE_SPACE, "");
}

export function hideWhitespace(config: DiffConfig): DiffConfig {
  return {
    ...config,
    override: (a, b) =>
      diff(a, b, config).filter(
        (change: Change) => !whitespaceOnly(a.slice(change.fromA, change.toA), b.slice(change.fromB, change.toB)),
      ),
  };
}

export function whitespaceUnits(units: readonly TurnUnit[], before: string, after: string): Set<string> {
  return new Set(
    units
      .filter((unit) => whitespaceOnly(before.slice(unit.fromA, unit.toA), after.slice(unit.fromB, unit.toB)))
      .map((unit) => unit.id),
  );
}
