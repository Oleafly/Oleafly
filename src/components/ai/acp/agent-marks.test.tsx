// @vitest-environment jsdom

import { act, render } from "@testing-library/react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { AgentLogo } from "./AgentLogo";
import { AGENT_MARKS, AGENT_MARK_IDS } from "./agent-marks";

async function loadedMark(container: HTMLElement, id: string): Promise<SVGSVGElement> {
  await act(() => vi.dynamicImportSettled());
  const svg = container.querySelector("svg");
  if (!svg) throw new Error(`The ${id} mark drew no svg after the marks loaded.`);
  return svg;
}

describe("agent marks", () => {
  it("holds the mark's size with a placeholder until the marks load", async () => {
    vi.resetModules();
    const { AgentLogo: FreshLogo } = await import("./AgentLogo");
    const { container } = render(<FreshLogo agentId="claude" size={20} />);
    const placeholder = container.firstElementChild as HTMLElement;
    expect(container.querySelector("svg")).toBeNull();
    expect(placeholder.style.width).toBe("20px");
    expect(placeholder.style.height).toBe("20px");
    const svg = await loadedMark(container, "claude");
    expect(svg.getAttribute("width")).toBe("20");
    expect(svg.getAttribute("height")).toBe("20");
    expect(container.childElementCount).toBe(1);
    expect(placeholder.isConnected).toBe(false);
  });

  it("names the agent whose mark draws no svg once the marks load", async () => {
    vi.resetModules();
    vi.doMock("./agent-marks", () => ({ AgentMark: () => null }));
    onTestFinished(() => {
      vi.doUnmock("./agent-marks");
    });
    const { AgentLogo: BlankLogo } = await import("./AgentLogo");
    const { container } = render(<BlankLogo agentId="kimi" size={20} />);
    await expect(loadedMark(container, "kimi")).rejects.toThrow("The kimi mark drew no svg after the marks loaded.");
    expect(container.childElementCount).toBe(0);
  });

  it("covers every agent in the roster with a labelled, self-scaling mark", async () => {
    expect(AGENT_MARK_IDS).toEqual(
      expect.arrayContaining([
        "claude",
        "codex",
        "opencode",
        "gemini",
        "openclaw",
        "cline",
        "hermes",
        "codebuddy",
        "kimi",
        "pi",
        "grok",
        "cursor",
        "deepseek",
        "qoder",
        "antigravity",
        "copilot",
      ]),
    );
    for (const id of AGENT_MARK_IDS) {
      const { container, unmount } = render(<AgentLogo agentId={id} size={20} />);
      const svg = await loadedMark(container, id);
      expect(svg.getAttribute("width"), id).toBe("20");
      expect(svg.getAttribute("aria-label")?.length, id).toBeGreaterThan(1);
      unmount();
    }
  });

  it("keeps gradient ids unique so two marks on one page do not collide", async () => {
    const { container } = render(
      <>
        <AgentLogo agentId="codex" size={16} />
        <AgentLogo agentId="codex" size={16} />
      </>,
    );
    await loadedMark(container, "codex");
    const ids = [...container.querySelectorAll("linearGradient")].map((node) => node.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });

  it("falls back to a generic mark for an unknown agent", async () => {
    const { container } = render(<AgentLogo agentId="not-a-real-agent" size={14} />);
    const svg = await loadedMark(container, "not-a-real-agent");
    expect(svg.style.width).toBe("14px");
    expect(AGENT_MARKS["not-a-real-agent"]).toBeUndefined();
  });

  it("uses the supplied title when one is given", async () => {
    const { container } = render(<AgentLogo agentId="pi" size={18} title={"Pi coding agent"} />);
    expect((await loadedMark(container, "pi")).getAttribute("aria-label")).toBe("Pi coding agent");
  });
});
