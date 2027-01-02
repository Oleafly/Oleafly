// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { cancelWord, confirmWord } from "@/lib/test-utils";
import { RenameField } from "./rename-field";

function open(props: Partial<Parameters<typeof RenameField>[0]> = {}) {
  const onDone = vi.fn();
  const words = { initial: "Draft", label: "Name" };
  render(
    <>
      <RenameField {...words} onDone={onDone} {...props} />
      <button type="button" {...{ "aria-label": "Other" }} />
    </>,
  );
  const field = screen.getByRole("textbox", { name: "Name" });
  fireEvent.change(field, { target: { value: "Final" } });
  return { field, onDone };
}

describe("RenameField", () => {
  it("finishes once with the typed name on Enter", () => {
    const { field, onDone } = open();
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.blur(field);
    expect(onDone.mock.calls).toEqual([["Final", "key", null]]);
  });

  it("drops the typed name on Escape without closing what is around it", () => {
    const { field, onDone } = open();
    const outer = vi.fn();
    document.body.addEventListener("keydown", outer);
    fireEvent.keyDown(field, { key: "Escape" });
    document.body.removeEventListener("keydown", outer);
    expect(outer).not.toHaveBeenCalled();
    expect(onDone.mock.calls).toEqual([[null, "key", null]]);
  });

  it("listens to presses once, however often the name changes", () => {
    const added = vi.spyOn(window, "addEventListener");
    const { field } = open();
    fireEvent.change(field, { target: { value: "Last" } });
    expect(added.mock.calls.filter(([type]) => type === "pointerdown")).toHaveLength(1);
    added.mockRestore();
  });

  it("leaves Enter and Escape to an input method that is still composing", () => {
    const { field, onDone } = open();
    confirmWord(field);
    cancelWord(field);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("keeps the name when focus leaves, unless a button is there to cancel", () => {
    const first = open();
    const other = screen.getByRole("button", { name: "Other" });
    fireEvent.blur(first.field, { relatedTarget: other });
    expect(first.onDone.mock.calls).toEqual([["Final", "blur", other]]);
  });

  it("ends as soon as something else is pressed, also when nothing takes the focus", () => {
    const { field, onDone } = open();
    fireEvent.pointerDown(field);
    expect(onDone).not.toHaveBeenCalled();
    fireEvent.pointerDown(document.body);
    fireEvent.blur(field);
    expect(onDone.mock.calls).toEqual([["Final", "blur", document.body]]);
  });

  it("cancels when a button takes the focus and buttons cancel", () => {
    const { onDone } = open({ buttonsCancel: true });
    const other = screen.getByRole("button", { name: "Other" });
    fireEvent.pointerDown(other);
    expect(onDone.mock.calls).toEqual([[null, "blur", other]]);
  });
});
