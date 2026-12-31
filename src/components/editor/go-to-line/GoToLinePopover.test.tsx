// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/editor/ProjectInfo", () => ({ ProjectInfoPanel: () => null }));

import { setEditorView } from "@/components/editor/cm/controller";
import { cursorSignalExtension } from "@/components/editor/cm/cursor-signal";
import { StatusLine } from "@/components/editor/status-line/StatusLine";
import { confirmWord } from "@/lib/test-utils";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { useGoToLineStore } from "@/store/go-to-line";
import { GoToLinePopover } from "./GoToLinePopover";

const LINES = 342;
const DOC = Array.from({ length: LINES }, (_, index) => `line ${index + 1} of the file`).join("\n");
const START = { line: 3, column: 4 };
const ELSEWHERE = "Elsewhere";
let view: EditorView | null = null;

function Host() {
  const open = useGoToLineStore((state) => state.open);
  return open ? <GoToLinePopover /> : null;
}

function editor(): EditorView {
  if (!view) throw new Error("no editor");
  return view;
}

function caret() {
  const { head } = editor().state.selection.main;
  const line = editor().state.doc.lineAt(head);
  return { line: line.number, column: head - line.from + 1 };
}

function openShortcut() {
  act(() => useGoToLineStore.getState().show());
}

async function box() {
  return screen.findByRole("dialog", { name: "Go to line" });
}

function field(): HTMLInputElement {
  return screen.getByRole("textbox", { name: "Go to line" });
}

async function go(user: ReturnType<typeof userEvent.setup>, entry: string) {
  openShortcut();
  await box();
  await user.type(field(), `${entry}{Enter}`);
}

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});

beforeEach(() => {
  view = new EditorView({
    state: EditorState.create({ doc: DOC, extensions: cursorSignalExtension() }),
    parent: document.body,
  });
  const line = view.state.doc.line(START.line);
  view.dispatch({ selection: { anchor: line.from + START.column - 1 } });
  setEditorView(view);
  view.focus();
  useGoToLineStore.setState({ open: false });
  useFilesStore.setState({ projectId: "project", activePath: "main.tex", engineLoaded: false, files: {} });
  useCompileStore.setState({ status: "idle", log: "", clearedLog: null, errors: [], diagnostics: [] });
});

afterEach(() => {
  setEditorView(null);
  view?.destroy();
  view = null;
});

describe("GoToLinePopover", () => {
  it("is a small frosted box with a heading, one focused field, the line range and an Enter hint", async () => {
    render(<Host />);
    openShortcut();
    const dialog = await box();

    expect(dialog).toHaveAttribute("data-glass");
    expect(within(dialog).getByText("Go to line", { selector: "p" })).toHaveClass("text-muted-foreground");
    await waitFor(() => expect(field()).toHaveFocus());
    expect(field()).toHaveAttribute("placeholder", "Line, or line:column");
    expect(field()).toHaveValue("");
    expect(field()).toHaveAccessibleDescription("1 to 342");
    expect(within(dialog).getByText("1 to 342")).toHaveClass("tabular-nums");
    expect(dialog.querySelector("kbd")).not.toBeNull();
    expect(dialog.outerHTML).not.toMatch(/\b(?:outline|ring)-/);
  });

  it("jumps with Enter, closes and gives the editor focus with the caret on the target", async () => {
    const user = userEvent.setup();
    const measure = vi.spyOn(editor(), "requestMeasure");
    render(<Host />);

    await go(user, "42:7");

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(useGoToLineStore.getState().open).toBe(false);
    expect(caret()).toEqual({ line: 42, column: 7 });
    expect(editor().hasFocus).toBe(true);
    expect(measure).toHaveBeenCalled();
  });

  it("takes a line, a relative move and a share of the file", async () => {
    const user = userEvent.setup();
    render(<Host />);

    await go(user, "100");
    expect(caret()).toEqual({ line: 100, column: 1 });
    await go(user, "+5");
    expect(caret()).toEqual({ line: 105, column: 1 });
    await go(user, "-10");
    expect(caret()).toEqual({ line: 95, column: 1 });
    await go(user, "50%");
    expect(caret()).toEqual({ line: 171, column: 1 });
    await go(user, "9999");
    expect(caret()).toEqual({ line: LINES, column: 1 });
  });

  it("stays open on a bad entry and tints the field's border until the entry changes", async () => {
    const user = userEvent.setup();
    render(<Host />);
    await go(user, "line 4");

    expect(await box()).toBeInTheDocument();
    expect(field()).toHaveAttribute("aria-invalid", "true");
    expect(field()).toHaveClass("border-destructive");
    expect(caret()).toEqual(START);

    await user.clear(field());
    expect(field()).not.toHaveAttribute("aria-invalid");
    expect(field()).not.toHaveClass("border-destructive");
  });

  it("does not jump while an input method is still composing", async () => {
    render(<Host />);
    openShortcut();
    await box();
    fireEvent.change(field(), { target: { value: "20" } });
    confirmWord(field());
    expect(useGoToLineStore.getState().open).toBe(true);
    fireEvent.keyDown(field(), { key: "a" });
    expect(useGoToLineStore.getState().open).toBe(true);
    expect(caret()).toEqual(START);
  });

  it("closes with Escape without moving the caret and gives the editor focus back", async () => {
    const user = userEvent.setup();
    render(<Host />);
    openShortcut();
    await box();
    await user.type(field(), "200");
    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(useGoToLineStore.getState().open).toBe(false);
    expect(caret()).toEqual(START);
    expect(editor().hasFocus).toBe(true);
  });

  it("closes on a click outside without moving the caret", async () => {
    const user = userEvent.setup();
    render(
      <>
        <button type="button" data-testid="elsewhere" />
        <Host />
      </>,
    );
    openShortcut();
    await box();
    await user.type(field(), "200");
    await user.click(screen.getByTestId("elsewhere"));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(useGoToLineStore.getState().open).toBe(false);
    expect(caret()).toEqual(START);
  });

  it("opens at the editor's bottom left corner when no status line is on screen", async () => {
    const corner = vi.spyOn(editor().dom, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 400, 300));
    render(<Host />);
    openShortcut();
    const dialog = await box();
    await waitFor(() => expect(corner).toHaveBeenCalled());
    const wrapper = dialog.closest<HTMLElement>("[data-radix-popper-content-wrapper]");
    await waitFor(() => expect(wrapper?.style.transform).toBe("translate(108px, 336px)"));
  });

  it("opens from the position item and anchors to it", async () => {
    const user = userEvent.setup();
    render(
      <>
        <StatusLine />
        <Host />
      </>,
    );
    const position = screen.getByRole("button", { name: "Line 3, column 4" });
    position.getClientRects = () => ({ length: 1 }) as DOMRectList;
    const placed = vi.spyOn(position, "getBoundingClientRect");

    await user.click(position);
    await box();
    await waitFor(() => expect(placed).toHaveBeenCalled());
    expect(position).toHaveAttribute("aria-expanded", "true");

    await user.click(position);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(useGoToLineStore.getState().open).toBe(false);
    expect(position).toHaveAttribute("aria-expanded", "false");
  });

  it("anchors the shortcut's box to the position item while the status line shows", async () => {
    render(
      <>
        <StatusLine />
        <Host />
      </>,
    );
    const position = screen.getByRole("button", { name: "Line 3, column 4" });
    position.getClientRects = () => ({ length: 1 }) as DOMRectList;
    const placed = vi.spyOn(position, "getBoundingClientRect");
    openShortcut();
    await box();
    await waitFor(() => expect(placed).toHaveBeenCalled());
  });

  it("shows nothing and closes again when there is no editor", async () => {
    setEditorView(null);
    render(<Host />);
    openShortcut();
    await waitFor(() => expect(useGoToLineStore.getState().open).toBe(false));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("leaves focus with another control that took it as the box closed", async () => {
    render(
      <>
        <input aria-label={ELSEWHERE} />
        <Host />
      </>,
    );
    openShortcut();
    await box();
    const elsewhere = screen.getByRole("textbox", { name: ELSEWHERE });
    act(() => {
      elsewhere.focus();
      useGoToLineStore.getState().close();
    });

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(elsewhere).toHaveFocus();
    expect(editor().hasFocus).toBe(false);
  });

  it("leaves focus alone when the editor is gone by the time the box closes", async () => {
    render(<Host />);
    openShortcut();
    await box();
    const gone = editor();
    gone.dom.remove();
    const focus = vi.spyOn(gone, "focus");
    act(() => useGoToLineStore.getState().close());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(focus).not.toHaveBeenCalled();
  });
});
