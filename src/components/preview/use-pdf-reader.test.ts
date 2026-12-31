// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PdfViewerHandle, PdfViewPosition } from "@/components/pdf/PdfViewer";
import { pdfDarkModeShown, readPdfPageColors, usePdfReader } from "./use-pdf-reader";

function setPageColors(page: string, text: string) {
  document.documentElement.style.setProperty("--pdf-dark-page", page);
  document.documentElement.style.setProperty("--pdf-dark-text", text);
}

afterEach(() => {
  document.documentElement.style.removeProperty("--pdf-dark-page");
  document.documentElement.style.removeProperty("--pdf-dark-text");
});

describe("readPdfPageColors", () => {
  it("inverts the page when its color is darker than the text", () => {
    setPageColors("#282c34", "#abb2bf");
    expect(readPdfPageColors()).toBe("dark");
  });

  it("keeps the page upright when a theme picks a light page with dark text", () => {
    setPageColors("#f4ecd8", "#3b3024");
    expect(readPdfPageColors()).toBe("light");
  });

  it("falls back to a dark page when the colors cannot be read", () => {
    expect(readPdfPageColors()).toBe("dark");
  });
});

describe("pdfDarkModeShown", () => {
  it("follows the setting, and the app theme when matching it", () => {
    const shown = (["off", "on", "follow"] as const).flatMap((mode) =>
      (["light", "dark"] as const).flatMap((theme) =>
        (["dark", "light"] as const).map((colors) => `${mode} ${theme} ${colors}: ${pdfDarkModeShown(mode, theme, colors)}`),
      ),
    );
    expect(shown).toEqual([
      "off light dark: false",
      "off light light: false",
      "off dark dark: false",
      "off dark light: false",
      "on light dark: true",
      "on light light: true",
      "on dark dark: true",
      "on dark light: true",
      "follow light dark: false",
      "follow light light: true",
      "follow dark dark: true",
      "follow dark light: true",
    ]);
  });
});

describe("fitting the page", () => {
  afterEach(() => vi.unstubAllGlobals());

  function reading() {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal("cancelAnimationFrame", (frame: number) => {
      frames[frame - 1] = () => {};
    });
    const asked: (() => void)[] = [];
    const viewer = {
      fit: null as number | null,
      getFitScale(_mode: string, whenKnown: () => void) {
        if (viewer.fit === null) asked.push(whenKnown);
        return viewer.fit;
      },
    };
    const { result } = renderHook(() => usePdfReader({ positionKey: null, hasDocument: true }));
    act(() => {
      result.current.pdfRef.current = viewer as unknown as PdfViewerHandle;
      result.current.attachScrollBox(document.createElement("section"));
    });
    const sizeArrives = (fit: number) => {
      viewer.fit = fit;
      act(() => {
        for (const whenKnown of asked.splice(0)) whenKnown();
        for (const run of frames.splice(0)) run(0);
      });
    };
    return { result, sizeArrives };
  }

  it("fits as soon as the size of the page is known when it was asked before that", () => {
    const { result, sizeArrives } = reading();
    act(() => {
      result.current.fitPreview("width");
    });
    expect(result.current.scale).toBe(1);

    sizeArrives(1.4);
    expect(result.current.scale).toBe(1.4);
    expect(result.current.fitMode).toBe("width");
  });

  it("leaves a zoom alone that the reader chose while the size was still unknown", () => {
    const { result, sizeArrives } = reading();
    act(() => {
      result.current.fitPreview("width");
    });
    act(() => result.current.userZoom(() => result.current.setScale(2)));

    sizeArrives(1.4);
    expect(result.current.scale).toBe(2);
    expect(result.current.fitMode).toBeNull();
  });
});

describe("choosing a page layout", () => {
  function reading(page: number, top: PdfViewPosition) {
    const calls: string[] = [];
    const viewer = {
      getPosition: () => top,
      gotoPosition: vi.fn((place: PdfViewPosition) => calls.push(`go to ${place.page} at ${place.fraction}`)),
      getFitScale: vi.fn((mode: string) => {
        calls.push(`fit ${mode}`);
        return 0.8;
      }),
    };
    const { result } = renderHook(() => usePdfReader({ positionKey: null, hasDocument: true }));
    act(() => {
      result.current.pdfRef.current = viewer as unknown as PdfViewerHandle;
      result.current.markPage(page, 5);
    });
    return { result, calls };
  }

  it("stays where the reader was, before fitting the page", () => {
    const { result, calls } = reading(4, { page: 4, fraction: 0.4 });
    act(() => result.current.chooseLayout("double"));
    expect(result.current.layout).toBe("double");
    expect(calls).toEqual(["go to 4 at 0.4", "fit width"]);
    act(() => result.current.chooseLayout("single"));
    expect(calls.slice(2)).toEqual(["go to 4 at 0.4", "fit height"]);
  });

  it("goes to the page being read when only the end of the one before it is at the top", () => {
    const { result, calls } = reading(2, { page: 1, fraction: 0.97 });
    act(() => result.current.chooseLayout("double"));
    expect(calls[0]).toBe("go to 2 at 0");
  });

  it("leaves the page alone when that layout is already shown", () => {
    const { result, calls } = reading(2, { page: 2, fraction: 0 });
    act(() => result.current.chooseLayout("single"));
    act(() => result.current.markPage(3, 5));
    expect(calls).toEqual([]);
  });

  it("restores pre-fullscreen zoom after leaving fullscreen", () => {
    const { result } = reading(2, { page: 2, fraction: 0 });
    const root = document.createElement("div");
    let fullscreenElement: Element | null = null;
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      get: () => fullscreenElement,
    });
    act(() => {
      result.current.rootRef.current = root;
      result.current.setClampedScale(1.2);
    });
    act(() => {
      fullscreenElement = root;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    expect(result.current.isFs).toBe(true);
    act(() => {
      result.current.setClampedScale(2.42);
    });
    expect(result.current.scale).toBe(2.42);
    act(() => {
      fullscreenElement = null;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    expect(result.current.isFs).toBe(false);
    expect(result.current.scale).toBe(1.2);
  });

  it("refits preview on exiting fullscreen when a fit mode was active", () => {
    const { result, calls } = reading(2, { page: 2, fraction: 0 });
    const root = document.createElement("div");
    let fullscreenElement: Element | null = null;
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      get: () => fullscreenElement,
    });
    let frameCallback: FrameRequestCallback | null = null;
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      frameCallback = cb;
      return 7;
    });
    const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    act(() => {
      result.current.rootRef.current = root;
      result.current.fitPreview("width");
    });
    calls.length = 0;
    act(() => {
      fullscreenElement = root;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    act(() => {
      fullscreenElement = null;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    expect(raf).toHaveBeenCalledTimes(1);
    act(() => {
      frameCallback?.(16);
    });
    expect(calls).toEqual(["fit width"]);
    act(() => {
      fullscreenElement = root;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    act(() => {
      fullscreenElement = null;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    expect(cancel).not.toHaveBeenCalled();
    raf.mockRestore();
    cancel.mockRestore();
  });

  it("cancels pending fullscreen restore frame on unmount", () => {
    const root = document.createElement("div");
    let fullscreenElement: Element | null = null;
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      get: () => fullscreenElement,
    });
    const raf = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(9);
    const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    const viewer = {
      getPosition: () => ({ page: 1, fraction: 0 }),
      gotoPosition: vi.fn(),
      getFitScale: vi.fn(() => 0.9),
    };
    const { result, unmount } = renderHook(() => usePdfReader({ positionKey: null, hasDocument: true }));
    act(() => {
      result.current.rootRef.current = root;
      result.current.pdfRef.current = viewer as unknown as PdfViewerHandle;
      result.current.fitPreview("height");
    });
    act(() => {
      fullscreenElement = root;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    act(() => {
      fullscreenElement = null;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    unmount();
    expect(cancel).toHaveBeenCalledWith(9);
    raf.mockRestore();
    cancel.mockRestore();
  });
});
