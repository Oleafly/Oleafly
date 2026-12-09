// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { createRef, type KeyboardEvent } from "react";
import type { GroupImperativeHandle, Layout } from "react-resizable-panels";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReviewLayout } from "@/features/pdf-review/store";
import { DOCK_WIDTH_KEY, dockLimits, dockWidthPx, sideBySide, useElementSize, useReviewDock } from "./pdf-review-dock";

const REM = 16;
const USER = { isUserInteraction: true };
const LAYOUT_ONLY = { isUserInteraction: false };
const BOTH: ReviewLayout = { view: "preview", split: true };

type DockProps = Parameters<typeof useReviewDock>[0];

function body(width: number, height = 800): HTMLDivElement {
  const element = document.createElement("div");
  Object.defineProperties(element, { clientWidth: { value: width }, clientHeight: { value: height } });
  return element;
}

function dock(options: Partial<DockProps> = {}) {
  const groupRef = createRef<GroupImperativeHandle>() as { current: GroupImperativeHandle | null };
  const setLayout = vi.fn();
  const getLayout = vi.fn(() => ({ "pdf-review-dock": 30, "pdf-review-page": 70 }));
  groupRef.current = { getLayout, setLayout } as unknown as GroupImperativeHandle;
  const onHide = vi.fn();
  const onResized = vi.fn();
  const props: DockProps = {
    layout: BOTH,
    zen: false,
    body: body(1200),
    groupRef,
    label: "Resize the changes panel",
    onHide,
    onResized,
    ...options,
  };
  const hook = renderHook((current: DockProps) => useReviewDock(current), { initialProps: props });
  const place = () => act(() => hook.result.current.dock?.onLayout({ "pdf-review-dock": 30, "pdf-review-page": 70 }, LAYOUT_ONLY));
  return { ...hook, props, onHide, onResized, setLayout, getLayout, place };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("how much room the changes panel gets", () => {
  it("fits beside the page only while the preview holds the panel's minimum and the page's", () => {
    expect(sideBySide(48 * REM, REM)).toBe(true);
    expect(sideBySide(48 * REM - 1, REM)).toBe(false);
    expect(sideBySide(0, REM)).toBe(true);
  });

  it("keeps the remembered width inside its limits and shrinks it to leave the page its room", () => {
    expect(dockWidthPx(null, REM)).toBe(22 * REM);
    expect(dockWidthPx(100, REM)).toBe(18 * REM);
    expect(dockWidthPx(900, REM)).toBe(32 * REM);
    expect(dockWidthPx(null, REM, 50 * REM)).toBe(20 * REM);
    expect(dockWidthPx(400, REM, 48 * REM)).toBe(18 * REM);
    expect(dockWidthPx(400, REM, 40 * REM)).toBe(18 * REM);
  });

  it("turns the pixel limits into the percentages the separator keys use", () => {
    const side = dockLimits(1000, REM, true);
    expect(side["pdf-review-dock"]).toMatchObject({ collapsible: true, collapsedSize: 0 });
    expect(side["pdf-review-dock"].minSize).toBeCloseTo(28.8);
    expect(side["pdf-review-dock"].maxSize).toBeCloseTo(51.2);
    expect(side["pdf-review-page"].minSize).toBeCloseTo(48);
    expect(dockLimits(800, REM, false)["pdf-review-dock"]).toMatchObject({ collapsible: false });
    expect(dockLimits(0, REM, true)).toEqual({});
  });
});

describe("useReviewDock", () => {
  it("is out of the layout with no review and in Preview", () => {
    expect(dock({ layout: null }).result.current).toEqual({ dock: null, shown: null, fits: true, compact: false });
    expect(dock({ layout: { view: "preview", split: false } }).result.current).toEqual({
      dock: null,
      shown: "preview",
      fits: true,
      compact: false,
    });
  });

  it("sits beside the page in Both and fills the preview in Diff, never above the page", () => {
    const both = dock();
    expect(both.result.current.shown).toBe("both");
    expect(both.result.current.dock).toMatchObject({ fill: false, size: 22 * REM, min: "18rem", max: "32rem", pageMin: "30rem" });
    const diff = dock({ layout: { view: "diff", split: false } });
    expect(diff.result.current.shown).toBe("diff");
    expect(diff.result.current.dock).toMatchObject({
      fill: true,
      collapsible: true,
      pageProps: { disabled: true, inert: true, "aria-hidden": true },
    });
    expect(both.result.current.dock?.pageProps).toBeUndefined();
    expect(both.result.current.dock?.groupClass).toBeUndefined();
  });

  it("shows the view under Both while the preview is too narrow for it", () => {
    const { result, rerender, props } = dock();
    rerender({ ...props, body: body(700) });
    expect(result.current).toMatchObject({ dock: null, shown: "preview", fits: false });
    rerender({ ...props, body: body(700), layout: { view: "diff", split: true } });
    expect(result.current).toMatchObject({ shown: "diff", fits: false });
    expect(result.current.dock?.fill).toBe(true);
    rerender({ ...props, body: body(1200), layout: { view: "diff", split: true } });
    expect(result.current).toMatchObject({ shown: "both", fits: true });
  });

  it("asks for a compact switch once the preview is under 36rem", () => {
    expect(dock({ body: body(36 * REM) }).result.current.compact).toBe(false);
    expect(dock({ body: body(36 * REM - 1) }).result.current.compact).toBe(true);
    expect(dock({ body: null }).result.current.compact).toBe(false);
  });

  it("shrinks the panel toward its minimum before it gives up Both", () => {
    localStorage.setItem(DOCK_WIDTH_KEY, "400");
    const roomy = dock({ body: body(50 * REM) });
    expect(roomy.result.current).toMatchObject({ shown: "both", dock: { size: 20 * REM } });
    const tight = dock({ body: body(48 * REM) });
    expect(tight.result.current).toMatchObject({ shown: "both", dock: { size: 18 * REM } });
  });

  it("keeps the panel at its remembered width in Both as the preview resizes, down to its minimum", () => {
    const { rerender, props, setLayout, place } = dock();
    place();
    setLayout.mockClear();
    rerender({ ...props, body: body(50 * REM) });
    expect(setLayout).toHaveBeenLastCalledWith({ "pdf-review-dock": 40, "pdf-review-page": 60 });
    rerender({ ...props, body: body(48 * REM) });
    expect(setLayout).toHaveBeenLastCalledWith({ "pdf-review-dock": 37.5, "pdf-review-page": 62.5 });
    rerender({ ...props, body: body(88 * REM) });
    expect(setLayout).toHaveBeenLastCalledWith({ "pdf-review-dock": 25, "pdf-review-page": 75 });
    setLayout.mockClear();
    rerender({ ...props, body: body(1200), layout: { view: "diff", split: false } });
    expect(setLayout).not.toHaveBeenCalled();
    rerender({ ...props, body: body(1200), layout: { view: "diff", split: true } });
    expect(setLayout).toHaveBeenLastCalledWith({
      "pdf-review-dock": expect.closeTo((22 * REM * 100) / 1200, 5),
      "pdf-review-page": expect.closeTo(100 - (22 * REM * 100) / 1200, 5),
    });
  });

  it("keeps the same dock from Diff to Both, so the panel stays mounted at its size", () => {
    const { result, rerender, props } = dock({ layout: { view: "diff", split: false } });
    const size = result.current.dock?.size;
    rerender({ ...props, layout: { view: "diff", split: true } });
    expect(result.current.dock).toMatchObject({ fill: false, size });
  });

  it("puts the panel at its remembered width once it appears, whatever width the layout kept from before", () => {
    localStorage.setItem(DOCK_WIDTH_KEY, "300");
    const { place, setLayout, onHide } = dock();
    place();
    expect(setLayout).toHaveBeenCalledWith({ "pdf-review-dock": 25, "pdf-review-page": 75 });
    setLayout.mockClear();
    place();
    expect(setLayout).not.toHaveBeenCalled();
    expect(onHide).not.toHaveBeenCalled();
  });

  it("waits for a layout with the panel in it before it places the panel", () => {
    const { result, setLayout, place } = dock();
    act(() => result.current.dock?.onLayout({ "pdf-review-page": 100 }, LAYOUT_ONLY));
    expect(setLayout).not.toHaveBeenCalled();
    place();
    expect(setLayout).toHaveBeenCalledOnce();
  });

  it("places nothing while the review's strings load, though Both is the choice", () => {
    const { rerender, props, setLayout } = dock({ ready: false });
    rerender({ ...props, body: body(50 * REM) });
    expect(setLayout).not.toHaveBeenCalled();
  });

  it("never lays out two panels while the group holds only the page", () => {
    const { getLayout, setLayout, place, rerender, props } = dock();
    getLayout.mockReturnValue({ "pdf-review-page": 100 } as never);
    place();
    rerender({ ...props, body: body(50 * REM) });
    expect(setLayout).not.toHaveBeenCalled();
  });

  it("places nothing in a preview it can't measure", () => {
    const { setLayout, place } = dock({ body: null });
    place();
    expect(setLayout).not.toHaveBeenCalled();
  });

  it("ignores layouts the person didn't make", () => {
    const { result, place, onHide } = dock();
    place();
    act(() => result.current.dock?.onLayout({ "pdf-review-dock": 0, "pdf-review-page": 100 }, LAYOUT_ONLY));
    expect(onHide).not.toHaveBeenCalled();
    act(() => result.current.dock?.onLayout({ "pdf-review-dock": 0, "pdf-review-page": 100 }, USER));
    expect(onHide).toHaveBeenCalledOnce();
  });

  it("keeps the remembered width when only the preview gets narrower", () => {
    vi.useFakeTimers();
    const width = { value: 1300 };
    const group = document.createElement("div");
    Object.defineProperties(group, { clientWidth: { get: () => width.value }, clientHeight: { value: 800 } });
    const { result, rerender, props, onResized, place } = dock({ body: group });
    place();
    expect(result.current.dock?.size).toBe(22 * REM);
    width.value = 900;
    act(() => result.current.dock?.onLayout({ "pdf-review-dock": 39.1, "pdf-review-page": 60.9 }, LAYOUT_ONLY));
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    rerender({ ...props, body: body(900) });
    expect(localStorage.getItem(DOCK_WIDTH_KEY)).toBeNull();
    expect(onResized).not.toHaveBeenCalled();
    expect(result.current.shown).toBe("both");
  });

  it("measures the preview when the person resizes, not a size from an earlier frame", () => {
    vi.useFakeTimers();
    const width = { value: 1300 };
    const group = document.createElement("div");
    Object.defineProperties(group, { clientWidth: { get: () => width.value }, clientHeight: { value: 800 } });
    const { result, place } = dock({ body: group });
    place();
    width.value = 1000;
    act(() => result.current.dock?.onLayout({ "pdf-review-dock": 30, "pdf-review-page": 70 }, USER));
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(localStorage.getItem(DOCK_WIDTH_KEY)).toBe("300");
  });

  it("keeps the same view while the preview resizes, so the preview doesn't render again", () => {
    const { result, rerender, props } = dock();
    const before = result.current.dock;
    rerender({ ...props, body: body(1250, 700) });
    expect(result.current.dock).toBe(before);
  });

  it("remembers a width set with the keyboard", () => {
    vi.useFakeTimers();
    const groupRef = createRef<GroupImperativeHandle>() as { current: GroupImperativeHandle | null };
    const hook = dock({ groupRef });
    groupRef.current = {
      getLayout: () => ({ "pdf-review-dock": 30, "pdf-review-page": 70 }),
      setLayout: (layout: Layout) => {
        hook.result.current.dock?.onLayout(layout, LAYOUT_ONLY);
        return layout;
      },
    } as unknown as GroupImperativeHandle;
    hook.place();
    const row = document.createElement("div");
    const panel = (id: string) => {
      const element = document.createElement("div");
      element.id = id;
      element.dataset.panel = "";
      return element;
    };
    const separator = document.createElement("div");
    separator.setAttribute("aria-orientation", "vertical");
    row.append(panel("pdf-review-dock"), separator, panel("pdf-review-page"));
    const event = { key: "ArrowRight", shiftKey: false, defaultPrevented: false, currentTarget: separator, preventDefault: vi.fn() };
    act(() => hook.result.current.dock?.onSeparatorKey(event as unknown as KeyboardEvent<HTMLElement>));
    expect(event.preventDefault).toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(localStorage.getItem(DOCK_WIDTH_KEY)).toBe("480");
    expect(hook.onResized).toHaveBeenCalledOnce();
  });

  it("hides when the separator collapses it, and remembers a new width a moment after a resize", () => {
    vi.useFakeTimers();
    const { result, onHide, onResized, place } = dock();
    place();
    act(() => result.current.dock?.onLayout({ "pdf-review-dock": 29.3, "pdf-review-page": 70.7 }, USER));
    act(() => result.current.dock?.onLayout({ "pdf-review-dock": 30, "pdf-review-page": 70 }, USER));
    expect(localStorage.getItem(DOCK_WIDTH_KEY)).toBeNull();
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(localStorage.getItem(DOCK_WIDTH_KEY)).toBe("360");
    expect(onResized).toHaveBeenCalledOnce();
    act(() => result.current.dock?.onLayout({ "pdf-review-dock": 0, "pdf-review-page": 100 }, USER));
    expect(onHide).toHaveBeenCalledOnce();
  });

  it("restores the remembered width", () => {
    localStorage.setItem(DOCK_WIDTH_KEY, "400");
    expect(dock().result.current.dock?.size).toBe(400);
  });

  it("stays in view in Zen: beside the page when wide, filling the preview when narrow, and never collapsed", () => {
    const wide = dock({ zen: true, layout: { view: "preview", split: false } });
    expect(wide.result.current).toMatchObject({ shown: "both", dock: { fill: false, collapsible: false } });
    wide.place();
    act(() => wide.result.current.dock?.onLayout({ "pdf-review-dock": 0, "pdf-review-page": 100 }, USER));
    expect(wide.onHide).not.toHaveBeenCalled();
    const narrow = dock({ zen: true, layout: { view: "preview", split: false }, body: body(600) });
    expect(narrow.result.current).toMatchObject({ shown: "diff", dock: { fill: true } });
  });

  it("saves nothing for a layout it can't measure, and drops a save that is still pending when it goes away", () => {
    vi.useFakeTimers();
    const unmeasured = dock({ body: null });
    unmeasured.place();
    act(() => unmeasured.result.current.dock?.onLayout({ "pdf-review-dock": 30, "pdf-review-page": 70 }, USER));
    const measured = dock();
    measured.place();
    act(() => measured.result.current.dock?.onLayout({ "pdf-review-page": 100 }, USER));
    act(() => measured.result.current.dock?.onLayout({ "pdf-review-dock": 30, "pdf-review-page": 70 }, USER));
    measured.unmount();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(localStorage.getItem(DOCK_WIDTH_KEY)).toBeNull();
    expect(unmeasured.onResized).not.toHaveBeenCalled();
    expect(measured.onResized).not.toHaveBeenCalled();
    expect(measured.onHide).not.toHaveBeenCalled();
  });

  it("uses the default width when storage is blocked, and still settles a resize", () => {
    vi.useFakeTimers();
    const read = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    try {
      const { result, onResized, place } = dock();
      expect(result.current.dock?.size).toBe(22 * REM);
      place();
      act(() => result.current.dock?.onLayout({ "pdf-review-dock": 30, "pdf-review-page": 70 }, USER));
      act(() => {
        vi.advanceTimersByTime(250);
      });
      expect(write).toHaveBeenCalledWith(DOCK_WIDTH_KEY, "360");
      expect(onResized).toHaveBeenCalledOnce();
    } finally {
      read.mockRestore();
      write.mockRestore();
    }
  });

  it("follows the preview as it resizes, a frame after the change", async () => {
    const watching: { callback: () => void; targets: Element[] }[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        private readonly watch: { callback: () => void; targets: Element[] };
        constructor(callback: () => void) {
          this.watch = { callback, targets: [] };
          watching.push(this.watch);
        }
        observe(target: Element) {
          this.watch.targets.push(target);
        }
        disconnect() {
          this.watch.targets = [];
        }
      },
    );
    const width = { value: 1200 };
    const group = document.createElement("div");
    Object.defineProperties(group, { clientWidth: { get: () => width.value }, clientHeight: { value: 800 } });
    const resized = () =>
      act(() => {
        for (const watch of watching) if (watch.targets.includes(group)) watch.callback();
      });
    const { result } = dock({ body: group });
    const before = result.current.dock;
    expect(result.current.shown).toBe("both");
    resized();
    await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    expect(result.current.dock).toBe(before);
    width.value = 700;
    resized();
    await waitFor(() => expect(result.current.shown).toBe("preview"));
    expect(result.current.dock).toBeNull();
  });

  it("measures the preview once where it can't watch it resize", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    expect(dock({ body: body(700) }).result.current).toMatchObject({ shown: "preview", fits: false });
  });
});

describe("useElementSize", () => {
  it("measures an element once it is attached", () => {
    const { result } = renderHook(() => useElementSize<HTMLDivElement>());
    expect(result.current[1]).toEqual({ width: 0, height: 0 });
    act(() => result.current[0](body(640, 480)));
    expect(result.current[1]).toEqual({ width: 640, height: 480 });
  });
});
