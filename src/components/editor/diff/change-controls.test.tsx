// @vitest-environment jsdom

import { cleanup, fireEvent, render } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import { getChunks } from "@codemirror/merge";
import { useEffect, useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../cm/theme", () => ({ editorTheme: () => [] }));
vi.mock("../cm/languages", () => ({ languageForPath: () => null }));

import { type DiffChangeControl, editorPositions, useChangeControls } from "./change-controls";
import { mountDiff } from "./merge-views";

const OLD = "one two three\nkeep\n";
const NEW = "one 2 three\nkeep\nfour\n";

function controls(overrides: Partial<DiffChangeControl>[] = []): DiffChangeControl[] {
  const base: DiffChangeControl[] = [
    {
      fromA: 4,
      toA: 7,
      fromB: 4,
      toB: 5,
      label: "Revert",
      name: "Revert the change on line 1",
      disabled: false,
      waiting: false,
      busy: false,
      run: vi.fn(),
    },
    {
      fromA: 19,
      toA: 19,
      fromB: 17,
      toB: 22,
      label: "Edited",
      name: "The change on line 3 was edited",
      hint: "Edited after this turn",
      disabled: false,
      waiting: false,
      busy: false,
    },
  ];
  return base.map((control, index) => ({ ...control, ...overrides[index] }));
}

function Controlled({
  list,
  oldText = OLD,
  newText = NEW,
}: Readonly<{ list?: DiffChangeControl[]; oldText?: string; newText?: string }>) {
  const setup = useChangeControls(list);
  const hostRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const mounted = mountDiff(host, {
      path: "main.tex",
      oldText,
      newText,
      mode: "unified",
      wrap: true,
      collapse: false,
      oldExtensions: [],
      newExtensions: [setup?.extension ?? []],
      diffConfig: setup?.diffConfig,
    });
    setup?.mounted(mounted.nav);
    return () => {
      setup?.mounted(null);
      mounted.destroy();
    };
  }, [newText, oldText, setup]);
  return <div ref={hostRef} />;
}

function previewView(container: HTMLElement): EditorView {
  const content = container.querySelector(".cm-content");
  const view = content ? EditorView.findFromDOM(content as HTMLElement) : null;
  if (!view) throw new Error("the diff preview editor is not mounted");
  return view;
}

function shownChanges(view: EditorView): number[][] {
  return (getChunks(view.state)?.chunks ?? []).flatMap((chunk) =>
    chunk.changes.map((change) => [
      chunk.fromA + change.fromA,
      chunk.fromA + change.toA,
      chunk.fromB + change.fromB,
      chunk.fromB + change.toB,
    ]),
  );
}

function control(container: HTMLElement, name: string): HTMLElement | null {
  return (
    (container.querySelector(`[aria-label="${name}"]`) as HTMLElement | null) ??
    ([...container.querySelectorAll<HTMLElement>("[data-change-control]")].find((node) =>
      node.textContent?.includes(name),
    ) ??
      null)
  );
}

afterEach(() => cleanup());

describe("useChangeControls", () => {
  it("shows exactly the listed changes, each with its own control", () => {
    const listed = controls();
    const { container } = render(<Controlled list={listed} />);
    const view = previewView(container);
    expect(shownChanges(view)).toEqual([
      [4, 7, 4, 5],
      [19, 19, 17, 22],
    ]);

    const revert = control(container, "Revert the change on line 1");
    expect(revert?.tagName).toBe("BUTTON");
    expect(revert).toHaveTextContent("Revert");
    expect(revert).toHaveAttribute("type", "button");
    fireEvent.mouseDown(revert as HTMLElement);
    expect(view.state.selection.main.head).toBe(0);
    fireEvent.click(revert as HTMLElement);
    expect(listed[0].run).toHaveBeenCalledTimes(1);

    const edited = control(container, "The change on line 3 was edited");
    expect(edited?.tagName).toBe("SPAN");
    expect(edited).toHaveAttribute("data-tooltip", "Edited after this turn");
    expect(edited).not.toHaveAttribute("title");
    expect(edited?.querySelector('[aria-hidden="true"]')).toHaveTextContent("Edited");
    expect(edited?.querySelector(".sr-only")).toHaveTextContent("The change on line 3 was edited");
    expect(container.querySelector(".cm-change-status")).toBeNull();
  });

  it("puts each control on its own row under its change, never inside the text", () => {
    const { container } = render(<Controlled list={controls()} />);
    const lines = [...container.querySelectorAll(".cm-line")];
    for (const line of lines) expect(line.querySelector("[data-change-control]")).toBeNull();
    const rows = [...container.querySelectorAll(".cm-change-controls")];
    expect(rows).toHaveLength(2);
    expect(rows[0].previousElementSibling).toHaveTextContent("one 2 three");
    expect(rows[1].previousElementSibling).toHaveTextContent("four");
  });

  it("shares one row between changes that end on the same line", () => {
    const sameLine = controls([{}, { fromA: 0, toA: 3, fromB: 0, toB: 3, label: "Revert", name: "Revert the first word", run: vi.fn() }]);
    const { container } = render(<Controlled list={sameLine} />);
    const rows = container.querySelectorAll(".cm-change-controls");
    expect(rows).toHaveLength(1);
    expect(rows[0].querySelectorAll("[data-change-control]")).toHaveLength(2);
  });

  it("updates the controls in place when only their states change", () => {
    const first = controls();
    const { container, rerender } = render(<Controlled list={first} />);
    const view = previewView(container);
    const run = vi.fn();
    rerender(
      <Controlled
        list={controls([{ label: "Reapply", name: "Reapply the change on line 1", status: "Reverted", busy: true, run }])}
      />,
    );
    expect(previewView(container)).toBe(view);
    view.dispatch({ selection: { anchor: 3 } });
    const reapply = control(container, "Reapply the change on line 1");
    expect(reapply).toHaveTextContent("Reapply");
    expect(reapply).toHaveAttribute("aria-busy", "true");
    expect(reapply?.parentElement?.querySelector(".cm-change-status")).toHaveTextContent("Reverted");
    expect(container.querySelector(".line-through")).toBeNull();
    fireEvent.click(reapply as HTMLElement);
    expect(run).toHaveBeenCalledTimes(1);
    expect(first[0].run).not.toHaveBeenCalled();

    rerender(<Controlled list={controls([{ disabled: true }])} />);
    expect(control(container, "Revert the change on line 1")).toBeDisabled();
  });

  it("keeps a control focusable but inert while it waits, and says why", () => {
    const run = vi.fn();
    const { container } = render(
      <>
        <span id="why">{"Wait for the agent"}</span>
        <Controlled list={controls([{ waiting: true, hint: "Wait for the agent", describedBy: "why", run }])} />
      </>,
    );
    const waiting = control(container, "Revert the change on line 1") as HTMLElement;
    expect(waiting).toBeEnabled();
    expect(waiting).toHaveAttribute("aria-disabled", "true");
    expect(waiting).toHaveAttribute("aria-describedby", "why");
    expect(waiting).toHaveAttribute("data-tooltip", "Wait for the agent");
    expect(waiting).toHaveClass("opacity-50");
    waiting.focus();
    expect(document.activeElement).toBe(waiting);
    fireEvent.click(waiting);
    expect(run).not.toHaveBeenCalled();
  });

  it("keeps a focused control in place when the agent starts or stops running", () => {
    const run = vi.fn();
    const shown = (waiting: boolean) => (
      <>
        <span id="why" hidden>
          {"Wait for the agent"}
        </span>
        <Controlled
          list={controls([waiting ? { waiting, hint: "Wait for the agent", describedBy: "why", run } : { run }])}
        />
      </>
    );
    const { container, rerender } = render(shown(true));
    const revert = control(container, "Revert the change on line 1") as HTMLElement;
    revert.focus();

    rerender(shown(false));
    expect(control(container, "Revert the change on line 1")).toBe(revert);
    expect(revert).toHaveFocus();
    expect(revert).not.toHaveAttribute("aria-disabled");
    expect(revert).not.toHaveAttribute("aria-describedby");
    expect(revert).not.toHaveAttribute("data-tooltip");
    expect(revert).not.toHaveClass("opacity-50");
    fireEvent.click(revert);
    expect(run).toHaveBeenCalledTimes(1);

    rerender(shown(true));
    expect(control(container, "Revert the change on line 1")).toBe(revert);
    expect(revert).toHaveFocus();
    expect(revert).toHaveAttribute("aria-disabled", "true");
    expect(revert).toHaveAttribute("data-tooltip", "Wait for the agent");
    expect(revert).toHaveAccessibleDescription("Wait for the agent");
    fireEvent.click(revert);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("builds a new view when the changes move, and a plain one without changes", () => {
    const { container, rerender } = render(<Controlled list={controls()} />);
    const view = previewView(container);
    rerender(<Controlled list={controls().slice(0, 1)} />);
    const moved = previewView(container);
    expect(moved).not.toBe(view);
    expect(control(container, "The change on line 3 was edited")).toBeNull();

    rerender(<Controlled />);
    expect(previewView(container)).not.toBe(moved);
    expect(container.querySelector("[data-change-control]")).toBeNull();
  });
});

describe("editorPositions", () => {
  it("counts each CRLF line break as one position, the way CodeMirror does", () => {
    const before = "one\r\ntwo three\r\n";
    const after = "one\r\ntwo 3\r\n";
    const inA = editorPositions(before);
    const inB = editorPositions(after);
    expect([0, 3, 5, 9, 14, 16].map(inA)).toEqual([0, 3, 4, 8, 13, 14]);
    expect([0, 5, 9].map(editorPositions("one\ntwo\rthree"))).toEqual([0, 5, 9]);

    const [change] = controls([{ fromA: inA(9), toA: inA(14), fromB: inB(9), toB: inB(10), status: "Reverted" }]);
    const { container } = render(<Controlled list={[change]} oldText={before} newText={after} />);
    expect(shownChanges(previewView(container))).toEqual([[8, 13, 8, 9]]);
    expect(container.querySelector(".cm-change-controls")?.previousElementSibling).toHaveTextContent("two 3");
  });
});
