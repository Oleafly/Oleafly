// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import enWorkspace from "@/i18n/locales/en/workspace.json" with { type: "json" };
import { TerminalLinkTooltip, type TerminalLinkTip } from "./TerminalLinkTooltip";

const BOX = { width: 200, height: 40 };

function tip(overrides: Partial<TerminalLinkTip> = {}): TerminalLinkTip {
  return { label: "chapters/intro.tex:12", kind: "file", x: 100, y: 100, plain: true, ...overrides };
}

function placement() {
  const bubble = screen.getByRole("tooltip");
  return { top: bubble.style.top, left: bubble.style.left };
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ x: 0, y: 0, ...BOX }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("TerminalLinkTooltip", () => {
  it("opens below and right of the pointer while it fits", () => {
    render(<TerminalLinkTooltip tip={tip()} />);
    expect(placement()).toEqual({ top: "114px", left: "114px" });
    expect(screen.getByRole("tooltip")).not.toHaveClass("opacity-0");
  });

  it("opens above the pointer near the bottom of the window", () => {
    render(<TerminalLinkTooltip tip={tip({ y: window.innerHeight - 20 })} />);
    expect(placement().top).toBe(`${window.innerHeight - 20 - 14 - BOX.height}px`);
  });

  it("stays inside the window's right and top edges", () => {
    render(<TerminalLinkTooltip tip={tip({ x: window.innerWidth - 10, y: -50 })} />);
    expect(placement()).toEqual({ top: "8px", left: `${window.innerWidth - BOX.width - 8}px` });
  });

  it("follows the pointer to a new link", () => {
    const view = render(<TerminalLinkTooltip tip={tip()} />);
    view.rerender(<TerminalLinkTooltip tip={tip({ label: "main.tex", x: 300, y: 200 })} />);
    expect(screen.getByRole("tooltip")).toHaveTextContent("main.tex");
    expect(placement()).toEqual({ top: "214px", left: "314px" });
  });

  it("names a plain click, or the modifier click, for files and web links", () => {
    const view = render(<TerminalLinkTooltip tip={tip()} />);
    expect(screen.getByRole("tooltip")).toHaveTextContent(enWorkspace.terminal.links.clickToOpen);

    view.rerender(<TerminalLinkTooltip tip={tip({ kind: "url", label: "https://typst.app/docs" })} />);
    expect(screen.getByRole("tooltip")).toHaveTextContent(enWorkspace.terminal.links.clickToOpenInBrowser);

    view.rerender(<TerminalLinkTooltip tip={tip({ plain: false })} />);
    expect(screen.getByRole("tooltip")).toHaveTextContent(/(⌘|Ctrl)-click to open$/);

    view.rerender(<TerminalLinkTooltip tip={tip({ kind: "url", plain: false })} />);
    expect(screen.getByRole("tooltip")).toHaveTextContent(/(⌘|Ctrl)-click to open in your browser$/);
  });
});
