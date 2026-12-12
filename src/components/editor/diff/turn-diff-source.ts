import { type Extension, Prec } from "@codemirror/state";
import { type EditorView, keymap } from "@codemirror/view";
import { changeKey, type TurnAction, type TurnReview } from "@/components/ai/turns/turn-review-store";
import { i18n } from "@/i18n";
import type { TurnFilePreview } from "@/lib/agent-turns";
import { type DiffChangeControl, editorPositions, runnable } from "./change-controls";
import { type ChunkDirection, enterChange, enterChunk, goChange, goChunk } from "./chunk-navigation";

export function turnChangeControls(
  preview: TurnFilePreview,
  pending: TurnReview["pending"],
  waitId: string | null,
  run: (action: TurnAction, id: string) => void,
): DiffChangeControl[] {
  const inA = editorPositions(preview.before ?? "");
  const inB = editorPositions(preview.after ?? "");
  const waiting = waitId !== null;
  return preview.units.map((unit, position) => {
    const pendingHere = pending === changeKey(preview.index, unit.id);
    const where = { number: position + 1, line: unit.line, path: preview.path };
    const control = {
      fromA: inA(unit.fromA),
      toA: inA(unit.toA),
      fromB: inB(unit.fromB),
      toB: inB(unit.toB),
      ...(unit.state === "undone" ? { status: i18n.t(($) => $.annotations.turn.reverted) } : {}),
      disabled: !waiting && pending !== null && !pendingHere,
      waiting,
      busy: pendingHere,
    };
    if (unit.state === "edited") {
      return {
        ...control,
        label: i18n.t(($) => $.annotations.turn.changeEdited),
        name: i18n.t(($) => $.annotations.turn.changeEditedLabel, where),
        hint: i18n.t(($) => $.annotations.review.state.edited),
      };
    }
    const action: TurnAction = unit.state === "undone" ? "redo" : "undo";
    return {
      ...control,
      ...(waitId === null ? {} : { hint: i18n.t(($) => $.annotations.turn.waitForRun), describedBy: waitId }),
      label: action === "undo" ? i18n.t(($) => $.annotations.turn.revert) : i18n.t(($) => $.annotations.turn.reapply),
      name:
        action === "undo"
          ? i18n.t(($) => $.annotations.turn.revertChange, where)
          : i18n.t(($) => $.annotations.turn.reapplyChange, where),
      run: () => {
        if (!pendingHere) run(action, unit.id);
      },
    };
  });
}

export function controlAt(
  controls: readonly DiffChangeControl[],
  head: number,
  side: "a" | "b",
): DiffChangeControl | null {
  return (
    controls.find((control) => {
      const [from, to] = side === "a" ? [control.fromA, control.toA] : [control.fromB, control.toB];
      return from <= head && head <= to;
    }) ?? null
  );
}

function inOrder(controls: readonly DiffChangeControl[]): DiffChangeControl[] {
  return [...controls].sort((left, right) => left.fromB - right.fromB);
}

export function stepTurnChange(
  view: EditorView | null,
  controls: readonly DiffChangeControl[] | undefined,
  dir: ChunkDirection,
  wrap = true,
): boolean {
  if (!controls?.length) return goChunk(view, dir, wrap);
  return goChange(view, inOrder(controls), "b", dir, wrap);
}

export function enterTurnChange(
  view: EditorView | null,
  controls: readonly DiffChangeControl[] | undefined,
  dir: ChunkDirection,
): boolean {
  if (!controls?.length) return enterChunk(view, dir);
  return enterChange(view, inOrder(controls), "b", dir);
}

export interface TurnDiffTargets {
  nav(): EditorView | null;
  original(): EditorView | null;
  controls(): readonly DiffChangeControl[] | undefined;
  leave?(dir: ChunkDirection): void;
}

function step(targets: TurnDiffTargets, dir: ChunkDirection): boolean {
  if (!stepTurnChange(targets.nav(), targets.controls(), dir, !targets.leave)) targets.leave?.(dir);
  return true;
}

export function turnDiffKeys(targets: TurnDiffTargets): Extension {
  return Prec.high(
    keymap.of([
      { key: "j", run: () => step(targets, "next") },
      { key: "k", run: () => step(targets, "prev") },
      {
        key: "r",
        run: (view) => {
          const side = view === targets.original() ? "a" : "b";
          const control = controlAt(targets.controls() ?? [], view.state.selection.main.head, side);
          if (runnable(control)) control.run();
          return true;
        },
      },
    ]),
  );
}
