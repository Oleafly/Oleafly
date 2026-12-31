// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import { cancelWord, confirmWord } from "@/lib/test-utils";
import { ColorPickerPanel } from "./color-picker-panel";

const copy = enCommon.colorPicker;

describe("ColorPickerPanel", () => {
  it("shows the colour in the chosen format and takes a typed one on Enter", () => {
    const onChange = vi.fn();
    render(<ColorPickerPanel value="#3b82f6" onChange={onChange} />);
    const field = screen.getByRole("textbox", { name: copy.value });
    expect(field).toHaveValue("#3b82f6");

    fireEvent.click(screen.getByRole("radio", { name: "RGB" }));
    expect(field).toHaveValue("59, 130, 246");
    fireEvent.change(field, { target: { value: "255, 0, 0" } });
    confirmWord(field);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onChange).toHaveBeenLastCalledWith("#ff0000");
  });

  it("puts a value it cannot read back, and Escape drops an edit", () => {
    const onChange = vi.fn();
    render(<ColorPickerPanel value="#3b82f6" onChange={onChange} />);
    const field = screen.getByRole("textbox", { name: copy.value });

    fireEvent.change(field, { target: { value: "not a colour" } });
    fireEvent.blur(field);
    expect(field).toHaveValue("#3b82f6");
    fireEvent.change(field, { target: { value: "#000" } });
    cancelWord(field);
    expect(field).toHaveValue("#000");
    fireEvent.keyDown(field, { key: "Escape" });
    expect(field).toHaveValue("#3b82f6");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("moves the hue and the shade with the arrow keys", () => {
    const onChange = vi.fn();
    render(<ColorPickerPanel value="#ff0000" onChange={onChange} />);
    const hue = screen.getByRole("slider", { name: copy.hue });
    const area = screen.getByRole("slider", { name: copy.area });
    expect(hue).toHaveAttribute("aria-valuenow", "0");

    fireEvent.keyDown(hue, { key: "ArrowRight" });
    expect(hue).toHaveAttribute("aria-valuenow", "3");
    fireEvent.keyDown(area, { key: "ArrowDown" });
    expect(area).toHaveAttribute("aria-valuetext", copy.areaValue.replace("{{saturation}}", "100").replace("{{brightness}}", "98"));
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("picks the shade where the pointer drags inside the area", () => {
    const onChange = vi.fn();
    render(<ColorPickerPanel value="#ff0000" onChange={onChange} />);
    const area = screen.getByRole("slider", { name: copy.area });
    let captured = false;
    Object.assign(area, {
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0 }),
      setPointerCapture: () => {
        captured = true;
      },
      hasPointerCapture: () => captured,
    });

    fireEvent.pointerMove(area, { clientX: 10, clientY: 10, pointerId: 1 });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.pointerDown(area, { clientX: 50, clientY: 25, pointerId: 1 });
    expect(area).toHaveAttribute("aria-valuetext", copy.areaValue.replace("{{saturation}}", "50").replace("{{brightness}}", "75"));
    fireEvent.pointerMove(area, { clientX: 140, clientY: -20, pointerId: 1 });
    expect(onChange).toHaveBeenLastCalledWith("#ff0000");
  });

  it("takes a colour from the screen when the system offers an eyedropper", async () => {
    const onChange = vi.fn();
    const open = vi.fn().mockResolvedValueOnce({ sRGBHex: "#00ff00" }).mockRejectedValueOnce(new Error("cancelled"));
    vi.stubGlobal(
      "EyeDropper",
      class {
        open = open;
      },
    );
    try {
      render(<ColorPickerPanel value="#3b82f6" onChange={onChange} />);
      const picker = screen.getByRole("button", { name: copy.eyedropper });
      await act(async () => {
        fireEvent.click(picker);
      });
      expect(onChange).toHaveBeenLastCalledWith("#00ff00");
      await act(async () => {
        fireEvent.click(picker);
      });
      expect(onChange).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
