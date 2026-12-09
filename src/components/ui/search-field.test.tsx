// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import enWorkspace from "@/i18n/locales/en/workspace.json" with { type: "json" };
import { ModalShell } from "./modal-shell";
import { SearchField } from "./search-field";

const copy = enWorkspace.tree;
const LABEL = "Filter structure";
const FIND = "Find";
const CLEAR = "Clear search";

describe("SearchField", () => {
  it("reports typing, offers a clear button only with a value and refocuses the field after clearing", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(<SearchField value="" onChange={onChange} label={LABEL} />);
    const input = screen.getByRole("searchbox", { name: LABEL });
    expect(input).toHaveAttribute("placeholder", copy.filterPlaceholder);
    await user.type(input, "a");
    expect(onChange).toHaveBeenCalledWith("a");
    expect(screen.queryByRole("button", { name: copy.clearFilter })).toBeNull();

    rerender(<SearchField value="a" onChange={onChange} label={LABEL} placeholder={FIND} clearLabel={CLEAR} />);
    expect(input).toHaveAttribute("placeholder", FIND);
    await user.click(screen.getByRole("button", { name: CLEAR }));
    expect(onChange).toHaveBeenLastCalledWith("");
    expect(document.activeElement).toBe(input);
  });

  it("empties the field on Escape only when asked to, and lets Escape through while it is empty", () => {
    const onChange = vi.fn();
    const outer = vi.fn();
    document.addEventListener("keydown", outer);
    try {
      const { rerender } = render(<SearchField value="a" onChange={onChange} label={LABEL} />);
      const input = screen.getByRole("searchbox", { name: LABEL });
      fireEvent.keyDown(input, { key: "Escape" });
      expect(onChange).not.toHaveBeenCalled();
      expect(outer).toHaveBeenCalledTimes(1);

      rerender(<SearchField value="a" onChange={onChange} label={LABEL} clearOnEscape />);
      fireEvent.keyDown(input, { key: "Escape", keyCode: 229 });
      expect(onChange).not.toHaveBeenCalled();
      fireEvent.keyDown(input, { key: "Escape" });
      expect(onChange).toHaveBeenCalledWith("");
      expect(outer).toHaveBeenCalledTimes(2);

      rerender(<SearchField value="" onChange={onChange} label={LABEL} clearOnEscape />);
      fireEvent.keyDown(input, { key: "Escape" });
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(outer).toHaveBeenCalledTimes(3);
    } finally {
      document.removeEventListener("keydown", outer);
    }
  });

  it("hands its keys to the caller first and points assistive technology at the list it drives", () => {
    const onChange = vi.fn();
    const keys = vi.fn((event: { key: string; preventDefault: () => void }) => {
      if (event.key === "Escape") event.preventDefault();
    });
    render(
      <SearchField
        value="a"
        onChange={onChange}
        label={LABEL}
        clearOnEscape
        onKeyDown={keys}
        aria-controls="model-list"
        aria-activedescendant="model-list-row-2"
      />,
    );
    const input = screen.getByRole("searchbox", { name: LABEL });
    expect(input).toHaveAttribute("aria-controls", "model-list");
    expect(input).toHaveAttribute("aria-activedescendant", "model-list-row-2");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Escape" });

    expect(keys.mock.calls.map(([event]) => event.key)).toEqual(["ArrowDown", "Escape"]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps the dialog around it open while Escape still has text to clear", () => {
    const close = vi.fn();
    function Filter({ clearOnEscape }: Readonly<{ clearOnEscape: boolean }>) {
      const [value, setValue] = useState("fig");
      return (
        <ModalShell open onClose={close} closeLabel={"Close"}>
          <SearchField value={value} onChange={setValue} label={LABEL} clearOnEscape={clearOnEscape} />
        </ModalShell>
      );
    }
    const { unmount } = render(<Filter clearOnEscape />);
    const input = screen.getByRole("searchbox", { name: LABEL });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue("");
    expect(close).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(close).toHaveBeenCalledOnce();
    unmount();

    render(<Filter clearOnEscape={false} />);
    fireEvent.keyDown(screen.getByRole("searchbox", { name: LABEL }), { key: "Escape" });
    expect(close).toHaveBeenCalledTimes(2);
  });
});
