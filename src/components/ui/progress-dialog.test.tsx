// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ProgressDialog } from "./progress-dialog";

function open(props: Partial<Parameters<typeof ProgressDialog>[0]> = {}) {
  const calls = { onStop: vi.fn(), onClose: vi.fn() };
  const words = { title: "Export", description: "Copies", label: "Copying" };
  render(
    <ProgressDialog
      {...words}
      percent={40}
      error={null}
      stopping={false}
      {...calls}
      {...props}
    />,
  );
  return calls;
}

describe("ProgressDialog", () => {
  it("shows how far it is and stops on Cancel", () => {
    const { onStop, onClose } = open({ amount: "2 of 5" });
    expect(screen.getByRole("progressbar", { name: "Copying" })).toHaveAttribute("value", "40");
    expect(screen.getByText("2 of 5")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("has no value while the amount is unknown, and waits while stopping", () => {
    open({ percent: null, stopping: true });
    expect(screen.getByRole("progressbar")).not.toHaveAttribute("value");
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  });

  it("asks to stop only once, also with Escape", () => {
    const { onStop } = open({ stopping: true });
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onStop).not.toHaveBeenCalled();
  });

  it("shows an error in place of the bar and closes", () => {
    const { onStop, onClose } = open({ error: "Disk full" });
    expect(screen.getByRole("alert")).toHaveTextContent("Disk full");
    expect(screen.queryByRole("progressbar")).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onStop).not.toHaveBeenCalled();
  });
});
