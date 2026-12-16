// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BookOpenText } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FittedTabs } from "./fitted-tabs";

const LABEL = "View";

const TABS = [
  { value: "results", label: "References" },
  { value: "citations", label: "Citations", icon: BookOpenText, count: 5, countTestId: "citations-count" },
  { value: "symbols", label: "Symbols", count: 23 },
] as const;

function squeeze(room: number, tab: number) {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(room);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.childElementCount === TABS.length ? tab * TABS.length + 16 : tab;
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("FittedTabs", () => {
  it("shows every tab with its count while they fit", async () => {
    const onValueChange = vi.fn();
    render(<FittedTabs value="citations" onValueChange={onValueChange} tabs={TABS} label={LABEL} />);

    expect(screen.getByRole("tablist", { name: LABEL })).toHaveAttribute("data-fitted", "fill");
    expect(screen.getByTestId("citations-count")).toHaveTextContent("5");
    await userEvent.click(screen.getByRole("tab", { name: /Symbols/u }));
    expect(onValueChange).toHaveBeenCalledWith("symbols");
    onValueChange.mockClear();
    await userEvent.click(screen.getByRole("tab", { name: /Citations/u }));
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("keeps every tab at its natural width and scrolls sideways when they would be cut off", async () => {
    squeeze(240, 120);
    const onValueChange = vi.fn();
    render(<FittedTabs value="citations" onValueChange={onValueChange} tabs={TABS} label={LABEL} testId="view" />);

    const list = screen.getByRole("tablist", { name: LABEL });
    expect(list).toHaveAttribute("data-fitted", "scroll");
    expect(list).toHaveClass("overflow-x-auto");
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["References", "Citations5", "Symbols23"]);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: /Symbols/u }));
    expect(onValueChange).toHaveBeenCalledWith("symbols");
  });
});
