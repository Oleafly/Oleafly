import { useEffect, useRef } from "react";
import { type Extension, type Range, StateEffect, StateField, type Text } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { Change, type DiffConfig } from "@codemirror/merge";
import { buttonVariants } from "@/components/ui/button";
import { DELEGATED_TOOLTIP_ATTRIBUTE } from "@/components/ui/delegated-tooltip";
import { cn } from "@/lib/utils";

export interface DiffChangeControl {
  fromA: number;
  toA: number;
  fromB: number;
  toB: number;
  label: string;
  name: string;
  hint?: string;
  describedBy?: string;
  status?: string;
  disabled: boolean;
  waiting: boolean;
  busy: boolean;
  run?: () => void;
}

export interface DiffSetup {
  diffConfig: DiffConfig;
  extension: Extension;
  mounted(view: EditorView | null): void;
}

interface PlacedControl {
  readonly control: DiffChangeControl;
  readonly position: number;
}

const setControls = StateEffect.define<readonly DiffChangeControl[]>();

const ROW_CLASS = "cm-change-controls flex flex-wrap items-center gap-x-3 gap-y-1 py-1 pl-1.5 font-sans";
const ITEM_CLASS = "inline-flex items-center gap-1.5";
const STATUS_CLASS = "cm-change-status text-[0.6875rem] leading-none text-muted-foreground";
const CONTROL_CLASS = cn(
  buttonVariants({ variant: "outline", size: "xs" }),
  "cm-change-control h-5 px-1.5 font-sans text-[0.6875rem] leading-none",
);

function setOrRemove(element: HTMLElement, name: string, value: string | undefined): void {
  if (value) element.setAttribute(name, value);
  else element.removeAttribute(name);
}

function paintButton(button: HTMLButtonElement, control: DiffChangeControl): void {
  button.className = cn(CONTROL_CLASS, control.waiting && "cursor-not-allowed opacity-50");
  if (button.textContent !== control.label) button.textContent = control.label;
  button.setAttribute("aria-label", control.name);
  setOrRemove(button, DELEGATED_TOOLTIP_ATTRIBUTE, control.hint);
  setOrRemove(button, "aria-describedby", control.describedBy);
  setOrRemove(button, "aria-disabled", control.waiting ? "true" : undefined);
  setOrRemove(button, "aria-busy", control.busy ? "true" : undefined);
  button.disabled = control.disabled;
}

function paintStatus(item: HTMLElement, status: string | undefined): void {
  const shown = item.querySelector<HTMLElement>(".cm-change-status");
  if (!status) {
    shown?.remove();
    return;
  }
  if (shown) {
    if (shown.textContent !== status) shown.textContent = status;
    return;
  }
  const label = document.createElement("span");
  label.className = STATUS_CLASS;
  label.setAttribute("aria-hidden", "true");
  label.textContent = status;
  item.prepend(label);
}

function controlNode({ control, position }: PlacedControl, runAt: (position: number) => void): HTMLElement {
  if (!control.run) {
    const note = document.createElement("span");
    note.className = cn(CONTROL_CLASS, "border-transparent text-muted-foreground");
    note.dataset.changeControl = String(position);
    if (control.hint) note.setAttribute(DELEGATED_TOOLTIP_ATTRIBUTE, control.hint);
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
  button.dataset.changeControl = String(position);
  paintButton(button, control);
  button.addEventListener("click", () => runAt(position));
  return button;
}

function sameControl(mine: DiffChangeControl, theirs: DiffChangeControl): boolean {
  return (
    theirs.label === mine.label &&
    theirs.name === mine.name &&
    theirs.hint === mine.hint &&
    theirs.describedBy === mine.describedBy &&
    theirs.status === mine.status &&
    theirs.disabled === mine.disabled &&
    theirs.waiting === mine.waiting &&
    theirs.busy === mine.busy &&
    !!theirs.run === !!mine.run
  );
}

class ControlRow extends WidgetType {
  constructor(
    readonly items: readonly PlacedControl[],
    readonly runAt: (position: number) => void,
  ) {
    super();
  }

  eq(other: ControlRow): boolean {
    return (
      other.items.length === this.items.length &&
      other.items.every(
        (item, index) => item.position === this.items[index].position && sameControl(this.items[index].control, item.control),
      )
    );
  }

  toDOM(): HTMLElement {
    const row = document.createElement("div");
    row.className = ROW_CLASS;
    for (const item of this.items) {
      const wrapper = document.createElement("span");
      wrapper.className = ITEM_CLASS;
      wrapper.append(controlNode(item, this.runAt));
      paintStatus(wrapper, item.control.status);
      row.append(wrapper);
    }
    return row;
  }

  updateDOM(dom: HTMLElement, _view: EditorView, from: ControlRow): boolean {
    if (from.items.length !== this.items.length) return false;
    const wrappers = [...dom.children] as HTMLElement[];
    const ready = this.items.every((item, index) => {
      const before = from.items[index];
      const node = wrappers[index]?.querySelector<HTMLElement>("[data-change-control]");
      return before.position === item.position && !!before.control.run && !!item.control.run && node?.tagName === "BUTTON";
    });
    if (!ready) return false;
    this.items.forEach((item, index) => {
      const wrapper = wrappers[index];
      paintButton(wrapper.querySelector("button") as HTMLButtonElement, item.control);
      paintStatus(wrapper, item.control.status);
    });
    return true;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function decorationsOf(
  controls: readonly DiffChangeControl[],
  runAt: (position: number) => void,
  doc: Text,
): DecorationSet {
  const rows = new Map<number, { at: number; items: PlacedControl[] }>();
  controls.forEach((control, position) => {
    const from = Math.min(control.fromB, doc.length);
    const to = Math.min(Math.max(control.toB, from), doc.length);
    const line = doc.lineAt(to > from ? to - 1 : to);
    const row = rows.get(line.number) ?? { at: line.to, items: [] };
    row.items.push({ control, position });
    rows.set(line.number, row);
  });
  const ranges: Range<Decoration>[] = [...rows.values()].map((row) =>
    Decoration.widget({ widget: new ControlRow(row.items, runAt), block: true, side: 1 }).range(row.at),
  );
  return Decoration.set(ranges, true);
}

function changeControls(runAt: (position: number) => void): Extension {
  return StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(value, transaction) {
      for (const effect of transaction.effects) {
        if (effect.is(setControls)) return decorationsOf(effect.value, runAt, transaction.state.doc);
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

export function runnable(control: DiffChangeControl | null | undefined): control is DiffChangeControl & { run: () => void } {
  return !!control?.run && !control.disabled && !control.waiting;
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
        extension: changeControls((position) => {
          const control = latest.current?.[position];
          if (runnable(control)) control.run();
        }),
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
