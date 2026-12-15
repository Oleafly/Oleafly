import { describe, expect, it } from "vitest";
import { formatColor, hexToRgb, hsvToRgb, parseColor, rgbToHex, rgbToHsv } from "./color-space";

describe("color space", () => {
  it("reads short and long hex and writes it back lower case", () => {
    expect(hexToRgb("#0af")).toEqual({ r: 0, g: 170, b: 255 });
    expect(hexToRgb("3B82F6")).toEqual({ r: 59, g: 130, b: 246 });
    expect(hexToRgb("#12345")).toBeNull();
    expect(rgbToHex({ r: 59, g: 130, b: 246 })).toBe("#3b82f6");
  });

  it("round-trips through hue, saturation and brightness", () => {
    for (const hex of ["#3b82f6", "#ff0000", "#00ff00", "#808080", "#000000", "#ffffff"]) {
      const rgb = hexToRgb(hex);
      expect(rgb).not.toBeNull();
      if (rgb) expect(rgbToHex(hsvToRgb(rgbToHsv(rgb)))).toBe(hex);
    }
    expect(rgbToHsv({ r: 255, g: 0, b: 0 })).toEqual({ h: 0, s: 1, v: 1 });
  });

  it("formats and parses hex, rgb and hsl, and refuses values out of range", () => {
    expect(formatColor("#3b82f6", "rgb")).toBe("59, 130, 246");
    expect(formatColor("#ff0000", "hsl")).toBe("0, 100%, 50%");
    expect(parseColor("rgb(59, 130, 246)", "rgb")).toBe("#3b82f6");
    expect(parseColor("0, 100%, 50%", "hsl")).toBe("#ff0000");
    expect(parseColor("#ABC", "hex")).toBe("#aabbcc");
    expect(parseColor("300, 0, 0", "rgb")).toBeNull();
    expect(parseColor("1, 2", "rgb")).toBeNull();
    expect(parseColor("400, 50, 50", "hsl")).toBeNull();
  });
});
