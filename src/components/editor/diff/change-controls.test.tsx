// @vitest-environment jsdom

import { cleanup, fireEvent, render } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import { getChunks } from "@codemirror/merge";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../cm/theme", () => ({ editorTheme: () => [] }));

import { type DiffChangeControl, editorPositions, useChangeControls } from "./change-controls";
import { InlineDiffPreview } from "./InlineDiffPreview";

const OLD = "one two three\nkeep\n";
const NEW = "one 2 three\nkeep\nfour\n";

function controls(overrides: Partial<DiffChangeControl>[] = []): DiffChangeControl[] {
  const base: DiffChangeControl[] = [
    {
      fromA: 4,
      toA: 7,
      fromB: 4,
      toB: 5,
      label: "Undo",
      name: "Undo the change on line 1",
      muted: false,
      disabled: false,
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
      title: "Changed after this turn",
      muted: false,
      disabled: false,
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
  return <InlineDiffPreview path="main.tex" oldText={oldText} newText={newText} setup={setup} />;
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

    const undo = control(container, "Undo the change on line 1");
    expect(undo?.tagName).toBe("BUTTON");
    expect(undo).toHaveTextContent("Undo");
    expect(undo).toHaveAttribute("type", "button");
    fireEvent.mouseDown(undo as HTMLElement);
    expect(view.state.selection.main.head).toBe(0);
    fireEvent.click(undo as HTMLElement);
    expect(listed[0].run).toHaveBeenCalledTimes(1);

    const edited = control(container, "The change on line 3 was edited");
    expect(edited?.tagName).toBe("SPAN");
    expect(edited).toHaveAttribute("title", "Changed after this turn");
    expect(edited?.querySelector('[aria-hidden="true"]')).toHaveTextContent("Edited");
    expect(edited?.querySelector(".sr-only")).toHaveTextContent("The change on line 3 was edited");
    expect(container.querySelector(".cm-change-undone")).toBeNull();
  });

  it("updates the controls in place when only their states change", () => {
    const first = controls();
    const { container, rerender } = render(<Controlled list={first} />);
    const view = previewView(container);
    const run = vi.fn();
    rerender(
      <Controlled
        list={controls([{ label: "Redo", name: "Redo the change on line 1", muted: true, busy: true, run }])}
      />,
    );
    expect(previewView(container)).toBe(view);
    view.dispatch({ selection: { anchor: 3 } });
    const redo = control(container, "Redo the change on line 1");
    expect(redo).toHaveTextContent("Redo");
    expect(redo).toHaveAttribute("aria-busy", "true");
    expect(container.querySelector(".cm-change-undone")?.textContent).toBe("2");
    fireEvent.click(redo as HTMLElement);
    expect(run).toHaveBeenCalledTimes(1);
    expect(first[0].run).not.toHaveBeenCalled();

    rerender(<Controlled list={controls([{ disabled: true, title: "Wait" }])} />);
    const waiting = control(container, "Undo the change on line 1");
    expect(waiting).toBeDisabled();
    expect(waiting).toHaveAttribute("title", "Wait");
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

    const [change] = controls([{ fromA: inA(9), toA: inA(14), fromB: inB(9), toB: inB(10), muted: true }]);
    const { container } = render(<Controlled list={[change]} oldText={before} newText={after} />);
    expect(shownChanges(previewView(container))).toEqual([[8, 13, 8, 9]]);
    expect(container.querySelector(".cm-change-undone")?.textContent).toBe("3");
  });
});
