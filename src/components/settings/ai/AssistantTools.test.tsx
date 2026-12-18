// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AI_TOOL_GROUPS, AI_TOOLS, aiToolGroupLabel } from "@/components/ai/AiToolsList";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };
import { useAiToolSettingsStore } from "@/store/ai-tool-settings";
import { AssistantTools } from "./AssistantTools";

const servers = vi.hoisted(() => ({
  list: [] as { name: string; tools: { name: string; description: string | null }[] }[],
}));

vi.mock("@/lib/mcp-agent-tools", () => ({ useMcpAgentTools: () => ({ data: servers.list }) }));

const copy = enSettings.ai.tools.assistant;
const TOTAL = AI_TOOLS.length;

function counted(enabled: number, total: number): string {
  return enAi.tools.enabledCount.replace("{{enabled}}", String(enabled)).replace("{{total}}", String(total));
}

function group(name: string): HTMLElement {
  return screen.getByTestId(`assistant-tools-${name}`);
}

function open(name: string) {
  fireEvent.click(screen.getByTestId(`assistant-tools-${name}-toggle`));
}

function toolSwitch(name: string): HTMLElement {
  return screen.getByRole("switch", { name: enAi.tools.enableTool.replace("{{name}}", name) });
}

function enableAll(): HTMLElement {
  return screen.getByRole("switch", { name: enAi.tools.enableAll });
}

function enabledMap(): Record<string, boolean> {
  return useAiToolSettingsStore.getState().enabledByName;
}

beforeEach(() => {
  servers.list = [];
  useAiToolSettingsStore.setState({ enabledByName: {} });
});

describe("AssistantTools", () => {
  it("lists every group of the catalogue folded, each with its count and a switch that is on", () => {
    render(<AssistantTools />);

    expect(screen.getByRole("heading", { name: copy.title })).toBeInTheDocument();
    expect(screen.getByText(copy.description)).toBeInTheDocument();
    expect(screen.getByText(counted(TOTAL, TOTAL), { selector: "[aria-live]" })).toBeInTheDocument();
    for (const name of AI_TOOL_GROUPS) {
      const size = AI_TOOLS.filter((tool) => tool.group === name).length;
      const section = group(name);
      expect(within(section).getByRole("heading", { name: aiToolGroupLabel(name) })).toBeInTheDocument();
      expect(within(section).getByText(counted(size, size))).toBeInTheDocument();
      expect(within(section).getByTestId(`assistant-tools-${name}-toggle`)).toHaveAttribute("aria-expanded", "false");
      expect(
        within(section).getByRole("switch", { name: copy.groupSwitch.replace("{{group}}", aiToolGroupLabel(name)) }),
      ).toBeChecked();
    }
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: enAi.tools.enableAll })).toBeNull();
    const all = enableAll();
    expect(all).toBeChecked();
    const row = all.parentElement as HTMLElement;
    expect(within(row).getByRole("searchbox", { name: copy.filter })).toBeInTheDocument();
    expect(within(row).getByText(counted(TOTAL, TOTAL), { selector: "[aria-live]" })).toBeInTheDocument();
  });

  it("turns every tool off and on from the one Enable all switch, which stays on while any tool is on", () => {
    render(<AssistantTools />);
    const offline = () => Object.values(enabledMap()).filter((on) => !on).length;
    open("Build and PDF");

    fireEvent.click(toolSwitch("compile"));
    expect(enabledMap()).toEqual({ compile: false });
    expect(enableAll()).toBeChecked();

    fireEvent.click(enableAll());
    expect(offline()).toBe(TOTAL);
    expect(enableAll()).not.toBeChecked();
    expect(toolSwitch("verify_pdf_pages")).not.toBeChecked();
    expect(screen.getByText(counted(0, TOTAL), { selector: "[aria-live]" })).toBeInTheDocument();

    fireEvent.click(toolSwitch("compile"));
    expect(enableAll()).toBeChecked();
    expect(screen.getByText(counted(1, TOTAL), { selector: "[aria-live]" })).toBeInTheDocument();

    fireEvent.click(enableAll());
    expect(offline()).toBe(TOTAL);
    fireEvent.click(enableAll());
    expect(offline()).toBe(0);
    expect(enableAll()).toBeChecked();
    expect(toolSwitch("verify_pdf_pages")).toBeChecked();
    expect(screen.getByText(counted(TOTAL, TOTAL), { selector: "[aria-live]" })).toBeInTheDocument();
  });

  it("shows a group's tools with what they do, when they ask and their switch, and saves a switch for every project", () => {
    render(<AssistantTools />);
    open("Build and PDF");

    const rows = within(group("Build and PDF")).getAllByRole("listitem");
    expect(rows.map((row) => row.querySelector("code")?.textContent)).toEqual(
      AI_TOOLS.filter((tool) => tool.group === "Build and PDF").map((tool) => tool.name),
    );
    const compile = screen.getByTestId("assistant-tool-compile");
    expect(compile).toHaveTextContent(enAi.tools.catalog.compile);
    expect(compile).toHaveTextContent(enAi.tools.approval.never);
    expect(screen.getByTestId("assistant-tool-verify_pdf_pages")).toHaveTextContent(enAi.tools.notes.pdfCaptureSetting);
    expect(screen.getByTestId("assistant-tool-set_main_doc")).toHaveTextContent(enAi.tools.approval.unlessAllowed);

    fireEvent.click(toolSwitch("verify_pdf_pages"));
    expect(enabledMap()).toEqual({ verify_pdf_pages: false });
    expect(toolSwitch("verify_pdf_pages")).not.toBeChecked();
    expect(within(group("Build and PDF")).getByText(counted(4, 5))).toBeInTheDocument();
    expect(
      within(group("Build and PDF")).getByRole("switch", {
        name: copy.groupSwitch.replace("{{group}}", aiToolGroupLabel("Build and PDF")),
      }),
    ).not.toBeChecked();
    expect(screen.getByText(counted(TOTAL - 1, TOTAL), { selector: "[aria-live]" })).toBeInTheDocument();

    fireEvent.click(toolSwitch("verify_pdf_pages"));
    expect(enabledMap()).toEqual({ verify_pdf_pages: true });
    expect(within(group("Build and PDF")).getByText(counted(5, 5))).toBeInTheDocument();
  });

  it("turns a whole group off and on from the group's own switch without opening it", () => {
    render(<AssistantTools />);
    const agents = AI_TOOLS.filter((tool) => tool.group === "Agents").map((tool) => tool.name);
    const agentsSwitch = () =>
      within(group("Agents")).getByRole("switch", {
        name: copy.groupSwitch.replace("{{group}}", aiToolGroupLabel("Agents")),
      });

    fireEvent.click(agentsSwitch());
    expect(enabledMap()).toEqual(Object.fromEntries(agents.map((name) => [name, false])));
    expect(within(group("Agents")).getByText(counted(0, agents.length))).toBeInTheDocument();
    expect(screen.getByTestId("assistant-tools-Agents-toggle")).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(agentsSwitch());
    expect(enabledMap()).toEqual(Object.fromEntries(agents.map((name) => [name, true])));
    expect(agentsSwitch()).toBeChecked();
  });

  it("adds a group for each MCP server that has tools, and counts them with the rest", () => {
    servers.list = [
      {
        name: "zotero",
        tools: [
          { name: "zotero_search", description: "Search the library.\nMore detail for the model." },
          { name: "zotero_add", description: null },
        ],
      },
      { name: "empty", tools: [] },
    ];
    render(<AssistantTools />);

    expect(screen.getByText(counted(TOTAL + 2, TOTAL + 2), { selector: "[aria-live]" })).toBeInTheDocument();
    expect(screen.queryByTestId("assistant-tools-mcp:empty")).toBeNull();
    const label = enAi.tools.groupHeading.replace("{{label}}", enAi.tools.sourceGroups.mcp).replace("{{server}}", "zotero");
    expect(within(group("mcp:zotero")).getByRole("heading", { name: label })).toBeInTheDocument();

    open("mcp:zotero");
    expect(screen.getByTestId("assistant-tool-zotero_search")).toHaveTextContent("Search the library.");
    expect(screen.getByTestId("assistant-tool-zotero_search")).not.toHaveTextContent("More detail");
    expect(screen.getByTestId("assistant-tool-zotero_add")).toHaveTextContent(enAi.tools.noDescription);

    fireEvent.click(enableAll());
    expect(enabledMap().zotero_add).toBe(false);
    expect(enabledMap().read_file).toBe(false);
    expect(screen.getByText(counted(0, TOTAL + 2), { selector: "[aria-live]" })).toBeInTheDocument();
    expect(enableAll()).not.toBeChecked();

    fireEvent.click(enableAll());
    expect(Object.values(enabledMap()).every(Boolean)).toBe(true);
    expect(enabledMap().zotero_add).toBe(true);
    expect(screen.getByText(counted(TOTAL + 2, TOTAL + 2), { selector: "[aria-live]" })).toBeInTheDocument();
    expect(enableAll()).toBeChecked();
  });

  it("filters by name, description or note, opens the groups that match, and says when nothing does", () => {
    render(<AssistantTools />);
    const filter = screen.getByRole("searchbox", { name: copy.filter });

    fireEvent.change(filter, { target: { value: "  READ_file " } });
    expect(screen.getAllByRole("listitem").map((row) => row.querySelector("code")?.textContent)).toEqual(["read_file"]);
    expect(screen.getByTestId("assistant-tools-Files-toggle")).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByTestId("assistant-tools-Agents")).toBeNull();

    fireEvent.change(filter, { target: { value: "research_root" } });
    expect(screen.getAllByRole("listitem").map((row) => row.querySelector("code")?.textContent)).toEqual([
      "list_research_roots",
      "list_research_root_files",
      "read_research_root_file",
    ]);
    expect(screen.queryByTestId("assistant-tools-Files")).toBeNull();

    fireEvent.change(filter, { target: { value: enAi.tools.notes.pdfCaptureSetting } });
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByTestId("assistant-tool-verify_pdf_pages")).toBeInTheDocument();

    fireEvent.change(filter, { target: { value: "no such tool" } });
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    const nothing = screen.getByTestId("assistant-tools-no-match");
    expect(nothing.tagName).toBe("OUTPUT");
    expect(nothing).toHaveTextContent(copy.noMatch);
    expect(nothing.querySelector('[data-empty-art="tools"]')).not.toBeNull();

    fireEvent.change(filter, { target: { value: "" } });
    expect(screen.queryByTestId("assistant-tools-no-match")).toBeNull();
    expect(screen.getByTestId("assistant-tools-Files-toggle")).toHaveAttribute("aria-expanded", "false");
  });
});
