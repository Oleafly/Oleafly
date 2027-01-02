// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useModalAccessibility } from "./use-modal-accessibility";

const DIALOG_LABEL = "Dialog";
const BACKDROP_LABEL = "Close";
const NAME_LABEL = "Name";
const SEARCH_LABEL = "Search";
const EDITOR_LABEL = "Editor";

function Dialog({
  onClose,
  open = true,
  children,
  initialOnDialog = false,
  focusNow = false,
}: {
  onClose: () => void;
  open?: boolean;
  children?: React.ReactNode;
  initialOnDialog?: boolean;
  focusNow?: boolean;
}) {
  const { dialogRef, onBackdropMouseDown } = useModalAccessibility<HTMLDivElement>(open, onClose, { focusNow });
  if (!open) return null;
  return (
    <div>
      <button type="button" aria-label={BACKDROP_LABEL} data-testid="backdrop" onMouseDown={onBackdropMouseDown} />
      <div
        role="dialog"
        aria-label={DIALOG_LABEL}
        ref={dialogRef}
        tabIndex={-1}
        {...(initialOnDialog ? { "data-modal-initial-focus": "" } : {})}
      >
        {children}
      </div>
    </div>
  );
}

function Toggle({ onClose, focusNow = false }: { onClose: () => void; focusNow?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        {"Open"}
      </button>
      <button type="button" onClick={() => setOpen(false)}>
        {"Shut"}
      </button>
      <Dialog open={open} onClose={onClose} focusNow={focusNow}>
        <button type="button">{"Inside"}</button>
      </Dialog>
    </>
  );
}

let frames: FrameRequestCallback[] = [];

beforeEach(() => {
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function runFrames() {
  act(() => {
    for (const frame of frames.splice(0)) frame(0);
  });
}

describe("modal focus handling", () => {
  it("starts on the marked element, else the first text field, and never on a button", () => {
    const { unmount } = render(
      <Dialog onClose={vi.fn()}>
        <button type="button" aria-label={"About this dialog"} />
        <button type="button">{"Second"}</button>
      </Dialog>,
    );
    runFrames();
    expect(screen.getByRole("dialog")).toHaveFocus();
    unmount();

    const fields = render(
      <Dialog onClose={vi.fn()}>
        <button type="button">{"First"}</button>
        <input type="checkbox" aria-label={"Remember"} />
        <input aria-label={NAME_LABEL} />
      </Dialog>,
    );
    runFrames();
    expect(screen.getByRole("textbox", { name: NAME_LABEL })).toHaveFocus();
    fields.unmount();

    render(
      <Dialog onClose={vi.fn()}>
        <input aria-label={SEARCH_LABEL} />
        <button type="button" data-modal-initial-focus="">
          {"Marked"}
        </button>
      </Dialog>,
    );
    runFrames();
    expect(screen.getByRole("button", { name: "Marked" })).toHaveFocus();
  });

  it("leaves focus where it is when a control inside the dialog took it before the first frame", () => {
    render(
      <Dialog onClose={vi.fn()}>
        <input aria-label={SEARCH_LABEL} data-modal-initial-focus="" />
        <input aria-label={NAME_LABEL} />
      </Dialog>,
    );
    screen.getByRole("textbox", { name: "Name" }).focus();
    runFrames();
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveFocus();
  });

  it("still moves focus to the marked control when the control focused at mount is not the one that was marked", () => {
    render(
      <Dialog onClose={vi.fn()}>
        <input aria-label={NAME_LABEL} autoFocus />
        <input aria-label={SEARCH_LABEL} data-modal-initial-focus="" />
      </Dialog>,
    );
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveFocus();
    runFrames();
    expect(screen.getByRole("textbox", { name: "Search" })).toHaveFocus();
  });

  it("focuses the dialog itself when it is marked or has no controls", () => {
    const { unmount } = render(
      <Dialog onClose={vi.fn()} initialOnDialog>
        <button type="button">{"First"}</button>
      </Dialog>,
    );
    runFrames();
    expect(screen.getByRole("dialog")).toHaveFocus();
    unmount();

    render(<Dialog onClose={vi.fn()}>{"Just text"}</Dialog>);
    runFrames();
    expect(screen.getByRole("dialog")).toHaveFocus();
  });

  it("keeps Tab inside the dialog in both directions", () => {
    render(
      <Dialog onClose={vi.fn()}>
        <button type="button">{"First"}</button>
        <button type="button" hidden>
          {"Hidden"}
        </button>
        <button type="button">{"Last"}</button>
      </Dialog>,
    );
    runFrames();
    const dialog = screen.getByRole("dialog");
    const first = screen.getByRole("button", { name: "First" });
    const last = screen.getByRole("button", { name: "Last" });
    expect(dialog).toHaveFocus();

    fireEvent.keyDown(dialog, { key: "Tab", shiftKey: true });
    expect(last).toHaveFocus();
    dialog.focus();
    fireEvent.keyDown(dialog, { key: "Tab" });
    expect(first).toHaveFocus();

    fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
    expect(last).toHaveFocus();

    fireEvent.keyDown(last, { key: "Tab" });
    expect(first).toHaveFocus();

    fireEvent.keyDown(first, { key: "Tab" });
    expect(first).toHaveFocus();
  });

  it("pulls focus back into the dialog when it is outside", () => {
    render(
      <>
        <button type="button">{"Outside"}</button>
        <Dialog onClose={vi.fn()}>
          <button type="button">{"First"}</button>
          <button type="button">{"Last"}</button>
        </Dialog>
      </>,
    );
    const outside = screen.getByRole("button", { name: "Outside" });

    outside.focus();
    fireEvent.keyDown(outside, { key: "Tab" });
    expect(screen.getByRole("button", { name: "First" })).toHaveFocus();

    outside.focus();
    fireEvent.keyDown(outside, { key: "Tab", shiftKey: true });
    expect(screen.getByRole("button", { name: "Last" })).toHaveFocus();
  });

  it("holds focus on a dialog without controls and ignores other keys", () => {
    const onClose = vi.fn();
    render(<Dialog onClose={onClose}>{"Only text"}</Dialog>);

    fireEvent.keyDown(document.body, { key: "Tab" });
    expect(screen.getByRole("dialog")).toHaveFocus();

    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes from a click on the backdrop but not from inside the dialog", () => {
    const onClose = vi.fn();
    render(
      <Dialog onClose={onClose}>
        <button type="button">{"Inside"}</button>
      </Dialog>,
    );

    const browserMovesFocus = fireEvent.mouseDown(screen.getByRole("button", { name: "Inside" }));
    expect(browserMovesFocus).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.mouseDown(screen.getByTestId("backdrop"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the focus it gave back, so the click that closed it can't take it away again", () => {
    function Closing() {
      const [open, setOpen] = useState(true);
      return <Dialog open={open} onClose={() => setOpen(false)} />;
    }
    const editor = document.createElement("textarea");
    document.body.append(editor);
    editor.focus();
    render(<Closing />);
    runFrames();
    expect(screen.getByRole("dialog")).toHaveFocus();

    const browserMovesFocus = fireEvent.mouseDown(screen.getByTestId("backdrop"));

    expect(browserMovesFocus).toBe(false);
    expect(editor).toHaveFocus();
    editor.remove();
  });

  it("keeps the key that closed it away from the text that gets the focus back", () => {
    function Asking() {
      const [open, setOpen] = useState(true);
      return (
        <Dialog open={open} onClose={vi.fn()}>
          <input
            aria-label={NAME_LABEL}
            onKeyDown={(event) => {
              if (event.key === "Enter") flushSync(() => setOpen(false));
            }}
          />
        </Dialog>
      );
    }
    const editor = document.createElement("textarea");
    document.body.append(editor);
    editor.focus();
    render(<Asking />);
    runFrames();
    const name = screen.getByLabelText(NAME_LABEL);
    expect(name).toHaveFocus();

    expect(fireEvent.keyDown(name, { key: "a" })).toBe(true);
    expect(fireEvent.keyDown(name, { key: "Enter" })).toBe(false);

    expect(editor).toHaveFocus();
    expect(fireEvent.keyDown(editor, { key: "Enter" })).toBe(true);
    editor.remove();
  });

  it("returns focus to the control that opened it", () => {
    render(<Toggle onClose={vi.fn()} />);
    const opener = screen.getByRole("button", { name: "Open" });

    opener.focus();
    fireEvent.click(opener);
    runFrames();
    expect(screen.getByRole("dialog")).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Shut" }));
    expect(opener).toHaveFocus();
  });

  it("goes back to the text the user was in when the mouse opened and closed it", () => {
    render(
      <>
        <textarea aria-label={EDITOR_LABEL} />
        <Toggle onClose={vi.fn()} />
      </>,
    );
    const editor = screen.getByLabelText(EDITOR_LABEL);
    const opener = screen.getByRole("button", { name: "Open" });
    editor.focus();
    fireEvent.pointerDown(opener);
    opener.focus();
    fireEvent.click(opener);
    runFrames();
    expect(screen.getByRole("dialog")).toHaveFocus();

    fireEvent.pointerDown(screen.getByRole("button", { name: "Shut" }));
    fireEvent.click(screen.getByRole("button", { name: "Shut" }));
    expect(editor).toHaveFocus();
  });

  it("goes back to that text too when the dialog takes the focus as it appears", () => {
    render(
      <>
        <textarea aria-label={EDITOR_LABEL} />
        <Toggle onClose={vi.fn()} focusNow />
      </>,
    );
    const editor = screen.getByLabelText(EDITOR_LABEL);
    const opener = screen.getByRole("button", { name: "Open" });
    editor.focus();
    fireEvent.pointerDown(opener);
    opener.focus();
    fireEvent.click(opener);
    expect(screen.getByRole("dialog")).toHaveFocus();

    fireEvent.pointerDown(screen.getByRole("button", { name: "Shut" }));
    fireEvent.click(screen.getByRole("button", { name: "Shut" }));
    expect(editor).toHaveFocus();
  });

  it("keeps keyboard users on the control that opened it", () => {
    render(
      <>
        <textarea aria-label={EDITOR_LABEL} />
        <Toggle onClose={vi.fn()} />
      </>,
    );
    const editor = screen.getByLabelText(EDITOR_LABEL);
    const opener = screen.getByRole("button", { name: "Open" });
    editor.focus();
    opener.focus();
    fireEvent.keyDown(opener, { key: "Enter" });
    fireEvent.click(opener);
    runFrames();

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Tab" });
    fireEvent.click(screen.getByRole("button", { name: "Shut" }));
    expect(opener).toHaveFocus();
  });

  it("lets only the top dialog react to Escape and backdrop clicks", () => {
    const below = vi.fn();
    const above = vi.fn();
    render(
      <>
        <Dialog onClose={below}>
          <button type="button">{"Below"}</button>
        </Dialog>
        <Dialog onClose={above}>
          <button type="button">{"Above"}</button>
        </Dialog>
      </>,
    );

    fireEvent.keyDown(document.body, { key: "Escape" });
    fireEvent.mouseDown(screen.getAllByTestId("backdrop")[0]);

    expect(above).toHaveBeenCalledTimes(1);
    expect(below).not.toHaveBeenCalled();
  });

  it("does not cancel the top dialog's key event when a background dialog closes during it", () => {
    function Stacked() {
      const [showBelow, setShowBelow] = useState(true);
      return (
        <>
          <Dialog open={showBelow} onClose={vi.fn()}>
            <button type="button">{"Below"}</button>
          </Dialog>
          <Dialog open onClose={vi.fn()}>
            <input
              aria-label={NAME_LABEL}
              onKeyDown={() => {
                flushSync(() => setShowBelow(false));
              }}
            />
          </Dialog>
        </>
      );
    }

    render(<Stacked />);
    const input = screen.getByRole("textbox", { name: NAME_LABEL });
    input.focus();
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    input.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });
});
