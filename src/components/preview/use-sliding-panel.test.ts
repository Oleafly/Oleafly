// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import type { GroupImperativeHandle } from "react-resizable-panels";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SLIDE_MS, useSlidingPanel } from "./use-sliding-panel";

const PAGE = "page";
const PANEL = "panel";

function fakeGroup(size: number, registered = true) {
  let layout: Record<string, number> = registered ? { [PAGE]: 100 - size, [PANEL]: size } : { [PAGE]: 100 };
  const setLayout = vi.fn((next: Record<string, number>) => {
    layout = next;
    return next;
  });
  const group = { getLayout: () => layout, setLayout } as unknown as GroupImperativeHandle;
  return { group, setLayout };
}

function mount(shown: boolean) {
  return renderHook(({ open }: { open: boolean }) => useSlidingPanel(open, PAGE, PANEL), {
    initialProps: { open: shown },
  });
}

function finishSlide() {
  act(() => {
    vi.advanceTimersToNextFrame();
  });
  act(() => {
    vi.advanceTimersByTime(SLIDE_MS);
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useSlidingPanel", () => {
  it("slides a reopened panel from nothing back to the size it had", () => {
    const view = mount(false);
    expect(view.result.current.mounted).toBe(false);
    const { group, setLayout } = fakeGroup(30);
    view.result.current.groupRef.current = group;

    view.rerender({ open: true });
    expect(view.result.current.mounted).toBe(true);
    expect(view.result.current.sliding).toBe(true);
    expect(setLayout).toHaveBeenLastCalledWith({ [PAGE]: 100, [PANEL]: 0 });

    finishSlide();
    expect(setLayout).toHaveBeenLastCalledWith({ [PAGE]: 70, [PANEL]: 30 });
    expect(view.result.current.sliding).toBe(false);
  });

  it("slides a closing panel to nothing and only then unmounts it", () => {
    const view = mount(true);
    const { group, setLayout } = fakeGroup(28);
    view.result.current.groupRef.current = group;

    view.rerender({ open: false });
    expect(view.result.current.mounted).toBe(true);
    finishSlide();
    expect(setLayout).toHaveBeenLastCalledWith({ [PAGE]: 100, [PANEL]: 0 });
    expect(view.result.current.mounted).toBe(false);

    view.result.current.groupRef.current = group;
    view.rerender({ open: true });
    finishSlide();
    expect(setLayout).toHaveBeenLastCalledWith({ [PAGE]: 72, [PANEL]: 28 });
  });

  it("waits for the panel to register before it sets a layout that names it", () => {
    const view = mount(true);
    const { group, setLayout } = fakeGroup(30);
    view.result.current.groupRef.current = group;
    view.rerender({ open: false });
    finishSlide();
    expect(view.result.current.mounted).toBe(false);

    const late = fakeGroup(30, false);
    view.result.current.groupRef.current = late.group;
    view.rerender({ open: true });
    expect(late.setLayout).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersToNextFrame();
    });
    expect(late.setLayout).not.toHaveBeenCalled();

    late.group.setLayout({ [PAGE]: 80, [PANEL]: 20 });
    late.setLayout.mockClear();
    act(() => {
      vi.advanceTimersToNextFrame();
    });
    expect(late.setLayout).toHaveBeenCalledWith({ [PAGE]: 100, [PANEL]: 0 });
    finishSlide();
    expect(late.setLayout).toHaveBeenLastCalledWith({ [PAGE]: 70, [PANEL]: 30 });
    expect(setLayout).toHaveBeenCalled();
  });

  it("stays put when there is no open size to slide to", () => {
    const view = mount(false);
    const { group, setLayout } = fakeGroup(0);
    view.result.current.groupRef.current = group;
    view.rerender({ open: true });
    expect(setLayout).not.toHaveBeenCalled();
    expect(view.result.current.sliding).toBe(false);
  });

  it("keeps sliding and collapsed layouts out of the saved size, and remembers a dragged one", () => {
    const view = mount(true);
    const { group, setLayout } = fakeGroup(25);
    view.result.current.groupRef.current = group;
    const { settling } = view.result.current;

    expect(settling({ [PAGE]: 100, [PANEL]: 0 })).toBe(true);
    group.setLayout({ [PAGE]: 60, [PANEL]: 40 });
    expect(settling({ [PAGE]: 60, [PANEL]: 40 })).toBe(false);

    view.rerender({ open: false });
    expect(settling({ [PAGE]: 90, [PANEL]: 10 })).toBe(true);
    finishSlide();
    view.result.current.groupRef.current = group;
    view.rerender({ open: true });
    finishSlide();
    expect(setLayout).toHaveBeenLastCalledWith({ [PAGE]: 60, [PANEL]: 40 });
  });
});
