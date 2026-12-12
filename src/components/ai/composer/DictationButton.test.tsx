// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { COMPOSER_ICON_WIDTH } from "@/components/ai/model-picker/composer-control";
import { DICTATION_FOLD, DictationButton, dictationControl } from "./DictationButton";

describe("DictationButton", () => {
  it("shows its label beside the microphone", () => {
    const start = vi.fn();
    render(<DictationButton label={"Dictate"} keys="" onStart={start} />);
    const button = screen.getByTestId("composer-dictate");
    expect(button).toHaveTextContent("Dictate");
    expect(button).not.toHaveAttribute("aria-label");
    expect(button).not.toHaveAttribute("aria-keyshortcuts");
    fireEvent.click(button);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("folds to the icon and keeps its name and key", () => {
    render(<DictationButton label={"Dictate"} keys="Mod-Shift-d" onStart={vi.fn()} iconOnly />);
    const button = screen.getByRole("button", { name: "Dictate" });
    expect(button).toHaveTextContent("");
    expect(button.getAttribute("aria-keyshortcuts")).toMatch(/D$/i);
  });
});

describe("dictationControl", () => {
  it("is a toolbar control that folds to the icon, then into the menu", () => {
    const start = vi.fn();
    const control = dictationControl({ label: "Dictate", keys: "", onStart: start });
    expect(control.id).toBe("dictation");
    expect(control.foldOrder).toBe(DICTATION_FOLD);
    expect(control.width).toBeGreaterThan(COMPOSER_ICON_WIDTH);
    expect(control.collapsed?.width).toBe(COMPOSER_ICON_WIDTH);
    const { unmount } = render(<div>{control.collapsed?.render()}</div>);
    expect(screen.getByRole("button", { name: "Dictate" })).toHaveTextContent("");
    unmount();
    render(<div>{control.render()}</div>);
    expect(screen.getByTestId("composer-dictate")).toHaveTextContent("Dictate");
  });

  it("starts from the overflow menu", () => {
    const start = vi.fn();
    const control = dictationControl({ label: "Dictate", keys: "", onStart: start });
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>{"More"}</DropdownMenuTrigger>
        <DropdownMenuContent>{control.renderMenu()}</DropdownMenuContent>
      </DropdownMenu>,
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Dictate" }));
    expect(start).toHaveBeenCalledTimes(1);
  });
});
