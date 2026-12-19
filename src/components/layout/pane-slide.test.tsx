// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { KeptAliveSlot } from "./KeptAliveSlot";
import { LeavingPaneView, usePaneSlide } from "./pane-slide";

interface FakeAnimation {
  element: Element;
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
  cancel: Mock<() => void>;
  finish: () => void;
}

const SIDEBAR = "sidebar";
const PANELS = ["editor", "preview"] as const;
const host = document.createElement("div");
host.textContent = "Files";
const animations: FakeAnimation[] = [];
let sizes: Record<string, number> = {};

function animate(this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions): Animation {
  let finish = () => {};
  let abort = () => {};
  const finished = new Promise<void>((resolve, reject) => {
    finish = resolve;
    abort = () => reject(new DOMException("The animation was cancelled.", "AbortError"));
  });
  finished.catch(() => {});
  const animation: FakeAnimation = { element: this, keyframes, options, cancel: vi.fn(abort), finish };
  animations.push(animation);
  return { cancel: animation.cancel, finished } as unknown as Animation;
}

function animationOf(id: string): FakeAnimation {
  const found = animations.find((animation) => animation.element.id === id);
  if (!found) throw new Error(`no animation on ${id}`);
  return found;
}

function Group({
  held,
  row = true,
  atStart = true,
  panels = PANELS,
}: Readonly<{ held: boolean; row?: boolean; atStart?: boolean; panels?: readonly string[] }>) {
  const shown = held ? (atStart ? [SIDEBAR, ...panels] : [...panels, SIDEBAR]) : [...panels];
  const { groupRef, opening, leaving } = usePaneSlide({ row, shown });
  const copies = leaving.map((pane) => (
    <LeavingPaneView key={pane.id} row={row} size={pane.size} atStart={pane.next !== null && pane.next === shown[0]} host={host} />
  ));
  const sidebar = held ? (
    <div id={SIDEBAR} data-panel>
      <KeptAliveSlot host={host} />
    </div>
  ) : null;
  return (
    <div ref={groupRef} data-testid="group" data-opening={opening.has(SIDEBAR) ? "" : undefined}>
      {atStart ? sidebar : null}
      {atStart ? copies : null}
      {panels.map((id) => (
        <div key={id} id={id} data-panel />
      ))}
      {atStart ? null : sidebar}
      {atStart ? null : copies}
    </div>
  );
}

function Panes({ shown }: Readonly<{ shown: readonly string[] }>) {
  const { groupRef, opening, leaving } = usePaneSlide({ row: true, shown });
  return (
    <div ref={groupRef} data-testid="group">
      {shown.map((id) => (
        <div key={id} id={id} data-panel data-opening={opening.get(id)} />
      ))}
      {leaving.map((pane) => (
        <span key={pane.id} data-leaving={pane.id} data-size={pane.size} data-next={pane.next ?? ""} />
      ))}
    </div>
  );
}

function leavingCopy(): HTMLElement | null {
  return screen.getByTestId("group").querySelector<HTMLElement>(':scope > [aria-hidden="true"]');
}

beforeEach(() => {
  animations.length = 0;
  sizes = { sidebar: 200, editor: 600, preview: 400 };
  Element.prototype.animate = animate as unknown as Element["animate"];
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const size = sizes[this.id] ?? 0;
    return { width: size, height: size } as DOMRect;
  });
});

afterEach(() => {
  Reflect.deleteProperty(Element.prototype, "animate");
  Reflect.deleteProperty(window, "matchMedia");
  vi.restoreAllMocks();
});

describe("usePaneSlide", () => {
  it("slides the other panels over from their old sizes while the sidebar opens", async () => {
    const view = render(<Group held={false} />);
    expect(animations).toHaveLength(0);
    view.rerender(<Group held />);
    expect(screen.getByTestId("group")).toHaveAttribute("data-opening");
    expect(animations.map(({ element, keyframes }) => [element.id, keyframes])).toEqual([
      [SIDEBAR, [{ flexGrow: 0, offset: 0 }]],
      ["editor", [{ flexGrow: 60, offset: 0 }]],
      ["preview", [{ flexGrow: 40, offset: 0 }]],
    ]);
    expect(animationOf("editor").options).toMatchObject({ duration: 240 });
    await act(async () => animationOf("preview").finish());
    expect(screen.getByTestId("group")).not.toHaveAttribute("data-opening");
    expect(leavingCopy()).toBeNull();
  });

  it("keeps a sliding copy of a closing sidebar on screen until the slide ends", async () => {
    const view = render(<Group held />);
    view.rerender(<Group held={false} />);
    expect(screen.getByTestId("group")).not.toHaveAttribute("data-opening");
    const leaving = leavingCopy();
    expect(leaving).toHaveStyle({ width: "200px" });
    expect(leaving).toHaveClass("justify-end");
    expect(leaving).not.toHaveClass("flex-col");
    expect(leaving).toContainElement(host);
    const shrink = animations.find((animation) => animation.element === leaving);
    expect(shrink?.keyframes).toEqual([{ width: "200px" }, { width: "0px" }]);
    expect(shrink?.options).toMatchObject({ fill: "forwards" });
    expect(animationOf("editor").keyframes).toEqual([{ flexGrow: 60, offset: 0 }]);
    await act(async () => animationOf("preview").finish());
    expect(leavingCopy()).toBeNull();
    expect(shrink?.cancel).toHaveBeenCalledTimes(1);
  });

  it("slides a sidebar that closes downwards in a column by its height", () => {
    const view = render(<Group held row={false} atStart={false} />);
    view.rerender(<Group held={false} row={false} atStart={false} />);
    const leaving = leavingCopy();
    expect(leaving).toHaveStyle({ height: "200px" });
    expect(leaving).toHaveClass("flex-col");
    expect(leaving).not.toHaveClass("justify-end");
    expect(animations.find((animation) => animation.element === leaving)?.keyframes).toEqual([
      { height: "200px" },
      { height: "0px" },
    ]);
  });

  it("stops a running slide and starts the next one when the sidebar is toggled again", async () => {
    const view = render(<Group held={false} />);
    view.rerender(<Group held />);
    const opening = [...animations];
    view.rerender(<Group held={false} />);
    for (const animation of opening) expect(animation.cancel).toHaveBeenCalledTimes(1);
    await act(async () => {});
    expect(leavingCopy()).toHaveStyle({ width: "200px" });
    expect(screen.getByTestId("group")).not.toHaveAttribute("data-opening");
  });

  it("drops the sliding copy at once when the sidebar is shown again before the slide ends", () => {
    const view = render(<Group held />);
    view.rerender(<Group held={false} />);
    const closing = [...animations];
    expect(leavingCopy()).toContainElement(host);
    view.rerender(<Group held />);
    expect(leavingCopy()).toBeNull();
    expect(document.getElementById(SIDEBAR)).toContainElement(host);
    expect(screen.getByTestId("group")).toHaveAttribute("data-opening");
    for (const animation of closing) expect(animation.cancel).toHaveBeenCalledTimes(1);
  });

  it("stops the slide when the panels go away", () => {
    const view = render(<Group held={false} />);
    view.rerender(<Group held />);
    view.unmount();
    for (const animation of animations) expect(animation.cancel).toHaveBeenCalled();
  });

  it.each([
    [
      "motion is reduced",
      () => {
        window.matchMedia = vi.fn((query: string) => ({ matches: query.includes("reduce") }) as MediaQueryList);
      },
    ],
    ["the browser can't animate", () => Reflect.deleteProperty(Element.prototype, "animate")],
    [
      "the panels had no size",
      () => {
        sizes = {};
      },
    ],
  ])("closes the sidebar at once when %s", (_reason, arrange) => {
    arrange();
    const view = render(<Group held />);
    view.rerender(<Group held={false} />);
    expect(animations).toHaveLength(0);
    expect(leavingCopy()).toBeNull();
    expect(screen.getByTestId("group")).not.toHaveAttribute("data-opening");
  });

  it("slides one pane in and another out in the same step, and holds the new one at its final size", () => {
    sizes = { editor: 600, preview: 400, assistant: 300 };
    const view = render(<Panes shown={["editor", "preview"]} />);
    view.rerender(<Panes shown={["editor", "assistant"]} />);
    expect(animations.map(({ element, keyframes }) => [element.id, keyframes])).toEqual([
      ["editor", [{ flexGrow: 100, offset: 0 }]],
      ["assistant", [{ flexGrow: 0, offset: 0 }]],
    ]);
    expect(document.getElementById("assistant")).toHaveAttribute("data-opening", "300");
    const leaving = screen.getByTestId("group").querySelector("[data-leaving]");
    expect(leaving).toHaveAttribute("data-leaving", "preview");
    expect(leaving).toHaveAttribute("data-size", "400");
    expect(leaving).toHaveAttribute("data-next", "");
  });

  it("closes the sidebar at once when none of the measured panels is left", () => {
    const view = render(<Group held panels={["editor"]} />);
    view.rerender(<Group held={false} panels={["notes"]} />);
    expect(animations).toHaveLength(0);
    expect(leavingCopy()).toBeNull();
  });
});
