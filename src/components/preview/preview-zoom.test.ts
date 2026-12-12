import { describe, expect, it, vi } from "vitest";
import { attachPreviewZoom } from "./preview-zoom";

describe("attachPreviewZoom", () => {
  it("attaches after the preview element becomes available", () => {
    const element = new EventTarget() as HTMLElement;
    let scale = 1;
    const writeScale = vi.fn((updater: (value: number) => number) => {
      scale = updater(scale);
    });
    const detach = attachPreviewZoom(element, () => scale, writeScale);
    const event = new Event("wheel", { cancelable: true }) as WheelEvent;
    Object.defineProperties(event, {
      ctrlKey: { value: true },
      deltaY: { value: -10 },
    });
    element.dispatchEvent(event);
    expect(writeScale).toHaveBeenCalledOnce();
    expect(scale).toBeGreaterThan(1);
    expect(event.defaultPrevented).toBe(true);
    detach();
    element.dispatchEvent(event);
    expect(writeScale).toHaveBeenCalledOnce();
  });

  function gesture(type: string, scale?: number) {
    const event = new Event(type, { cancelable: true });
    if (scale !== undefined) Object.defineProperty(event, "scale", { value: scale });
    return event;
  }

  it("ignores plain wheel scrolling", () => {
    const element = new EventTarget() as HTMLElement;
    const writeScale = vi.fn();
    attachPreviewZoom(element, () => 1, writeScale);
    const event = new Event("wheel", { cancelable: true }) as WheelEvent;
    Object.defineProperties(event, { ctrlKey: { value: false }, deltaY: { value: 30 } });

    element.dispatchEvent(event);

    expect(writeScale).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("scales from the zoom at the start of a trackpad pinch and keeps it in range", () => {
    const element = new EventTarget() as HTMLElement;
    let scale = 1.5;
    const writeScale = vi.fn((updater: (value: number) => number) => {
      scale = updater(scale);
    });
    const detach = attachPreviewZoom(element, () => scale, writeScale);

    const start = gesture("gesturestart");
    element.dispatchEvent(start);
    expect(start.defaultPrevented).toBe(true);
    element.dispatchEvent(gesture("gesturechange", 2));
    expect(scale).toBe(3);
    element.dispatchEvent(gesture("gesturechange", 10));
    expect(scale).toBe(4);
    element.dispatchEvent(gesture("gesturechange", 0.01));
    expect(scale).toBe(0.25);

    const writes = writeScale.mock.calls.length;
    element.dispatchEvent(gesture("gesturechange"));
    element.dispatchEvent(gesture("gesturechange", 0));
    expect(writeScale).toHaveBeenCalledTimes(writes);

    detach();
    element.dispatchEvent(gesture("gesturechange", 2));
    expect(writeScale).toHaveBeenCalledTimes(writes);
  });

  it("ignores a pinch step that no gesture start on this element began, or that came after its end", () => {
    const element = new EventTarget() as HTMLElement;
    let scale = 1.41;
    const writeScale = vi.fn((updater: (value: number) => number) => {
      scale = updater(scale);
    });
    attachPreviewZoom(element, () => scale, writeScale);

    const stray = gesture("gesturechange", 2);
    element.dispatchEvent(stray);
    expect(writeScale).not.toHaveBeenCalled();
    expect(stray.defaultPrevented).toBe(true);

    element.dispatchEvent(gesture("gesturestart"));
    element.dispatchEvent(gesture("gesturechange", 1.1));
    expect(scale).toBeCloseTo(1.551);
    element.dispatchEvent(gesture("gestureend"));
    element.dispatchEvent(gesture("gesturechange", 2));
    expect(writeScale).toHaveBeenCalledOnce();
    expect(scale).toBeCloseTo(1.551);
  });

  it("zooms by at most a quarter in or a fifth out for one ctrl+wheel event", () => {
    const element = new EventTarget() as HTMLElement;
    let scale = 1;
    attachPreviewZoom(element, () => scale, (updater) => {
      scale = updater(scale);
    });
    const wheel = (deltaY: number) => {
      const event = new Event("wheel", { cancelable: true }) as WheelEvent;
      Object.defineProperties(event, { ctrlKey: { value: true }, deltaY: { value: deltaY } });
      element.dispatchEvent(event);
    };

    wheel(-100);
    expect(scale).toBeCloseTo(1.25);
    wheel(100);
    expect(scale).toBeCloseTo(1);
    wheel(-4);
    expect(scale).toBeCloseTo(Math.exp(0.04));
  });
});

describe("zoom memory", () => {
  it("is read by a second window from the storage both windows share, and kept for the next start", async () => {
    localStorage.clear();
    const pane = await import("./preview-zoom");
    pane.writePreviewZoom("paper", { scale: 1.75, fitMode: null });
    pane.writePreviewZoom("notes", { scale: 0.9, fitMode: "width" });
    vi.resetModules();
    const detached = await import("./preview-zoom");
    expect(detached).not.toBe(pane);
    expect(detached.readPreviewZoom("paper")).toEqual({ scale: 1.75, fitMode: null });
    expect(detached.readPreviewZoom("notes")).toEqual({ scale: 0.9, fitMode: "width" });
    expect(detached.readPreviewZoom("other")).toBeUndefined();
    expect(detached.readPreviewZoom(null)).toBeUndefined();
    expect(JSON.parse(localStorage.getItem("oleafly.pdf.zoom.paper") ?? "null")).toEqual({ scale: 1.75, fitMode: null });
  });

  it("ignores a stored zoom it cannot use", async () => {
    const { readPreviewZoom } = await import("./preview-zoom");
    for (const stored of ["{", JSON.stringify({ scale: 40, fitMode: null }), JSON.stringify({ scale: 1, fitMode: "page" }), JSON.stringify({ fitMode: "width" })]) {
      localStorage.setItem("oleafly.pdf.zoom.paper", stored);
      expect(readPreviewZoom("paper"), stored).toBeUndefined();
    }
  });
});
