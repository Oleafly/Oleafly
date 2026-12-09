// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import type { AvailableToolGroup } from "@/lib/ai-tool-availability";
import { useAiToolSettingsStore } from "@/store/ai-tool-settings";
import { AiToolsDialog } from "./AiToolsDialog";

const GROUPS: AvailableToolGroup[] = [
  {
    id: "project",
    kind: "project",
    tools: [
      { name: "read_file", description: "Ignored in favour of the app's own wording" },
      { name: "outline_tool", description: "Summarize the outline\nwith every heading" },
    ],
  },
  {
    id: "mcp:papers",
    kind: "mcp",
    server: "Papers",
    tools: [{ name: "search_papers", description: "  Search the connected papers server  " }],
  },
  { id: "skills", kind: "skills", tools: [{ name: "load_skill", description: "Load the skill from the server" }] },
  { id: "figure", kind: "figure", tools: [{ name: "preview_figure", description: "" }] },
];

function count(enabled: number, total: number) {
  return enAi.tools.enabledCount.replace("{{enabled}}", String(enabled)).replace("{{total}}", String(total));
}

function toolSwitch(name: string) {
  return screen.getByRole("switch", { name: enAi.tools.enableTool.replace("{{name}}", name) });
}

beforeEach(() => {
  localStorage.clear();
  useAiToolSettingsStore.setState({ enabledByName: {} });
});

afterEach(cleanup);

describe("AiToolsDialog", () => {
  it("lists every tool under its source, in the app's wording for project tools", () => {
    render(<AiToolsDialog open onOpenChange={vi.fn()} groups={GROUPS} />);

    const dialog = screen.getByRole("dialog", { name: enAi.tools.managerHeading });
    expect(dialog).toBe(screen.getByTestId("ai-tools-dialog"));
    expect(within(dialog).getByText(count(5, 5))).toHaveAttribute("aria-live", "polite");
    expect(
      within(dialog)
        .getAllByRole("region")
        .map((section) => section.getAttribute("aria-label")),
    ).toEqual([enAi.tools.sourceGroups.project, "MCP Papers", enAi.tools.sourceGroups.skills, enAi.tools.sourceGroups.figure]);

    const project = within(dialog).getByRole("region", { name: enAi.tools.sourceGroups.project });
    expect(within(project).getByText(enAi.tools.catalog.readFile)).toBeVisible();
    expect(within(project).queryByText(/Ignored/)).toBeNull();
    expect(within(project).getByText("Summarize the outline")).toBeVisible();
    expect(within(project).queryByText(/every heading/)).toBeNull();
    const papers = within(dialog).getByRole("region", { name: "MCP Papers" });
    expect(within(papers).getByText("Papers")).toBeVisible();
    expect(within(papers).getByText("Search the connected papers server")).toBeVisible();
    expect(within(dialog).getByText("Load the skill from the server")).toBeVisible();
    const figure = within(dialog).getByRole("region", { name: enAi.tools.sourceGroups.figure });
    expect(within(figure).getByText(enAi.tools.noDescription)).toBeVisible();
    expect(screen.getAllByRole("switch")).toHaveLength(5);
    expect(toolSwitch("search_papers")).toBeChecked();
  });

  it("remembers each switch and turns every listed tool off or on at once", async () => {
    const user = userEvent.setup();
    useAiToolSettingsStore.getState().setToolEnabled("unlisted_tool", false);
    render(<AiToolsDialog open onOpenChange={vi.fn()} groups={GROUPS} />);
    const enableAll = screen.getByRole("button", { name: enAi.tools.enableAll });
    const disableAll = screen.getByRole("button", { name: enAi.tools.disableAll });
    expect(enableAll).toBeDisabled();

    await user.click(toolSwitch("read_file"));
    expect(toolSwitch("read_file")).not.toBeChecked();
    expect(screen.getByText(count(4, 5))).toBeVisible();
    expect(useAiToolSettingsStore.getState().enabledByName.read_file).toBe(false);
    expect(enableAll).toBeEnabled();

    await user.click(disableAll);
    for (const toggle of screen.getAllByRole("switch")) expect(toggle).not.toBeChecked();
    expect(screen.getByText(count(0, 5))).toBeVisible();
    expect(disableAll).toBeDisabled();

    await user.click(enableAll);
    for (const toggle of screen.getAllByRole("switch")) expect(toggle).toBeChecked();
    expect(useAiToolSettingsStore.getState().enabledByName.unlisted_tool).toBe(false);
  });

  it("says when nothing is available and offers neither bulk action", () => {
    render(<AiToolsDialog open onOpenChange={vi.fn()} groups={[]} />);

    expect(screen.getByText(enAi.tools.emptyContext)).toBeVisible();
    expect(screen.getByText(count(0, 0))).toBeVisible();
    expect(screen.getByRole("button", { name: enAi.tools.enableAll })).toBeDisabled();
    expect(screen.getByRole("button", { name: enAi.tools.disableAll })).toBeDisabled();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("closes from its close button and from Escape", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<AiToolsDialog open onOpenChange={onOpenChange} groups={GROUPS} />);

    const close = within(screen.getByRole("dialog")).getByRole("button", { name: enCommon.actions.close });
    await user.click(close);
    expect(onOpenChange).toHaveBeenLastCalledWith(false);

    onOpenChange.mockClear();
    await user.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("asks for fresh tools each time it opens, through the latest callback", () => {
    const first = vi.fn();
    const { rerender } = render(<AiToolsDialog open={false} onOpenChange={vi.fn()} groups={GROUPS} onOpen={first} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(first).not.toHaveBeenCalled();

    rerender(<AiToolsDialog open onOpenChange={vi.fn()} groups={GROUPS} onOpen={first} />);
    expect(first).toHaveBeenCalledOnce();

    const second = vi.fn();
    rerender(<AiToolsDialog open onOpenChange={vi.fn()} groups={GROUPS} onOpen={second} />);
    expect(second).not.toHaveBeenCalled();

    rerender(<AiToolsDialog open={false} onOpenChange={vi.fn()} groups={GROUPS} onOpen={second} />);
    rerender(<AiToolsDialog open onOpenChange={vi.fn()} groups={GROUPS} onOpen={second} />);
    expect(second).toHaveBeenCalledOnce();
    expect(first).toHaveBeenCalledOnce();

    rerender(<AiToolsDialog open={false} onOpenChange={vi.fn()} groups={GROUPS} />);
    rerender(<AiToolsDialog open onOpenChange={vi.fn()} groups={GROUPS} />);
    expect(screen.getByRole("dialog")).toBeVisible();
  });
});
