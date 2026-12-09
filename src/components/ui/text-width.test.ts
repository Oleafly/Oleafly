// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { labelWidth, rootFontSize, textWidth, useRootFontSize } from "./text-width";

const CHINESE = "\u63a5\u53d7";
const KOREAN = "\ubcc0\uacbd \uc0ac\ud56d (4)";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.documentElement.style.fontSize = "";
});

describe("text width estimates", () => {
  it("measures wide scripts wider than Latin text", () => {
    expect(textWidth("Accept")).toBe(39);
    expect(textWidth(CHINESE)).toBe(22);
    expect(textWidth(KOREAN)).toBe(77);
    expect(textWidth("")).toBe(0);
  });

  it("adds a text button's padding and icon to its label", () => {
    expect(labelWidth("Next")).toBe(58);
    expect(labelWidth(KOREAN)).toBe(32 + 77);
  });
});

describe("the root font size", () => {
  it("reads the page once, and again only when a new size is applied to it", () => {
    const read = vi.spyOn(window, "getComputedStyle");
    document.documentElement.style.fontSize = "20px";
    expect(rootFontSize()).toBe(20);
    expect(rootFontSize()).toBe(20);
    expect(read).toHaveBeenCalledOnce();
    document.documentElement.style.fontSize = "18px";
    expect(rootFontSize()).toBe(18);
    expect(rootFontSize()).toBe(18);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("renders again with the new size once the app applies another font size", async () => {
    document.documentElement.style.fontSize = "16px";
    const { result, unmount } = renderHook(() => useRootFontSize());
    expect(result.current).toBe(16);
    await act(async () => {
      document.documentElement.style.fontSize = "13px";
      await Promise.resolve();
    });
    expect(result.current).toBe(13);
    unmount();
  });

  it("keeps every reader up to date until the last one goes, and ignores style changes that keep the size", async () => {
    document.documentElement.style.fontSize = "16px";
    let renders = 0;
    const first = renderHook(() => {
      renders += 1;
      return useRootFontSize();
    });
    const second = renderHook(() => useRootFontSize());
    const before = renders;

    await act(async () => {
      document.documentElement.style.color = "red";
      await Promise.resolve();
    });
    expect(renders).toBe(before);

    first.unmount();
    await act(async () => {
      document.documentElement.style.fontSize = "14px";
      await Promise.resolve();
    });
    expect(second.result.current).toBe(14);
    second.unmount();
    document.documentElement.style.color = "";
  });

  it("renders the base size on the server, where there is no page to read", () => {
    expect(renderToString(createElement(() => String(useRootFontSize())))).toBe("16");
    vi.stubGlobal("document", undefined);
    expect(rootFontSize()).toBe(16);
  });

  it("falls back to 16 when the page has no usable size or can't be read", () => {
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ fontSize: "" } as CSSStyleDeclaration);
    document.documentElement.style.fontSize = "15px";
    expect(rootFontSize()).toBe(16);
    vi.stubGlobal("getComputedStyle", undefined);
    document.documentElement.style.fontSize = "17px";
    expect(rootFontSize()).toBe(16);
  });
});
