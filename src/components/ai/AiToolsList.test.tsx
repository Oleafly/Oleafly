// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ToolRisk } from "@oleafly/ai-tools";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import {
  AI_TOOLS,
  AI_TOOL_GROUPS,
  AiToolsGrid,
  aiToolGroupLabel,
  approvalLabel,
} from "./AiToolsList";

const RISKS: ToolRisk[] = ["read", "write", "shell", "network"];

describe("AI tool catalog", () => {
  it("resolves a description for every tool and a note where one is declared", () => {
    expect(AI_TOOLS.length).toBeGreaterThan(0);
    for (const tool of AI_TOOLS) {
      expect(tool.desc()).toBeTruthy();
      expect(AI_TOOL_GROUPS).toContain(tool.group);
      if (tool.note) expect(tool.note()).toBeTruthy();
    }
  });

  it("marks the figure preview and insert tools for LaTeX and Typst, and load_image for any project", () => {
    const note = (name: string) => AI_TOOLS.find((tool) => tool.name === name)?.note?.();
    expect(note("preview_figure")).toBe(enAi.tools.notes.latexAndTypstOnly);
    expect(note("insert_figure")).toBe(enAi.tools.notes.latexAndTypstOnly);
    expect(note("load_image")).toBeUndefined();
  });

  it("names every group", () => {
    const labels = AI_TOOL_GROUPS.map(aiToolGroupLabel);
    expect(labels).toEqual([
      enAi.tools.groups.files,
      enAi.tools.groups.buildAndPdf,
      enAi.tools.groups.research,
      enAi.tools.groups.figures,
      enAi.tools.groups.planAndMemory,
      enAi.tools.groups.skills,
      enAi.tools.groups.agents,
      enAi.tools.groups.system,
    ]);
  });

  it("names an approval rule for every risk level", () => {
    expect(RISKS.map(approvalLabel)).toEqual([
      enAi.tools.approval.never,
      enAi.tools.approval.unlessAllowed,
      enAi.tools.approval.everyTime,
      enAi.tools.approval.askModeOnly,
    ]);
  });
});

describe("AiToolsGrid", () => {
  it("lists every tool name and description in one column", () => {
    const { container } = render(<AiToolsGrid columns={1} className="test-grid" />);

    const grid = container.firstElementChild;
    expect(grid).toHaveClass("test-grid", "grid-cols-1");
    for (const tool of AI_TOOLS) {
      expect(screen.getByText(tool.name)).toBeInTheDocument();
    }
  });

  it("defaults to a two column layout", () => {
    const { container } = render(<AiToolsGrid />);

    expect(container.firstElementChild).toHaveClass("sm:grid-cols-2");
  });
});
