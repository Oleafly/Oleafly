// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { unifiedMergeView } from "@codemirror/merge";
import { loadNamespace } from "@/i18n";
import type { TurnFilePreview, TurnUnit } from "@/lib/agent-turns";
import type { DiffChangeControl } from "./change-controls";
import { controlAt, turnChangeControls, turnDiffKeys } from "./turn-diff-source";

beforeAll(async () => {
  await loadNamespace("annotations");
});

function unit(id: string, from: number, to: number, state: TurnUnit["state"], line = 1): TurnUnit {
  return {
    id,
    kind: "text",
    fromA: from,
    toA: to,
    fromB: from,
    toB: to,
    line,
    beforeLines: [line, line],
    afterLines: [line, line],
    currentLines: state === "edited" ? null : [line, line],
    state,
  };
}

function preview(units: TurnUnit[], overrides: Partial<TurnFilePreview> = {}): TurnFilePreview {
  return {
    index: 3,
    path: "main.tex",
    change: "modified",
    before: "one two\r\nthree four\r\n",
    after: "one 2\r\nthree 4\r\n",
    binary: false,
    tooLarge: false,
    state: "partial",
    units,
    ...overrides,
  };
}

describe("turnChangeControls", () => {
  it("names each change by its number and line and offers Revert, Reapply or an Edited marker", () => {
    const run = vi.fn();
    const controls = turnChangeControls(
      preview([unit("a", 4, 7, "applied"), unit("b", 15, 19, "undone", 2), unit("c", 0, 3, "edited")]),
      null,
      null,
      run,
    );
    expect(controls.map(({ label, name }) => [label, name])).toEqual([
      ["Revert", "Revert change 1, on line 1 of main.tex"],
      ["Reapply", "Reapply change 2, on line 2 of main.tex"],
      ["Edited", "Change 3, on line 1 of main.tex, was edited after this turn"],
    ]);
    expect(controls[1].status).toBe("Reverted");
    expect(controls[0]).not.toHaveProperty("status");
    expect(controls[2].hint).toBe("Edited after this turn");
    expect(controls[0].waiting).toBe(false);
    expect(controls[0]).not.toHaveProperty("hint");
    expect(controls[0]).not.toHaveProperty("describedBy");
    expect(controls[2].run).toBeUndefined();
    expect(controls[1].fromB).toBe(14);
    controls[0].run?.();
    controls[1].run?.();
    expect(run.mock.calls).toEqual([
      ["undo", "a"],
      ["redo", "b"],
    ]);
  });

  it("holds every control but the pending one and explains the wait while an agent runs", () => {
    const run = vi.fn();
    const pending = turnChangeControls(preview([unit("a", 4, 7, "applied"), unit("b", 15, 19, "applied")]), "3:a", null, run);
    expect(pending.map(({ busy, disabled }) => [busy, disabled])).toEqual([
      [true, false],
      [false, true],
    ]);
    pending[0].run?.();
    expect(run).not.toHaveBeenCalled();
    const waiting = turnChangeControls(preview([unit("a", 4, 7, "applied"), unit("c", 0, 3, "edited")]), null, "wait-1", run);
    expect(waiting[0]).toMatchObject({
      disabled: false,
      waiting: true,
      hint: "You can revert once the agent finishes.",
      describedBy: "wait-1",
    });
    expect(waiting[1].hint).toBe("Edited after this turn");
    expect(waiting[1]).not.toHaveProperty("describedBy");
  });
});

describe("controlAt", () => {
  const controls = [
    { fromA: 0, toA: 3, fromB: 0, toB: 5 },
    { fromA: 10, toA: 10, fromB: 12, toB: 20 },
  ] as DiffChangeControl[];

  it("finds the change holding the cursor on either side", () => {
    expect(controlAt(controls, 4, "b")).toBe(controls[0]);
    expect(controlAt(controls, 20, "b")).toBe(controls[1]);
    expect(controlAt(controls, 10, "a")).toBe(controls[1]);
    expect(controlAt(controls, 8, "b")).toBeNull();
  });
});

describe("turnDiffKeys", () => {
  const views: EditorView[] = [];

  afterEach(() => {
    for (const view of views.splice(0)) view.destroy();
  });

  function keyed(leave?: (dir: "next" | "prev") => void): EditorView {
    const view: EditorView = new EditorView({
      state: EditorState.create({
        doc: "a\nB\nc\nD\ne\n",
        extensions: [
          unifiedMergeView({ original: "a\nb\nc\nd\ne\n", mergeControls: false }),
          turnDiffKeys({ nav: () => view, original: () => null, controls: () => undefined, ...(leave ? { leave } : {}) }),
        ],
      }),
      parent: document.body,
    });
    views.push(view);
    return view;
  }

  function press(view: EditorView, key: string): void {
    runScopeHandlers(view, new KeyboardEvent("keydown", { key }), "editor");
  }

  it("hands J past the last change and K before the first to the neighbouring file", () => {
    const leave = vi.fn();
    const view = keyed(leave);
    press(view, "j");
    press(view, "j");
    expect(view.state.selection.main.head).toBe(6);
    press(view, "j");
    expect(leave).toHaveBeenLastCalledWith("next");
    press(view, "k");
    press(view, "k");
    expect(leave).toHaveBeenLastCalledWith("prev");
    expect(view.state.selection.main.head).toBe(2);
  });

  it("wraps inside the file when no neighbour takes over", () => {
    const view = keyed();
    press(view, "j");
    press(view, "j");
    press(view, "j");
    expect(view.state.selection.main.head).toBe(2);
  });
});
