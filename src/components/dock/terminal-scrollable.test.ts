// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { markScrollable } from "./terminal-scrollbar";

function fakeTerminal() {
  let render = () => {};
  const dispose = vi.fn();
  const buffer = { active: { baseY: 0 } };
  return {
    dispose,
    paint: (linesAbove: number) => {
      buffer.active.baseY = linesAbove;
      render();
    },
    terminal: {
      buffer,
      onRender: (listener: () => void) => {
        render = listener;
        return { dispose };
      },
    } as unknown as Parameters<typeof markScrollable>[0],
  };
}

describe("markScrollable", () => {
  it("marks the terminal while there are lines above the screen", () => {
    const host = document.createElement("div");
    host.setAttribute("data-terminal-scrollable", "");
    const { terminal, paint, dispose } = fakeTerminal();

    const mark = markScrollable(terminal, host);
    expect(host).not.toHaveAttribute("data-terminal-scrollable");
    paint(12);
    expect(host).toHaveAttribute("data-terminal-scrollable");
    paint(0);
    expect(host).not.toHaveAttribute("data-terminal-scrollable");

    mark.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  });
});
