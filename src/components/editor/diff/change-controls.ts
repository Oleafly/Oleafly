import { useEffect, useRef } from "react";
import { type Extension, type Range, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { Change, type DiffConfig } from "@codemirror/merge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { DiffSetup } from "./InlineDiffPreview";

export interface DiffChangeControl {
  fromA: number;
  toA: number;
  fromB: number;
  toB: number;
  label: string;
  name: string;
  title?: string;
  muted: boolean;
  disabled: boolean;
  busy: boolean;
  run?: () => void;
}

const setControls = StateEffect.define<readonly DiffChangeControl[]>();
const UNDONE = Decoration.mark({ class: "cm-change-undone line-through opacity-55" });

const CONTROL_CLASS = cn(
  buttonVariants({ variant: "outline", size: "xs" }),
  "cm-change-control ml-1.5 h-4 px-1.5 align-baseline font-sans text-[0.625rem] leading-none",
);

class ControlWidget extends WidgetType {
  constructor(
    readonly control: DiffChangeControl,
    readonly position: number,
    readonly runAt: (position: number) => void,
  ) {
    super();
  }

  eq(other: ControlWidget): boolean {
    const mine = this.control;
    const theirs = other.control;
    return (
      other.position === this.position &&
      theirs.label === mine.label &&
      theirs.name === mine.name &&
      theirs.title === mine.title &&
      theirs.muted === mine.muted &&
      theirs.disabled === mine.disabled &&
      theirs.busy === mine.busy &&
      !!theirs.run === !!mine.run
    );
  }

  toDOM(): HTMLElement {
    const { control } = this;
    if (!control.run) {
      const note = document.createElement("span");
      note.className = cn(CONTROL_CLASS, "border-transparent text-muted-foreground");
      note.dataset.changeControl = String(this.position);
      if (control.title) note.title = control.title;
      const shown = document.createElement("span");
      shown.setAttribute("aria-hidden", "true");
      shown.textContent = control.label;
      const spoken = document.createElement("span");
      spoken.className = "sr-only";
      spoken.textContent = control.name;
      note.append(shown, spoken);
      return note;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = CONTROL_CLASS;
    button.textContent = control.label;
    button.setAttribute("aria-label", control.name);
    button.dataset.changeControl = String(this.position);
    if (control.title) button.title = control.title;
    button.disabled = control.disabled;
    if (control.busy) button.setAttribute("aria-busy", "true");
    button.addEventListener("click", () => this.runAt(this.position));
    return button;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function decorationsOf(
  controls: readonly DiffChangeControl[],
  runAt: (position: number) => void,
  length: number,
): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  controls.forEach((control, position) => {
    const from = Math.min(control.fromB, length);
    const to = Math.min(Math.max(control.toB, from), length);
    if (control.muted && to > from) ranges.push(UNDONE.range(from, to));
    ranges.push(Decoration.widget({ widget: new ControlWidget(control, position, runAt), side: 1 }).range(to));
  });
  return Decoration.set(ranges, true);
}

function changeControls(runAt: (position: number) => void): Extension {
  return StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(value, transaction) {
      for (const effect of transaction.effects) {
        if (effect.is(setControls)) return decorationsOf(effect.value, runAt, transaction.state.doc.length);
      }
      return value;
    },
    provide: (decorations) => EditorView.decorations.from(decorations),
  });
}

function showChangeControls(view: EditorView, controls: readonly DiffChangeControl[]): void {
  view.dispatch({ effects: setControls.of(controls) });
}

function controlledDiff(controls: () => readonly DiffChangeControl[]): DiffConfig {
  return {
    override: () =>
      [...controls()]
        .sort((left, right) => left.fromA - right.fromA)
        .map((control) => new Change(control.fromA, control.toA, control.fromB, control.toB)),
  };
}

export function editorPositions(text: string): (offset: number) => number {
  const ends: number[] = [];
  for (let at = text.indexOf("\r\n"); at >= 0; at = text.indexOf("\r\n", at + 2)) ends.push(at + 2);
  return (offset) => {
    let low = 0;
    let high = ends.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (ends[middle] <= offset) low = middle + 1;
      else high = middle;
    }
    return offset - low;
  };
}

export function useChangeControls(controls: readonly DiffChangeControl[] | undefined): DiffSetup | undefined {
  const latest = useRef(controls);
  latest.current = controls;
  const shown = useRef<EditorView | null>(null);
  const built = useRef<{ layout: string; setup: DiffSetup } | null>(null);
  const layout = controls?.map((control) => `${control.fromA}-${control.toA}-${control.fromB}-${control.toB}`).join(",");
  if (layout === undefined) {
    built.current = null;
  } else if (built.current?.layout !== layout) {
    built.current = {
      layout,
      setup: {
        diffConfig: controlledDiff(() => latest.current ?? []),
        extension: changeControls((position) => latest.current?.[position]?.run?.()),
        mounted(view) {
          shown.current = view;
          if (view) showChangeControls(view, latest.current ?? []);
        },
      },
    };
  }
  useEffect(() => {
    if (shown.current && controls) showChangeControls(shown.current, controls);
  }, [controls]);
  return built.current?.setup;
}
