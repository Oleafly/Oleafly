// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };
import type { AppConfig, ProviderModel } from "@/lib/tauri";
import type { SkillEntry } from "@/lib/skills";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import type {
  AddCustomProviderDialogProps,
  CustomProviderSubmitResult,
} from "./ai/AddCustomProviderDialog";
import type { ProvidersTabProps } from "./ai/ProvidersTab";
import type { AcpAgentsTabProps } from "./ai/AcpAgentsTab";
import { AISection } from "./AISection";
import { DESKTOP_APPS_TARGET } from "./ai-settings-navigation";

const captured = vi.hoisted(() => ({
  providersTab: null as ProvidersTabProps | null,
  dialog: null as AddCustomProviderDialogProps | null,
  agentsTab: [] as AcpAgentsTabProps[],
  instructions: null as null | {
    setSysPrompt: (value: string) => void;
    saveSystemPrompt: () => Promise<void>;
    sysPromptSaved: boolean;
    configLoaded: boolean;
  },
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@/lib/ollama", async (importOriginal) => ({
  ollamaUnreachable: (await importOriginal<typeof import("@/lib/ollama")>()).ollamaUnreachable,
  DEFAULT_OLLAMA_HOST: "http://127.0.0.1:11434",
  listOllamaModels: vi.fn().mockResolvedValue([]),
  ollamaInstalled: vi.fn().mockResolvedValue(false),
  startOllama: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./ai/ProvidersTab", () => ({
  ProvidersTab: (props: ProvidersTabProps) => {
    captured.providersTab = props;
    return <div>{"Provider settings"}</div>;
  },
}));
vi.mock("./ai/ProjectApprovals", () => ({
  ProjectApprovals: () => null,
}));
vi.mock("./ai/ProjectBudget", () => ({
  ProjectBudget: () => null,
}));
vi.mock("./ai/InstructionsTab", () => ({
  InstructionsTab: (props: NonNullable<typeof captured.instructions>) => {
    captured.instructions = props;
    return <div>{"Instruction settings"}</div>;
  },
}));
vi.mock("./ai/PersonasTab", () => ({
  PersonasTab: () => <div>{"Persona settings"}</div>,
}));
vi.mock("./ai/SkillsTab", () => ({
  SkillsTab: () => <div>{"Skill settings"}</div>,
}));
vi.mock("./ai/AcpAgentsTab", () => ({
  AcpAgentsTab: (props: AcpAgentsTabProps) => {
    captured.agentsTab.push(props);
    return <div>{"Agent settings"}</div>;
  },
}));
vi.mock("./ai/DictationTab", () => ({
  DictationTab: () => <div>{"Dictation settings"}</div>,
}));
vi.mock("./ai/ToolsTab", () => ({
  ToolsTab: () => <div>{"Tools model settings"}</div>,
}));
vi.mock("./desktop-apps/DesktopAppsSection", () => ({
  default: () => <div>{"Computer Use settings"}</div>,
}));
vi.mock("./ai/AddCustomProviderDialog", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ai/AddCustomProviderDialog")>()),
  AddCustomProviderDialog: (props: AddCustomProviderDialogProps) => {
    captured.dialog = props;
    return null;
  },
}));

const mockInvoke = vi.mocked(invoke);
let skillsFixture: SkillEntry[] = [];
let configFixture: AppConfig;
let failSkillReset = false;
let budgetFixture: number | null = null;
const noLimits = { max_steps: null, max_output_tokens: null, turn_tokens: null };
let limitsFixture: { max_steps: number | null; max_output_tokens: number | null; turn_tokens: number | null } =
  noLimits;
let listedModels: ProviderModel[] = [];

function providerUpdated(provider: string): string {
  return enSettings.ai.section.messages.providerUpdated.replace("{{provider}}", provider);
}

function lastConfigWrite(): AppConfig {
  const writes = mockInvoke.mock.calls.filter(([command]) => command === "set_config");
  const write = writes[writes.length - 1];
  if (!write) throw new Error("Expected AI settings to be persisted");
  return (write[1] as { config: AppConfig }).config;
}

function configuredAiConfig(): AppConfig {
  return {
    github_token: "",
    github_user: "",
    github_connected: false,
    ai_api_key: "",
    ai_provider: "anthropic",
    ai_model: "claude-sonnet-4-6",
    ai_keys: {
      anthropic: "__stored__",
      ollama: "http://127.0.0.1:11434",
    },
    ai_system_prompt: "Use concise Canadian English.",
    ai_pdf_capture: false,
    ai_provider_models: {
      anthropic: [
        {
          id: "claude-opus-5",
          name: "Claude Opus 5",
          enabled: false,
          source: "builtin",
        },
        {
          id: "claude-haiku-4-5",
          name: "Claude Haiku 4.5",
          enabled: true,
          source: "builtin",
        },
        {
          id: "claude-sonnet-4-6",
          name: "Claude Sonnet 4.6",
          enabled: true,
          source: "builtin",
        },
        {
          id: "claude-retired-test",
          name: "Claude Retired Test",
          enabled: false,
          source: "builtin",
        },
        {
          id: "claude-live-preview",
          name: "Claude Live Preview",
          enabled: false,
          source: "fetched",
        },
      ],
      "local-lab": [
        {
          id: "research-model",
          name: "Research Model",
          enabled: false,
          source: "custom",
        },
      ],
    },
    ai_custom_providers: [
      {
        id: "local-lab",
        name: "Local Lab",
        baseURL: "http://127.0.0.1:9000/v1",
        keyOptional: true,
      },
    ],
    ai_personas: [
      {
        id: "reviewer",
        name: "Reviewer",
        color: "blue",
        prompt: "Review the argument before editing.",
      },
    ],
    ai_starter_personas_seeded: true,
    checkpoints_enabled: true,
    checkpoint_notifications: true,
    git_auto_init: true,
    mcp_enabled: true,
    mcp_port: 6123,
    mcp_read_only: true,
    mcp_approval_policy: "trust",
    mcp_servers: [
      {
        name: "research-notes",
        enabled: true,
        transport: "remote",
        url: "https://mcp.example.test",
        headers: { Authorization: "__stored__" },
      },
    ],
  };
}

function renderSection() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AISection />
    </QueryClientProvider>,
  );
}

function resetHarness() {
  useSettingsStore.setState({ settingsScrollTarget: null, settingsOpen: true, settingsLastTabs: {} });
  useFilesStore.setState({ projectId: null });
  skillsFixture = [];
  configFixture = configuredAiConfig();
  failSkillReset = false;
  budgetFixture = null;
  limitsFixture = noLimits;
  listedModels = [];
  captured.providersTab = null;
  captured.dialog = null;
  captured.agentsTab = [];
  mockInvoke.mockReset().mockImplementation(async (command, args) => {
    if (command === "get_config") {
      return configFixture;
    }
    if (command === "set_config") return undefined;
    if (command === "agent_list_models") return listedModels;
    if (command === "mcp_servers_list") return [];
    if (command === "skills_list") return skillsFixture;
    if (command === "skills_set_enabled") {
      if (failSkillReset) throw new Error("Skill reset failed");
      const skill = skillsFixture.find(
        (entry) => entry.id === (args as { id?: string } | undefined)?.id,
      );
      return skill
        ? {
            ...skill,
            enabled: (args as { enabled?: boolean } | undefined)?.enabled,
          }
        : undefined;
    }
    if (command === "skills_set_project_enabled") {
      const input = args as { id?: string; enabled?: boolean | null } | undefined;
      const skill = skillsFixture.find((entry) => entry.id === input?.id);
      return skill
        ? {
            ...skill,
            projectEnabled: input?.enabled === true,
            projectDisabled: input?.enabled === false,
          }
        : undefined;
    }
    if (command === "budget_get_cmd") return budgetFixture;
    if (command === "budget_set_cmd") return undefined;
    if (command === "agent_limits_get") return limitsFixture;
    if (command === "agent_limits_set") return (args as { limits: typeof noLimits }).limits;
    throw new Error(`Unexpected command: ${command}`);
  });
}

describe("AISection", () => {
  beforeEach(() => {
    resetHarness();
  });

  it("clears per-project skill enablement for the open project on reset", async () => {
    const user = userEvent.setup();
    useFilesStore.setState({ projectId: "proj-1" });
    skillsFixture = [
      {
        id: "peer-review",
        name: "Peer Review",
        description: "Review a manuscript.",
        instructions: "Read it closely.",
        dir: "/skills/peer-review",
        files: [],
        allowedTools: [],
        tier: "user",
        tools: [],
        updateAvailable: false,
        projectEnabled: true,
        source: "user",
        enabled: false,
        removable: true,
        validation: { status: "valid" },
      },
    ];
    renderSection();
    await waitFor(() =>
      expect(mockInvoke.mock.calls.some(([command]) => command === "get_config")).toBe(true),
    );

    await user.click(screen.getByRole("button", { name: enSettings.reset.button }));
    const confirmation = await screen.findByRole("alertdialog");
    await user.click(
      within(confirmation).getByRole("button", { name: enSettings.reset.button }),
    );

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("skills_set_project_enabled", {
        projectId: "proj-1",
        id: "peer-review",
        enabled: null,
      }),
    );
    expect(mockInvoke).toHaveBeenCalledWith("skills_list", { projectId: "proj-1" });
    expect(mockInvoke).not.toHaveBeenCalledWith("skills_set_enabled", {
      id: "peer-review",
      enabled: false,
    });
  });

  it("keeps a config field another panel changed while the section stayed open", async () => {
    const user = userEvent.setup();
    configFixture = { ...configuredAiConfig(), skills_share_with_agents: true };
    renderSection();
    await waitFor(() =>
      expect(
        mockInvoke.mock.calls.some(([command]) => command === "get_config"),
      ).toBe(true),
    );

    configFixture = { ...configFixture, skills_share_with_agents: false };

    await user.click(screen.getByRole("button", { name: enSettings.reset.button }));
    const confirmation = await screen.findByRole("alertdialog");
    await user.click(within(confirmation).getByRole("button", { name: enSettings.reset.button }));

    await waitFor(() => expect(lastConfigWrite().ai_system_prompt).toBe(""));
    expect(lastConfigWrite().skills_share_with_agents).toBe(false);
  });

  it("shows assistant servers on a fit-content MCP tab and retains manager state", async () => {
    const user = userEvent.setup();
    renderSection();

    const providersTab = screen.getByRole("tab", {
      name: enSettings.ai.section.tabs.providers,
    });
    const tabList = providersTab.closest('[role="tablist"]');
    if (!(tabList instanceof HTMLElement)) throw new Error("AI settings tab list missing");
    expect(tabList).toHaveClass(
      "w-fit",
      "max-w-full",
      "overflow-x-auto",
      "no-scrollbar",
    );
    expect(tabList).not.toHaveClass("w-full");

    const mcpTab = screen.getByRole("tab", { name: enSettings.ai.section.tabs.mcp });
    expect(within(tabList).getAllByRole("tab")).toHaveLength(9);
    expect(
      within(tabList).getByRole("tab", { name: enSettings.ai.section.tabs.agents }),
    ).toBeInTheDocument();
    expect(within(tabList).getByRole("tab", { name: enSettings.ai.tools.tabLabel })).toBeInTheDocument();
    await user.click(within(tabList).getByRole("tab", { name: enSettings.ai.section.tabs.dictation }));
    expect(await screen.findByText("Dictation settings")).toBeInTheDocument();
    await user.click(mcpTab);

    expect(
      await screen.findByRole("heading", { name: enSettings.mcp.servers.title }),
    ).toBeInTheDocument();
    expect(
      mockInvoke.mock.calls.filter(([command]) => command === "mcp_servers_list"),
    ).toHaveLength(1);

    await user.click(providersTab);
    await user.click(mcpTab);
    await screen.findByText(enSettings.mcp.servers.empty.title);
    expect(
      mockInvoke.mock.calls.filter(([command]) => command === "mcp_servers_list"),
    ).toHaveLength(1);
  });

  it("lazily shows the Tools tab", async () => {
    const user = userEvent.setup();
    renderSection();
    expect(screen.queryByText("Tools model settings")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("ai-settings-tab-tools"));
    expect(await screen.findByText("Tools model settings")).toBeInTheDocument();
    expect(screen.getByTestId("ai-settings-tab-tools")).toHaveTextContent(enSettings.ai.tools.tabLabel);
  });

  it("opens the Tools tab from its settings target", async () => {
    useSettingsStore.setState({ settingsScrollTarget: "ai-tools" });
    renderSection();
    expect(await screen.findByText("Tools model settings")).toBeInTheDocument();
    expect(screen.getByTestId("ai-settings-tab-tools")).toHaveAttribute("aria-selected", "true");
    expect(useSettingsStore.getState().settingsScrollTarget).toBeNull();
  });

  it("shows Computer Use on its own tab, between Tools and Dictation", async () => {
    const user = userEvent.setup();
    renderSection();
    const names = screen.getAllByRole("tab").map((tab) => tab.textContent);
    expect(names.slice(-3)).toEqual([
      enSettings.ai.tools.tabLabel,
      enSettings.integrations.desktopApps.tab,
      enSettings.ai.section.tabs.dictation,
    ]);
    expect(screen.queryByText("Computer Use settings")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("ai-settings-tab-desktop-apps"));
    expect(await screen.findByText("Computer Use settings")).toBeInTheDocument();
  });

  it("opens the Computer Use tab from its settings target", async () => {
    useSettingsStore.setState({ settingsScrollTarget: DESKTOP_APPS_TARGET });
    renderSection();
    expect(await screen.findByText("Computer Use settings")).toBeInTheDocument();
    expect(screen.getByTestId("ai-settings-tab-desktop-apps")).toHaveAttribute("aria-selected", "true");
    expect(useSettingsStore.getState().settingsScrollTarget).toBeNull();
  });

  it("leaves a link set while Settings closes for the next time it opens", async () => {
    renderSection();
    act(() => useSettingsStore.setState({ settingsOpen: false, settingsScrollTarget: DESKTOP_APPS_TARGET }));
    expect(useSettingsStore.getState().settingsScrollTarget).toBe(DESKTOP_APPS_TARGET);
    expect(screen.getByTestId("ai-settings-tab-desktop-apps")).toHaveAttribute("aria-selected", "false");

    act(() => useSettingsStore.setState({ settingsOpen: true }));
    expect(screen.getByTestId("ai-settings-tab-desktop-apps")).toHaveAttribute("aria-selected", "true");
    expect(useSettingsStore.getState().settingsScrollTarget).toBeNull();
    expect(await screen.findByText("Computer Use settings")).toBeInTheDocument();
  });

  it("opens the MCP tab from its one-shot settings target", async () => {
    useSettingsStore.setState({ settingsScrollTarget: "ai-mcp" });
    renderSection();

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: enSettings.ai.section.tabs.mcp })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    });
    expect(
      await screen.findByRole("heading", { name: enSettings.mcp.servers.title }),
    ).toBeInTheDocument();
    expect(useSettingsStore.getState().settingsScrollTarget).toBeNull();
  });

  it("opens the Agents tab on the agent a per-agent link names, and again for a repeat link", async () => {
    useFilesStore.setState({ projectId: "paper" });
    useSettingsStore.setState({ settingsScrollTarget: "ai-agents:pi" });
    renderSection();

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: enSettings.ai.section.tabs.agents })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    });
    await screen.findByText("Agent settings");
    const first = captured.agentsTab.at(-1);
    expect(first).toMatchObject({ projectId: "paper", focusAgentId: "pi" });
    expect(first?.focusToken).toBeGreaterThan(0);
    expect(useSettingsStore.getState().settingsScrollTarget).toBeNull();

    act(() => useSettingsStore.setState({ settingsScrollTarget: "ai-agents:pi" }));
    await waitFor(() => expect(captured.agentsTab.at(-1)?.focusToken).toBeGreaterThan(first?.focusToken ?? 0));
    expect(captured.agentsTab.at(-1)?.focusAgentId).toBe("pi");
  });

  it("does not focus the linked agent again when the user comes back to the Agents tab", async () => {
    const user = userEvent.setup();
    useFilesStore.setState({ projectId: "paper" });
    useSettingsStore.setState({ settingsScrollTarget: "ai-agents:pi" });
    renderSection();

    await screen.findByText("Agent settings");
    const linked = captured.agentsTab.at(-1);
    expect(linked).toMatchObject({ focusAgentId: "pi" });
    act(() => linked?.onFocusHandled?.(linked.focusToken ?? 0));

    await user.click(screen.getByRole("tab", { name: enSettings.ai.section.tabs.providers }));
    await screen.findByText("Provider settings");
    captured.agentsTab = [];
    await user.click(screen.getByRole("tab", { name: enSettings.ai.section.tabs.agents }));
    await screen.findByText("Agent settings");
    expect(captured.agentsTab.length).toBeGreaterThan(0);
    for (const props of captured.agentsTab) {
      expect(props.focusAgentId ?? null).toBeNull();
      expect(props.focusToken ?? 0).toBe(0);
    }
  });

  it("marks Reset only while an assistant preference or the budget is set", async () => {
    configFixture = {
      ...configuredAiConfig(),
      ai_system_prompt: "",
      ai_pdf_capture: true,
      ai_provider_models: {
        anthropic: [
          { id: "claude-live-preview", name: "Claude Live Preview", enabled: true, source: "fetched" },
        ],
      },
    };
    useFilesStore.setState({ projectId: "project-budget" });
    const { unmount } = renderSection();
    const reset = screen.getByRole("button", { name: enSettings.reset.button });
    await waitFor(() => expect(reset).toBeEnabled());
    expect(reset).not.toHaveAccessibleDescription();
    unmount();

    budgetFixture = 25;
    renderSection();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: enSettings.reset.button }),
      ).toHaveAccessibleDescription(enSettings.reset.changed),
    );
  });

  it("marks Reset while a turn limit is set", async () => {
    configFixture = {
      ...configuredAiConfig(),
      ai_system_prompt: "",
      ai_pdf_capture: true,
      ai_provider_models: {},
    };
    limitsFixture = { ...noLimits, max_steps: 300 };
    renderSection();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: enSettings.reset.button }),
      ).toHaveAccessibleDescription(enSettings.reset.changed),
    );
  });

  it("marks Reset while reasoning summaries are on", async () => {
    configFixture = {
      ...configuredAiConfig(),
      ai_system_prompt: "",
      ai_pdf_capture: true,
      ai_provider_models: {},
      ai_reasoning_summaries: true,
    };
    renderSection();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: enSettings.reset.button }),
      ).toHaveAccessibleDescription(enSettings.reset.changed),
    );
  });

  it("resets only AI Assistant preferences after confirmation", async () => {
    const user = userEvent.setup();
    useSettingsStore.getState().setLatexTools(true);
    useFilesStore.setState({ projectId: "project-ai-reset" });
    skillsFixture = [
      {
        id: "claim-checker",
        name: "Claim Checker",
        description: "Check claims against sources.",
        instructions: "Check every claim.",
        dir: "/skills/claim-checker",
        files: [],
        allowedTools: [],
        tier: "user",
        tools: [],
        updateAvailable: false,
        projectEnabled: false,
        source: "user",
        enabled: true,
        removable: true,
        validation: { status: "valid" },
      },
      {
        id: "disabled-skill",
        name: "Disabled Skill",
        description: "Already disabled.",
        instructions: "Stay disabled.",
        dir: "/skills/disabled-skill",
        files: [],
        allowedTools: [],
        tier: "user",
        tools: [],
        updateAvailable: false,
        projectEnabled: false,
        source: "user",
        enabled: false,
        removable: true,
        validation: { status: "valid" },
      },
    ];
    configFixture = { ...configFixture, ai_reasoning_summaries: true };
    renderSection();
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("get_config"),
    );

    const sectionReset = screen.getByRole("button", { name: enSettings.reset.button });
    await waitFor(() =>
      expect(sectionReset).toHaveAccessibleDescription(enSettings.reset.changed),
    );
    await user.click(sectionReset);
    const confirmation = screen.getByRole("alertdialog");
    expect(confirmation).toHaveTextContent(enSettings.ai.section.reset.confirmWithProject);

    await user.click(
      within(confirmation).getByRole("button", { name: enSettings.reset.button }),
    );

    await waitFor(() => {
      const write = mockInvoke.mock.calls.find(
        ([command]) => command === "set_config",
      );
      expect(write).toBeDefined();
      if (!write) throw new Error("Expected AI settings to be persisted");
      const config = (write[1] as { config: AppConfig }).config;
      expect(config).toMatchObject({
        ai_provider: "anthropic",
        ai_model: "claude-sonnet-4-6",
        ai_system_prompt: "",
        ai_pdf_capture: true,
        ai_reasoning_summaries: false,
        ai_keys: {
          anthropic: "__stored__",
          ollama: "http://127.0.0.1:11434",
        },
        ai_custom_providers: [
          {
            id: "local-lab",
            name: "Local Lab",
            baseURL: "http://127.0.0.1:9000/v1",
            keyOptional: true,
          },
        ],
        ai_personas: [
          {
            id: "reviewer",
            name: "Reviewer",
            color: "blue",
            prompt: "Review the argument before editing.",
          },
        ],
        mcp_enabled: true,
        mcp_port: 6123,
        mcp_read_only: true,
        mcp_approval_policy: "trust",
        mcp_servers: [
          {
            name: "research-notes",
            enabled: true,
            transport: "remote",
            url: "https://mcp.example.test",
            headers: { Authorization: "__stored__" },
          },
        ],
      });
      expect(config.ai_provider_models).toEqual({
        anthropic: [
          {
            id: "claude-sonnet-4-6",
            name: "Claude Sonnet 4.6",
            enabled: true,
            source: "builtin",
          },
          {
            id: "claude-live-preview",
            name: "Claude Live Preview",
            enabled: true,
            source: "fetched",
          },
          {
            id: "claude-opus-5-5",
            name: "Claude Opus 5.5",
            enabled: true,
            source: "builtin",
          },
          {
            id: "claude-sonnet-5-5",
            name: "Claude Sonnet 5.5",
            enabled: true,
            source: "builtin",
          },
          {
            id: "claude-haiku-5-5",
            name: "Claude Haiku 5.5",
            enabled: true,
            source: "builtin",
          },
          {
            id: "claude-fable-5-1",
            name: "Claude Fable 5.1",
            enabled: true,
            source: "builtin",
          },
        ],
        "local-lab": [
          {
            id: "research-model",
            name: "Research Model",
            enabled: true,
            source: "custom",
          },
        ],
      });
    });
    expect(useSettingsStore.getState().latexTools).toBe(true);
    expect(mockInvoke).toHaveBeenCalledWith("skills_set_enabled", {
      id: "claim-checker",
      enabled: false,
    });
    expect(
      mockInvoke.mock.calls.filter(
        ([command]) => command === "skills_set_enabled",
      ),
    ).toHaveLength(1);
    expect(mockInvoke).toHaveBeenCalledWith("budget_set_cmd", {
      projectId: "project-ai-reset",
      budgetUsd: null,
    });
    expect(mockInvoke).toHaveBeenCalledWith("agent_limits_set", { limits: noLimits });
    expect(
      await screen.findByText(enSettings.ai.section.messages.preferencesReset),
    ).toBeInTheDocument();
    expect(sectionReset).not.toHaveAccessibleDescription();
  });

  it("keeps reset disabled until the persisted AI configuration loads", async () => {
    let resolveConfig: ((config: AppConfig) => void) | undefined;
    const pendingConfig = new Promise<AppConfig>((resolve) => {
      resolveConfig = resolve;
    });
    mockInvoke.mockImplementation(async (command) => {
      if (command === "get_config") return pendingConfig;
      if (command === "mcp_servers_list") return [];
      if (command === "set_config") return undefined;
      throw new Error(`Unexpected command: ${command}`);
    });

    renderSection();

    const reset = screen.getByRole("button", { name: enSettings.reset.button });
    expect(reset).toBeDisabled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(
      mockInvoke.mock.calls.filter(([command]) => command === "set_config"),
    ).toHaveLength(0);

    resolveConfig?.(configuredAiConfig());
    await waitFor(() => expect(reset).toBeEnabled());
  });

  it("keeps the instruction switches off and says why when the config cannot be read", async () => {
    const user = userEvent.setup();
    mockInvoke.mockImplementation(async (command) => {
      if (command === "get_config") throw new Error("The settings file is locked.");
      if (command === "mcp_servers_list") return [];
      throw new Error(`Unexpected command: ${command}`);
    });

    renderSection();
    await user.click(screen.getByRole("tab", { name: enSettings.ai.section.tabs.instructions }));

    expect(await screen.findByText("The settings file is locked.")).toBeInTheDocument();
    expect(captured.instructions?.configLoaded).toBe(false);
    expect(mockInvoke.mock.calls.filter(([command]) => command === "set_config")).toHaveLength(0);
  });

  it("keeps the PDF runtime mirror consistent when a skill reset fails", async () => {
    const user = userEvent.setup();
    useFilesStore.setState({ projectId: "project-ai-reset-failure" });
    skillsFixture = [
      {
        id: "failing-skill",
        name: "Failing Skill",
        description: "Fails while resetting.",
        instructions: "Fail.",
        dir: "/skills/failing-skill",
        files: [],
        allowedTools: [],
        tier: "user",
        tools: [],
        updateAvailable: false,
        projectEnabled: false,
        source: "user",
        enabled: true,
        removable: true,
        validation: { status: "valid" },
      },
    ];
    failSkillReset = true;
    localStorage.setItem("oleafly:ai_pdf_capture", "0");
    renderSection();
    const reset = screen.getByRole("button", { name: enSettings.reset.button });
    await waitFor(() => expect(reset).toBeEnabled());

    await user.click(reset);
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: enSettings.reset.button,
      }),
    );

    expect(await screen.findByText(/Skill reset failed/u)).toBeInTheDocument();
    expect(localStorage.getItem("oleafly:ai_pdf_capture")).toBe("1");
    expect(
      mockInvoke.mock.calls.filter(([command]) => command === "budget_set_cmd"),
    ).toHaveLength(0);
  });

  it("preserves a legacy active model when model preferences have no record", async () => {
    const user = userEvent.setup();
    configFixture = {
      ...configuredAiConfig(),
      ai_model: "claude-3-5-haiku-20241022",
      ai_provider_models: {},
    };
    renderSection();
    const reset = screen.getByRole("button", { name: enSettings.reset.button });
    await waitFor(() => expect(reset).toBeEnabled());

    await user.click(reset);
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: enSettings.reset.button,
      }),
    );

    await waitFor(() => {
      const write = mockInvoke.mock.calls.find(
        ([command]) => command === "set_config",
      );
      expect(write).toBeDefined();
      if (!write) throw new Error("Expected AI settings to be persisted");
      expect((write[1] as { config: AppConfig }).config.ai_model).toBe(
        "claude-3-5-haiku-20241022",
      );
    });
  });
});

describe("credentials changed while AI settings are open", () => {
  beforeEach(() => {
    resetHarness();
  });

  async function openLoadedSection() {
    renderSection();
    await waitFor(() => expect(captured.providersTab?.cfg.ai_keys).toEqual(configFixture.ai_keys));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: enSettings.reset.button })).toBeEnabled(),
    );
  }

  async function savePerplexity() {
    act(() => captured.providersTab?.setKeys((keys) => ({ ...keys, perplexity: "new-provider-key" })));
    await act(async () => {
      await captured.providersTab?.validateAndSave("perplexity");
    });
  }

  it("preserves an unseen stored credential when another provider is saved", async () => {
    await openLoadedSection();
    configFixture = {
      ...configFixture,
      ai_keys: { ...configFixture.ai_keys, openai: "__stored__" },
    };
    expect(captured.providersTab?.cfg.ai_keys.openai).toBeUndefined();

    await savePerplexity();

    expect(lastConfigWrite().ai_keys).toEqual({
      anthropic: "__stored__",
      ollama: "http://127.0.0.1:11434",
      openai: "__stored__",
      perplexity: "new-provider-key",
    });
    expect(captured.providersTab?.savedKeys.openai).toBe("__stored__");
  });

  it("deletes the selected known provider while preserving an unseen credential", async () => {
    await openLoadedSection();
    configFixture = {
      ...configFixture,
      ai_keys: { ...configFixture.ai_keys, openai: "__stored__" },
    };

    await act(async () => {
      await captured.providersTab?.deleteKey("anthropic");
    });

    expect(lastConfigWrite().ai_keys).toEqual({
      ollama: "http://127.0.0.1:11434",
      openai: "__stored__",
    });
    expect(lastConfigWrite().ai_provider).toBe("");
    expect(lastConfigWrite().ai_model).toBe("");
    expect(captured.providersTab?.savedKeys.anthropic).toBeUndefined();
    expect(captured.providersTab?.savedKeys.openai).toBe("__stored__");
  });

  it("keeps the entered key for retry without writing when the latest config cannot be read", async () => {
    await openLoadedSection();
    const harness = mockInvoke.getMockImplementation();
    mockInvoke.mockImplementation(async (command, args) => {
      if (command === "get_config") throw new Error("Settings refresh failed");
      return harness?.(command, args);
    });

    await savePerplexity();

    expect(mockInvoke.mock.calls.some(([command]) => command === "set_config")).toBe(false);
    expect(captured.providersTab?.keys.perplexity).toBe("new-provider-key");
    expect(captured.providersTab?.savedKeys.perplexity).toBeUndefined();
    expect(captured.providersTab?.saving).toBeNull();
    expect(captured.providersTab?.status.perplexity).toBe("error");
    expect(captured.providersTab?.errorMsg.perplexity).toContain("Settings refresh failed");
  });

  it("does not restore an unchanged placeholder removed by another settings writer", async () => {
    await openLoadedSection();
    configFixture = {
      ...configFixture,
      ai_keys: { ollama: "http://127.0.0.1:11434", openai: "__stored__" },
    };

    await savePerplexity();

    expect(lastConfigWrite().ai_keys).toEqual({
      ollama: "http://127.0.0.1:11434",
      openai: "__stored__",
      perplexity: "new-provider-key",
    });
    expect(captured.providersTab?.savedKeys.anthropic).toBeUndefined();
  });
});

describe("AISection custom provider editing", () => {
  beforeEach(() => {
    resetHarness();
  });

  async function openEditor(id: string) {
    renderSection();
    await waitFor(() => expect(captured.providersTab).not.toBeNull());
    await waitFor(() =>
      expect(screen.getByRole("button", { name: enSettings.reset.button })).toBeEnabled(),
    );
    act(() => captured.providersTab?.onEditCustomProvider(id));
    await waitFor(() => expect(captured.dialog?.editing?.id).toBe(id));
  }

  it("prefills the editor and refreshes the model list after a base URL change", async () => {
    listedModels = [
      { id: "research-model-2", name: "Research Model 2", trust: "untested" },
    ];
    await openEditor("local-lab");

    expect(captured.dialog?.editing).toEqual({
      id: "local-lab",
      name: "Local Lab",
      baseURL: "http://127.0.0.1:9000/v1",
      hasStoredKey: false,
      reasoningEffort: false,
    });

    let result: { ok: boolean; message?: string } | undefined;
    await act(async () => {
      result = await captured.dialog?.onSubmit({
        id: "local-lab",
        name: "Lab",
        baseURL: "http://127.0.0.1:9100/v1/",
        apiKey: "",
        reasoningEffort: true,
      });
    });

    expect(result).toEqual({ ok: true });
    expect(mockInvoke).toHaveBeenCalledWith("agent_list_models", {
      providerId: "local-lab",
      key: null,
      baseUrl: "http://127.0.0.1:9100/v1",
    });
    const written = lastConfigWrite();
    expect(written.ai_custom_providers).toEqual([
      {
        id: "local-lab",
        name: "Lab",
        baseURL: "http://127.0.0.1:9100/v1",
        keyOptional: true,
        reasoningEffort: true,
      },
    ]);
    expect(written.ai_provider_models["local-lab"].map((m) => m.id)).toEqual([
      "research-model",
      "research-model-2",
    ]);
    expect(written.ai_provider_models["local-lab"][1].trust).toBe("untested");
    expect(typeof written.ai_model_lists_refreshed_at?.["local-lab"]).toBe("number");
    expect(screen.getByText(providerUpdated("Lab"))).toBeInTheDocument();
  });

  it("changes the base URL without the key and checks it without the stored key", async () => {
    configFixture = {
      ...configuredAiConfig(),
      ai_keys: { ...configuredAiConfig().ai_keys, "local-lab": "__stored__" },
    };
    await openEditor("local-lab");
    expect(captured.dialog?.editing?.hasStoredKey).toBe(true);

    let result: { ok: boolean; message?: string } | undefined;
    await act(async () => {
      result = await captured.dialog?.onSubmit({
        id: "local-lab",
        name: "Local Lab",
        baseURL: "http://127.0.0.1:9100/v1",
        apiKey: "",
        reasoningEffort: false,
      });
    });

    expect(result).toEqual({ ok: true });
    expect(mockInvoke).toHaveBeenCalledWith("agent_list_models", {
      providerId: "local-lab__address-check",
      key: null,
      baseUrl: "http://127.0.0.1:9100/v1",
    });
    const written = lastConfigWrite();
    expect(written.ai_custom_providers[0].id).toBe("local-lab");
    expect(written.ai_custom_providers[0].baseURL).toBe("http://127.0.0.1:9100/v1");
    expect(written.ai_custom_providers[0].keyOptional).toBe(true);
  });

  it("keeps the saved base URL out of the listing call when only the name changes", async () => {
    configFixture = {
      ...configuredAiConfig(),
      ai_keys: { ...configuredAiConfig().ai_keys, "local-lab": "__stored__" },
    };
    await openEditor("local-lab");

    await act(async () => {
      await captured.dialog?.onSubmit({
        id: "local-lab",
        name: "Renamed Lab",
        baseURL: "http://127.0.0.1:9000/v1",
        apiKey: "",
        reasoningEffort: false,
      });
    });

    expect(mockInvoke).toHaveBeenCalledWith("agent_list_models", {
      providerId: "local-lab",
      key: null,
      baseUrl: null,
    });
    expect(lastConfigWrite().ai_custom_providers[0].name).toBe("Renamed Lab");
  });

  it("reports a re-entered key the backend did not keep after a base URL change", async () => {
    configFixture = {
      ...configuredAiConfig(),
      ai_keys: { ...configuredAiConfig().ai_keys, "local-lab": "__stored__" },
    };
    await openEditor("local-lab");
    const harness = mockInvoke.getMockImplementation();
    mockInvoke.mockImplementation(async (command, args) => {
      if (command === "get_config") {
        const kept = { ...configFixture.ai_keys };
        delete kept["local-lab"];
        return { ...configFixture, ai_keys: kept };
      }
      return harness?.(command, args);
    });

    let result: { ok: boolean; message?: string } | undefined;
    await act(async () => {
      result = await captured.dialog?.onSubmit({
        id: "local-lab",
        name: "Local Lab",
        baseURL: "http://127.0.0.1:9100/v1",
        apiKey: "sk-again",
        reasoningEffort: false,
      });
    });

    expect(result).toEqual({
      ok: false,
      message: enSettings.ai.section.errors.keyNotKept,
    });
    expect(lastConfigWrite().ai_keys["local-lab"]).toBe("sk-again");
    await waitFor(() => expect(captured.providersTab?.savedKeys["local-lab"]).toBeUndefined());
    expect(captured.providersTab?.cfg.ai_keys["local-lab"]).toBeUndefined();
    expect(captured.providersTab?.cfg.ai_custom_providers[0].baseURL).toBe(
      "http://127.0.0.1:9100/v1",
    );
    expect(screen.queryByText(providerUpdated("Local Lab"))).not.toBeInTheDocument();
  });

  it("keeps a re-entered key the backend kept", async () => {
    configFixture = {
      ...configuredAiConfig(),
      ai_keys: { ...configuredAiConfig().ai_keys, "local-lab": "__stored__" },
    };
    await openEditor("local-lab");

    let result: { ok: boolean; message?: string } | undefined;
    await act(async () => {
      result = await captured.dialog?.onSubmit({
        id: "local-lab",
        name: "Local Lab",
        baseURL: "http://127.0.0.1:9100/v1",
        apiKey: "sk-again",
        reasoningEffort: false,
      });
    });

    expect(result).toEqual({ ok: true });
    await waitFor(() => expect(captured.providersTab?.savedKeys["local-lab"]).toBe("sk-again"));
    expect(screen.getByText(providerUpdated("Local Lab"))).toBeInTheDocument();
  });

  it("stamps the refresh time and keeps trust when a key is saved", async () => {
    listedModels = [
      { id: "gpt-4o-mini", name: "GPT-4o mini", trust: "verified" },
      { id: "gpt-next", name: "GPT Next", trust: "untested" },
    ];
    renderSection();
    await waitFor(() => expect(captured.providersTab).not.toBeNull());
    await waitFor(() =>
      expect(screen.getByRole("button", { name: enSettings.reset.button })).toBeEnabled(),
    );

    act(() => captured.providersTab?.setKeys((keys) => ({ ...keys, openai: "sk-new" })));
    await waitFor(() => expect(captured.providersTab?.keys.openai).toBe("sk-new"));
    await act(async () => {
      await captured.providersTab?.validateAndSave("openai");
    });

    const written = lastConfigWrite();
    expect(typeof written.ai_model_lists_refreshed_at?.openai).toBe("number");
    const openai = written.ai_provider_models.openai;
    expect(openai.find((m) => m.id === "gpt-next")?.trust).toBe("untested");
    expect(openai.find((m) => m.id === "gpt-4o-mini")?.trust).toBe("verified");
  });
});

const aiSection = enSettings.ai.section;
const customProvider = enSettings.ai.customProvider;

async function readySection() {
  renderSection();
  await waitFor(() => expect(captured.providersTab).not.toBeNull());
  await waitFor(() =>
    expect(screen.getByRole("button", { name: enSettings.reset.button })).toBeEnabled(),
  );
}

describe("AISection provider messages", () => {
  beforeEach(() => {
    resetHarness();
  });

  it("confirms the Ollama model it activated", async () => {
    await readySection();

    await act(async () => {
      await captured.providersTab?.applyOllamaModel("llama3.2");
    });

    expect(
      screen.getByText(
        aiSection.messages.ollamaConnected.replace("{{model}}", "llama3.2"),
      ),
    ).toBeInTheDocument();
    expect(lastConfigWrite().ai_provider).toBe("ollama");
  });

  it("reports a rejected key for a known provider", async () => {
    mockInvoke.mockImplementation(async (command) => {
      if (command === "get_config") return configFixture;
      if (command === "set_config") return undefined;
      if (command === "agent_list_models") throw new Error("[auth] 401");
      if (command === "mcp_servers_list") return [];
      if (command === "skills_list") return skillsFixture;
      return undefined;
    });
    await readySection();

    act(() => captured.providersTab?.setKeys((keys) => ({ ...keys, openai: "sk-bad" })));
    await waitFor(() => expect(captured.providersTab?.keys.openai).toBe("sk-bad"));
    await act(async () => {
      await captured.providersTab?.validateAndSave("openai");
    });

    expect(captured.providersTab?.status.openai).toBe("error");
    expect(captured.providersTab?.errorMsg.openai).toBe(aiSection.errors.invalidKey);
  });

  it("saves a custom provider key that no model list confirms, and says why", async () => {
    mockInvoke.mockImplementation(async (command) => {
      if (command === "get_config") return configFixture;
      if (command === "set_config") return undefined;
      if (command === "agent_list_models") throw new Error("[transport] refused");
      if (command === "mcp_servers_list") return [];
      if (command === "skills_list") return skillsFixture;
      return undefined;
    });
    await readySection();

    act(() =>
      captured.providersTab?.setKeys((keys) => ({ ...keys, "local-lab": "sk-lab" })),
    );
    await waitFor(() => expect(captured.providersTab?.keys["local-lab"]).toBe("sk-lab"));
    await act(async () => {
      await captured.providersTab?.validateAndSave("local-lab");
    });

    const reason = customProvider.discovery.unreachable.replace(
      "{{url}}",
      "http://127.0.0.1:9000/v1",
    );
    expect(
      screen.getByText(
        aiSection.messages.keySavedModelsNotListed
          .replace("{{provider}}", "Local Lab")
          .replace("{{reason}}", reason),
      ),
    ).toBeInTheDocument();
    expect(lastConfigWrite().ai_keys["local-lab"]).toBe("sk-lab");
  });

  it("keeps a custom provider key its model list refused, and says so", async () => {
    mockInvoke.mockImplementation(async (command) => {
      if (command === "get_config") return configFixture;
      if (command === "set_config") return undefined;
      if (command === "agent_list_models") throw new Error("[auth] The provider returned 401.");
      if (command === "mcp_servers_list") return [];
      if (command === "skills_list") return skillsFixture;
      return undefined;
    });
    await readySection();

    act(() => captured.providersTab?.setKeys((keys) => ({ ...keys, "local-lab": "sk-gated" })));
    await waitFor(() => expect(captured.providersTab?.keys["local-lab"]).toBe("sk-gated"));
    await act(async () => {
      await captured.providersTab?.validateAndSave("local-lab");
    });

    expect(lastConfigWrite().ai_keys["local-lab"]).toBe("sk-gated");
    const reason = customProvider.discovery.auth.replace("{{url}}", "http://127.0.0.1:9000/v1");
    expect(
      screen.getByText(
        aiSection.messages.keySavedModelsNotListed
          .replace("{{provider}}", "Local Lab")
          .replace("{{reason}}", reason),
      ),
    ).toBeInTheDocument();
  });

  it("moves a provider to a key-less server without its saved key", async () => {
    configFixture = {
      ...configuredAiConfig(),
      ai_keys: { ...configuredAiConfig().ai_keys, "local-lab": "__stored__" },
      ai_custom_providers: [
        { id: "local-lab", name: "Local Lab", baseURL: "https://gw.lab.test/v1", keyOptional: false },
      ],
    };
    listedModels = [{ id: "Bonsai-8B-gguf", name: "Bonsai-8B-gguf", trust: "untested" }];
    await readySection();

    act(() => captured.providersTab?.onEditCustomProvider("local-lab"));
    let result: CustomProviderSubmitResult | undefined;
    await act(async () => {
      result = await captured.dialog?.onSubmit({
        id: "local-lab",
        name: "Local Lab",
        baseURL: "http://localhost:13305/v1",
        apiKey: "",
        reasoningEffort: false,
      });
    });

    expect(result).toEqual({ ok: true });
    expect(mockInvoke).toHaveBeenCalledWith("agent_list_models", {
      providerId: "local-lab__address-check",
      key: null,
      baseUrl: "http://localhost:13305/v1",
    });
    expect(lastConfigWrite().ai_custom_providers[0]).toEqual({
      id: "local-lab",
      name: "Local Lab",
      baseURL: "http://localhost:13305/v1",
      keyOptional: true,
      reasoningEffort: false,
    });
  });

  it("refuses a custom provider id that is already taken", async () => {
    await readySection();

    let result: { ok: boolean; message?: string } | undefined;
    await act(async () => {
      result = await captured.dialog?.onSubmit({
        id: "local-lab",
        name: "Another Lab",
        baseURL: "http://127.0.0.1:9100/v1",
        apiKey: "",
        reasoningEffort: false,
      });
    });

    expect(result).toEqual({ ok: false, message: aiSection.errors.providerIdInUse });
  });

  it("announces a newly added custom provider", async () => {
    await readySection();

    let result: { ok: boolean; message?: string } | undefined;
    await act(async () => {
      result = await captured.dialog?.onSubmit({
        id: "second-lab",
        name: "Second Lab",
        baseURL: "http://127.0.0.1:9100/v1",
        apiKey: "sk-second",
        reasoningEffort: false,
      });
    });

    expect(result).toEqual({ ok: true });
    expect(
      screen.getByText(
        aiSection.messages.providerAdded.replace("{{provider}}", "Second Lab"),
      ),
    ).toBeInTheDocument();
  });

  it("adds a local server entered without /v1 at the address that lists its models", async () => {
    mockInvoke.mockImplementation(async (command, args) => {
      if (command === "get_config") return configFixture;
      if (command === "set_config") return undefined;
      if (command === "agent_list_models") {
        const { baseUrl } = args as { baseUrl: string | null };
        if (baseUrl === "http://localhost:13305/v1") {
          return [{ id: "Bonsai-8B-gguf", name: "Bonsai-8B-gguf", trust: "untested" }];
        }
        throw new Error("[provider] The provider returned 404. Not Found");
      }
      if (command === "mcp_servers_list") return [];
      if (command === "skills_list") return skillsFixture;
      return undefined;
    });
    await readySection();

    let result: CustomProviderSubmitResult | undefined;
    await act(async () => {
      result = await captured.dialog?.onSubmit({
        id: "lemonade",
        name: "Lemonade",
        baseURL: "http://localhost:13305/",
        apiKey: "",
        reasoningEffort: false,
      });
    });

    expect(result).toEqual({ ok: true });
    const written = lastConfigWrite();
    expect(written.ai_custom_providers.at(-1)).toEqual({
      id: "lemonade",
      name: "Lemonade",
      baseURL: "http://localhost:13305/v1",
      keyOptional: true,
      reasoningEffort: false,
    });
    expect(written.ai_provider_models.lemonade.map((model) => model.id)).toEqual(["Bonsai-8B-gguf"]);
    expect(
      screen.getByText(
        aiSection.messages.providerAddedAt
          .replace("{{provider}}", "Lemonade")
          .replace("{{url}}", "http://localhost:13305/v1"),
      ),
    ).toBeInTheDocument();
  });

  it("says why a new provider listed nothing and adds it only when asked again", async () => {
    mockInvoke.mockImplementation(async (command) => {
      if (command === "get_config") return configFixture;
      if (command === "set_config") return undefined;
      if (command === "agent_list_models") throw new Error("[transport] connection refused");
      if (command === "mcp_servers_list") return [];
      if (command === "skills_list") return skillsFixture;
      return undefined;
    });
    await readySection();
    const input = {
      id: "lemonade",
      name: "Lemonade",
      baseURL: "http://localhost:13305/v1",
      apiKey: "",
      reasoningEffort: false,
    };

    let result: CustomProviderSubmitResult | undefined;
    await act(async () => {
      result = await captured.dialog?.onSubmit(input);
    });
    expect(result).toEqual({
      ok: false,
      canForce: true,
      message: customProvider.discovery.unreachable.replace("{{url}}", "http://localhost:13305/v1"),
    });
    expect(mockInvoke.mock.calls.some(([command]) => command === "set_config")).toBe(false);

    await act(async () => {
      result = await captured.dialog?.onSubmit(input, { force: true });
    });
    expect(result).toEqual({ ok: true });
    expect(lastConfigWrite().ai_provider_models.lemonade).toEqual([]);
    expect(
      screen.getByText(
        aiSection.messages.providerAddedWithoutModels.replace("{{provider}}", "Lemonade"),
      ),
    ).toBeInTheDocument();
  });

  it("refuses the id the Tools converters already use", async () => {
    await readySection();

    let result: CustomProviderSubmitResult | undefined;
    await act(async () => {
      result = await captured.dialog?.onSubmit({
        id: "mathpix",
        name: "My Mathpix",
        baseURL: "http://127.0.0.1:9100/v1",
        apiKey: "",
        reasoningEffort: false,
      });
    });

    expect(result).toEqual({ ok: false, message: aiSection.errors.providerIdInUse });
  });

  it("reports a custom provider that disappeared before the edit landed", async () => {
    await readySection();

    act(() => captured.providersTab?.onEditCustomProvider("local-lab"));
    let result: { ok: boolean; message?: string } | undefined;
    await act(async () => {
      result = await captured.dialog?.onSubmit({
        id: "gone-lab",
        name: "Gone Lab",
        baseURL: "http://127.0.0.1:9100/v1",
        apiKey: "",
        reasoningEffort: false,
      });
    });

    expect(result).toEqual({ ok: false, message: aiSection.errors.providerGone });
  });

  it("says a custom provider was updated without a model list", async () => {
    mockInvoke.mockImplementation(async (command) => {
      if (command === "get_config") return configFixture;
      if (command === "set_config") return undefined;
      if (command === "agent_list_models") throw new Error("[network] refused");
      if (command === "mcp_servers_list") return [];
      if (command === "skills_list") return skillsFixture;
      return undefined;
    });
    await readySection();

    act(() => captured.providersTab?.onEditCustomProvider("local-lab"));
    const input = {
      id: "local-lab",
      name: "Local Lab",
      baseURL: "http://127.0.0.1:9500/v1",
      apiKey: "",
      reasoningEffort: false,
    };
    let result: CustomProviderSubmitResult | undefined;
    await act(async () => {
      result = await captured.dialog?.onSubmit(input);
    });

    expect(result).toEqual({
      ok: false,
      canForce: true,
      message: customProvider.discovery.rejected.replace("{{url}}", "http://127.0.0.1:9500/v1"),
    });
    expect(mockInvoke.mock.calls.some(([command]) => command === "set_config")).toBe(false);

    await act(async () => {
      result = await captured.dialog?.onSubmit(input, { force: true });
    });
    expect(result).toEqual({ ok: true });
    expect(lastConfigWrite().ai_custom_providers[0].baseURL).toBe("http://127.0.0.1:9500/v1");
    expect(
      screen.getByText(
        aiSection.messages.providerUpdatedWithoutModels.replace(
          "{{provider}}",
          "Local Lab",
        ),
      ),
    ).toBeInTheDocument();
  });

  it("says which provider lost its key, and when access stopped with it", async () => {
    await readySection();

    await act(async () => {
      await captured.providersTab?.deleteKey("anthropic");
    });
    expect(
      screen.getByText(
        aiSection.messages.keyRemovedAccessDisabled.replace("{{provider}}", "Anthropic"),
      ),
    ).toBeInTheDocument();

    await act(async () => {
      await captured.providersTab?.deleteKey("openai");
    });
    expect(
      screen.getByText(
        aiSection.messages.keyRemoved.replace("{{provider}}", "OpenAI"),
      ),
    ).toBeInTheDocument();
  });
});

describe("AISection model and provider management", () => {
  beforeEach(() => {
    resetHarness();
    captured.instructions = null;
  });

  it("moves the active model to the first enabled one when the active model is disabled", async () => {
    await readySection();

    await act(async () => {
      await captured.providersTab?.persistModels("anthropic", [
        { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", enabled: false, source: "builtin" },
        { id: "claude-haiku-4-5", name: "Claude Haiku 4.5", enabled: true, source: "builtin" },
      ]);
    });

    expect(lastConfigWrite().ai_model).toBe("claude-haiku-4-5");
    expect(lastConfigWrite().ai_provider_models.anthropic.map((model) => model.id)).toEqual([
      "claude-sonnet-4-6",
      "claude-haiku-4-5",
    ]);
  });

  it("clears the active model when no model of the active provider stays enabled", async () => {
    await readySection();

    await act(async () => {
      await captured.providersTab?.persistModels("anthropic", [
        { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", enabled: false, source: "builtin" },
      ]);
    });

    expect(lastConfigWrite().ai_model).toBe("");
  });

  it("stamps a refreshed model list and leaves the active model of another provider alone", async () => {
    await readySection();

    await act(async () => {
      await captured.providersTab?.persistRefreshedModels(
        "local-lab",
        [{ id: "fresh-model", name: "Fresh Model", enabled: true, source: "fetched" }],
        1_700_000_000_000,
      );
    });

    const written = lastConfigWrite();
    expect(written.ai_model).toBe("claude-sonnet-4-6");
    expect(written.ai_model_lists_refreshed_at?.["local-lab"]).toBe(1_700_000_000_000);
    expect(written.ai_provider_models["local-lab"]).toEqual([
      { id: "fresh-model", name: "Fresh Model", enabled: true, source: "fetched" },
    ]);
  });

  it("switches the active model", async () => {
    await readySection();

    await act(async () => {
      await captured.providersTab?.changeModel("claude-haiku-4-5");
    });

    expect(lastConfigWrite().ai_model).toBe("claude-haiku-4-5");
  });

  it("shows why a model change could not be saved", async () => {
    await readySection();
    mockInvoke.mockImplementation(async (command) => {
      if (command === "get_config") return configFixture;
      if (command === "set_config") throw new Error("config locked");
      return [];
    });

    await act(async () => {
      await captured.providersTab?.changeModel("claude-haiku-4-5");
    });
    expect(screen.getByText("config locked")).toBeInTheDocument();

    await act(async () => {
      await captured.providersTab?.persistModels("anthropic", []);
    });
    await act(async () => {
      await captured.providersTab?.deleteCustomProvider("local-lab");
    });
    await act(async () => {
      await captured.providersTab?.deleteKey("anthropic");
    });
    expect(screen.getAllByText("config locked").length).toBeGreaterThan(0);
  });

  it("removes a custom provider with its key and models", async () => {
    configFixture = {
      ...configuredAiConfig(),
      ai_provider: "local-lab",
      ai_model: "research-model",
      ai_keys: { "local-lab": "__stored__" },
      ai_model_lists_refreshed_at: { "local-lab": 1_700_000_000_000 },
    };
    await readySection();

    await act(async () => {
      await captured.providersTab?.deleteCustomProvider("local-lab");
    });

    const written = lastConfigWrite();
    expect(written.ai_custom_providers).toEqual([]);
    expect(written.ai_provider_models).not.toHaveProperty("local-lab");
    expect(written.ai_keys).not.toHaveProperty("local-lab");
    expect(written.ai_model_lists_refreshed_at).not.toHaveProperty("local-lab");
    expect(written).toMatchObject({ ai_provider: "", ai_model: "" });
  });

  it("keeps the active provider when another custom provider is removed", async () => {
    await readySection();

    await act(async () => {
      await captured.providersTab?.deleteCustomProvider("local-lab");
    });

    expect(lastConfigWrite()).toMatchObject({ ai_provider: "anthropic", ai_model: "claude-sonnet-4-6" });
  });

  it("opens the add-provider dialog and closes it again", async () => {
    await readySection();

    act(() => captured.providersTab?.onAddCustomProvider());
    await waitFor(() => expect(captured.dialog?.open).toBe(true));
    expect(captured.dialog?.editing).toBeNull();

    act(() => captured.dialog?.onOpenChange(false));
    await waitFor(() => expect(captured.dialog?.open).toBe(false));
  });

  it("ignores an edit request for a provider that does not exist", async () => {
    await readySection();

    act(() => captured.providersTab?.onEditCustomProvider("nobody"));

    expect(captured.dialog?.open).toBe(false);
  });

  it("saves the system prompt and confirms it briefly", async () => {
    await readySection();
    await userEvent.click(screen.getByTestId("ai-settings-tab-instructions"));
    await waitFor(() => expect(captured.instructions).not.toBeNull());

    act(() => captured.instructions?.setSysPrompt("Answer in French."));
    await act(async () => {
      await captured.instructions?.saveSystemPrompt();
    });

    expect(lastConfigWrite().ai_system_prompt).toBe("Answer in French.");
    await waitFor(() => expect(captured.instructions?.sysPromptSaved).toBe(true));
  });

  it("moves a key from the old single-key setting into the provider map", async () => {
    configFixture = { ...configuredAiConfig(), ai_keys: {}, ai_api_key: "sk-legacy", ai_provider: "" };

    renderSection();

    await waitFor(() => expect(lastConfigWrite().ai_keys).toEqual({ openai: "sk-legacy" }));
  });

  it("starts Ollama and checks it again", async () => {
    const { startOllama } = await import("@/lib/ollama");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await readySection();

      act(() => captured.providersTab?.onStartOllama());
      await waitFor(() => expect(captured.providersTab?.ollama.starting).toBe(true));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1200);
      });

      expect(startOllama).toHaveBeenCalled();
      await waitFor(() => expect(captured.providersTab?.ollama.starting).toBe(false));
    } finally {
      vi.useRealTimers();
    }
  });
});
