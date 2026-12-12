// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { RenameField } from "./RenameField";

function field() {
  return screen.getByRole("textbox", { name: enAi.acp.history.renameLabel }) as HTMLInputElement;
}

describe("RenameField", () => {
  it("takes focus with the whole title selected and caps the title's length", () => {
    render(<RenameField initial="Related work" onDone={vi.fn()} />);

    expect(field()).toHaveFocus();
    expect(field().value).toBe("Related work");
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, "Related work".length]);
    expect(field()).toHaveAttribute("maxlength", "120");
  });

  it("saves the typed title on Enter, once, even when the field then loses focus", () => {
    const onDone = vi.fn();
    render(<RenameField initial="Related work" onDone={onDone} />);

    fireEvent.change(field(), { target: { value: "Methods" } });
    fireEvent.keyDown(field(), { key: "a" });
    expect(onDone).not.toHaveBeenCalled();
    fireEvent.keyDown(field(), { key: "Enter" });
    fireEvent.blur(field());

    expect(onDone).toHaveBeenCalledExactlyOnceWith("Methods", "key");
  });

  it("ignores the Enter that confirms an IME composition", () => {
    const onDone = vi.fn();
    render(<RenameField initial="" onDone={onDone} />);

    fireEvent.keyDown(field(), { key: "Enter", keyCode: 229 });

    expect(onDone).not.toHaveBeenCalled();
  });

  it("cancels on Escape without letting the key close the surrounding dialog", () => {
    const onDone = vi.fn();
    const onParentKey = vi.fn();
    render(
      <fieldset onKeyDown={onParentKey}>
        <RenameField initial="Related work" onDone={onDone} />
      </fieldset>,
    );

    fireEvent.change(field(), { target: { value: "Methods" } });
    fireEvent.keyDown(field(), { key: "Escape" });

    expect(onDone).toHaveBeenCalledExactlyOnceWith(null, "key");
    expect(onParentKey).not.toHaveBeenCalled();
  });

  it("saves when focus leaves for the page, and cancels when it moves to a button", () => {
    const onSave = vi.fn();
    const { unmount } = render(<RenameField initial="Related work" onDone={onSave} />);
    fireEvent.change(field(), { target: { value: "Results" } });
    fireEvent.blur(field(), { relatedTarget: document.body });
    expect(onSave).toHaveBeenCalledExactlyOnceWith("Results", "blur");
    unmount();

    const onCancel = vi.fn();
    render(
      <>
        <RenameField initial="Related work" onDone={onCancel} />
        <button type="button">
          <span>{"Delete"}</span>
        </button>
      </>,
    );
    fireEvent.change(field(), { target: { value: "Results" } });
    fireEvent.blur(field(), { relatedTarget: screen.getByText("Delete") });
    expect(onCancel).toHaveBeenCalledExactlyOnceWith(null, "blur");
  });
});
