// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FilePickerButton } from "./file-picker-button";

const CHOOSE = "Choose";
const INPUT = "Library file";

describe("FilePickerButton", () => {
  it("opens the chooser, hands over the file and lets the same file be picked again", async () => {
    const user = userEvent.setup();
    const onFile = vi.fn();
    render(
      <FilePickerButton
        accept=".bib"
        icon={<svg data-testid="pick-icon" />}
        label={CHOOSE}
        inputLabel={INPUT}
        onFile={onFile}
        testId="pick"
      />,
    );
    expect(screen.getByRole("button", { name: CHOOSE })).toContainElement(screen.getByTestId("pick-icon"));
    const input = screen.getByLabelText<HTMLInputElement>(INPUT);
    const click = vi.spyOn(input, "click");
    await user.click(screen.getByRole("button", { name: CHOOSE }));
    expect(click).toHaveBeenCalled();
    const file = new File(["@a{b}"], "refs.bib");
    await user.upload(input, file);
    await user.upload(input, file);
    expect(onFile.mock.calls).toEqual([[file], [file]]);
    expect(input).toHaveValue("");
    expect(screen.getByTestId("pick-input")).toBe(input);
  });

  it("is disabled while busy", () => {
    render(<FilePickerButton accept=".bib" icon={null} label={CHOOSE} onFile={vi.fn()} busy />);
    expect(screen.getByRole("button", { name: CHOOSE })).toBeDisabled();
  });
});
