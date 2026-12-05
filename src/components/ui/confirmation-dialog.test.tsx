// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConfirmationDialog } from "./confirmation-dialog";

function dialog(overrides: Partial<Parameters<typeof ConfirmationDialog>[0]> = {}) {
  const props = {
    open: true,
    title: "Discard changes?",
    description: "Your edits will be lost.",
    confirmLabel: "Discard",
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  };
  render(<ConfirmationDialog {...props} />);
  return props;
}

describe("ConfirmationDialog", () => {
  it("shows its title and description and answers both buttons", () => {
    const props = dialog({ cancelLabel: "Keep editing" });

    expect(screen.getByRole("alertdialog", { name: "Discard changes?" })).toHaveAccessibleDescription(
      "Your edits will be lost.",
    );
    fireEvent.click(screen.getByRole("button", { name: /Keep editing/ }));
    fireEvent.click(screen.getByRole("button", { name: /Discard/ }));

    expect(props.onCancel).toHaveBeenCalledTimes(1);
    expect(props.onConfirm).toHaveBeenCalledTimes(1);
  });

  it("shows details under the description, before the buttons", () => {
    const label = "Affected files";
    const file = "chapter.tex";
    dialog({
      children: (
        <ul aria-label={label}>
          <li>{file}</li>
        </ul>
      ),
    });

    const details = screen.getByRole("list", { name: label });
    expect(details).toHaveTextContent(file);
    expect(screen.getByText("Your edits will be lost.").compareDocumentPosition(details)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(details.compareDocumentPosition(screen.getByRole("button", { name: /Discard/ }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("confirms with Enter when the action is not destructive", () => {
    const props = dialog();

    fireEvent.keyDown(document.body, { key: "Enter", shiftKey: true });
    fireEvent.keyDown(document.body, { key: "Enter", metaKey: true });
    fireEvent.keyDown(document.body, { key: "a" });
    expect(props.onConfirm).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(props.onConfirm).toHaveBeenCalledTimes(1);
  });

  it("confirms with Enter from inside the dialog but not from an element outside it", () => {
    const outside = document.createElement("textarea");
    document.body.append(outside);
    try {
      const props = dialog();

      fireEvent.keyDown(outside, { key: "Enter" });
      expect(props.onConfirm).not.toHaveBeenCalled();

      fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Enter" });
      expect(props.onConfirm).toHaveBeenCalledTimes(1);
    } finally {
      outside.remove();
    }
  });

  it("lets Enter on a focused button do that button's own action", () => {
    const props = dialog();

    fireEvent.keyDown(screen.getByRole("button", { name: /Cancel/ }), { key: "Enter" });

    expect(props.onConfirm).not.toHaveBeenCalled();
  });

  it("starts on the confirm button when Enter confirms, and names keys without reading them", () => {
    dialog();

    const confirm = screen.getByRole("button", { name: "Discard" });
    expect(confirm).toHaveAttribute("data-modal-initial-focus");
    expect(confirm).toHaveAttribute("aria-keyshortcuts", "Enter");
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveAttribute("aria-keyshortcuts", "Escape");
  });

  it("skips the Enter shortcut and its hint when confirmOnEnter is off", () => {
    const props = dialog({ confirmOnEnter: false });

    fireEvent.keyDown(document.body, { key: "Enter" });

    expect(props.onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Discard" })).not.toHaveTextContent("↵");
  });

  it("does not confirm a destructive action with Enter", () => {
    const props = dialog({ destructive: true });

    fireEvent.keyDown(document.body, { key: "Enter" });

    expect(props.onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Discard" })).not.toHaveTextContent("↵");
  });

  it("renders nothing while closed", () => {
    const props = dialog({ open: false });

    fireEvent.keyDown(document.body, { key: "Enter" });

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(props.onConfirm).not.toHaveBeenCalled();
  });
});
