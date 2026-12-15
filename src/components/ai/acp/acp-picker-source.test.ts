import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";

const { restore } = await vi.hoisted(async () => {
  vi.resetModules();
  const { initTestI18n, installUiDom } = await import("./tests/ui-fixtures");
  await initTestI18n();
  return installUiDom();
});
vi.mock("@/lib/acp", async (original) => ({
  ...await original<typeof import("@/lib/acp")>(),
  acpCatalog: vi.fn(),
  acpInstall: vi.fn(),
  acpPreferences: vi.fn(),
  acpRefreshModels: vi.fn(),
  acpSetPreferences: vi.fn(),
}));
vi.mock("@/lib/toast", () => ({ toast: { error: vi.fn() } }));

import {
  acpCatalog, acpInstall, acpPreferences, acpRefreshModels, acpSetPreferences, type AcpModelCatalog, type AcpPreferences,
} from "@/lib/acp";
import { ACP_PREFERENCES_CHANGED, useAcpPreferences } from "@/components/settings/ai/acp/agent-preferences";
import { toast } from "@/lib/toast";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import { useSettingsStore } from "@/store/settings";
import { agent, choice, deferred, selectOption, session } from "./tests/ui-fixtures";
import { modelConfigOption } from "./acp-controls";
import { sessionModelChoices, useAcpPickerSource } from "./acp-picker-source";

afterAll(restore);
afterEach(cleanup);

let client: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client }, children);
}

const PREFERENCES: AcpPreferences = { experimentalV2: false, experimentalProviders: false, inactivityMinutes: 30 };

function probed(agentId: string, extra: Partial<AcpModelCatalog> = {}): AcpModelCatalog {
  return {
    agentId,
    models: [{ modelId: "opus", name: "Opus" }, { modelId: "opus[1m]", name: "Opus (1M context)" }, { modelId: "haiku", name: "Haiku" }],
    options: [selectOption("model", "Model", "model", "opus", [choice("opus", "Opus"), choice("opus[1m]", "Opus (1M context)"), choice("haiku", "Haiku")])],
    checkedAt: Date.now() - 5 * 60_000,
    error: null,
    ...extra,
  };
}

const claude = agent("claude", {
  definition: { ...agent().definition, id: "claude", name: "Claude Code" },
  installed: false, canInstall: true,
});
const pi = agent("pi", {
  definition: { ...agent().definition, id: "pi", name: "Pi" },
  installed: true, cliRequired: true, cli: { command: "pi", displayName: "Pi", path: null, version: null, signInCommand: "pi" },
});
const hermes = agent("hermes", {
  definition: { ...agent().definition, id: "hermes", name: "Hermes" },
  installed: false, canInstall: false, reason: "Hermes runs only on Linux.",
});

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.mocked(acpPreferences).mockReset().mockResolvedValue(PREFERENCES);
  vi.mocked(acpRefreshModels).mockReset();
  vi.mocked(acpCatalog).mockReset().mockResolvedValue([agent(), claude, pi, hermes]);
  vi.mocked(acpInstall).mockReset();
  vi.mocked(toast.error).mockReset();
  useAcpSessionsStore.setState({ sessions: {}, activeByProject: {} });
});

describe("the CLI agents in the model picker", () => {
  it("lists every agent, dims the ones that need setup and gives each its one action", async () => {
    const { result } = renderHook(() => useAcpPickerSource("paper"), { wrapper });
    expect(result.current.state).toBe("loading");
    await waitFor(() => expect(result.current.state).toBe("ready"));

    expect(result.current.entries.map((entry) => [entry.id, entry.name, entry.readiness, entry.testId])).toEqual([
      ["acp:fixture", "Research CLI", "ready", "agent-fixture"],
      ["acp:claude", "Claude Code", "setup", "agent-claude"],
      ["acp:pi", "Pi", "setup", "agent-pi"],
      ["acp:hermes", "Hermes", "unavailable", "agent-hermes"],
    ]);
    const [ready, bridge, cli, unavailable] = result.current.entries;
    expect(ready).not.toHaveProperty("reason");
    expect(ready).not.toHaveProperty("setup");
    expect(ready.agentId).toBe("fixture");
    expect(bridge.reason).toBe("Install the ACP bridge 1.2.3 to connect this agent.");
    expect(bridge.setup?.label).toBe("Install bridge");
    expect(cli.reason).toBe("This agent's command line tool was not found.");
    expect(cli.setup?.label).toBe("Set up Pi");
    expect(unavailable.reason).toBe("Hermes runs only on Linux.");
    expect(unavailable.setup?.label).toBe("Set up Hermes");

    act(() => unavailable.setup?.run());
    expect(useSettingsStore.getState().settingsOpen).toBe(true);
    expect(useSettingsStore.getState().settingsInitialSection).toBe("ai");
    act(() => useSettingsStore.getState().setSettingsOpen(false));
  });

  it("installs a missing bridge, says so while it works, and reports a failure", async () => {
    const install = deferred<never>();
    vi.mocked(acpInstall).mockReturnValueOnce(install.promise);
    const { result } = renderHook(() => useAcpPickerSource("paper"), { wrapper });
    await waitFor(() => expect(result.current.state).toBe("ready"));

    act(() => result.current.entries[1].setup?.run());
    expect(acpInstall).toHaveBeenCalledExactlyOnceWith("claude");
    expect(result.current.entries[1].setup).toMatchObject({ label: "Installing", disabled: true });
    expect(result.current.entries[2].setup).not.toHaveProperty("disabled");

    await act(async () => install.reject(new Error("The download failed.")));
    expect(toast.error).toHaveBeenCalledWith("The download failed.");
    expect(result.current.entries[1].setup).toMatchObject({ label: "Install bridge", disabled: false });
  });

  it("offers Retry when the catalog cannot be read", async () => {
    vi.mocked(acpCatalog).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([agent()]);
    const { result } = renderHook(() => useAcpPickerSource("paper"), { wrapper });
    await waitFor(() => expect(result.current.state).toBe("error"));
    expect(result.current.entries).toEqual([]);
    expect(result.current.retry?.label).toBe("Retry");

    act(() => result.current.retry?.run());
    await waitFor(() => expect(result.current.state).toBe("ready"));
    expect(result.current.entries.map((entry) => entry.id)).toEqual(["acp:fixture"]);
    expect(result.current).not.toHaveProperty("retry");
  });

  it("lists no agents and reads nothing without a project", () => {
    const { result } = renderHook(() => useAcpPickerSource(null), { wrapper });
    expect(result.current).toMatchObject({ id: "acp", entries: [], state: "ready" });
    expect(acpCatalog).not.toHaveBeenCalled();
  });

  it("shows the models of the slot's conversation and says when the others appear", async () => {
    const codex = session("saved", {
      agentId: "fixture",
      controls: {
        models: [], modelId: null, modelConfigId: null,
        options: [
          selectOption("model", "Model", "model", "gpt-5.5", [
            choice("gpt-5.5", "GPT-5.5", { group: "OpenAI" }),
            choice("gpt-5.5-mini", "GPT-5.5 mini", { description: "Faster" }),
            choice("o9", "o9", { group: "Lab", blocked: true }),
            choice("local", "Local model", { group: "Local" }),
          ]),
        ],
      },
    });
    useAcpSessionsStore.setState({ sessions: { saved: codex }, activeByProject: { paper: "saved" } });
    const { result } = renderHook(() => useAcpPickerSource("paper"), { wrapper });
    await waitFor(() => expect(result.current.state).toBe("ready"));

    expect(result.current.groupsFor("acp:fixture")).toEqual([
      {
        id: "fixture:0",
        heading: "OpenAI",
        models: [
          { id: "gpt-5.5", name: "GPT-5.5", testId: "acp-model-gpt-5.5" },
          { id: "gpt-5.5-mini", name: "GPT-5.5 mini", description: "Faster", testId: "acp-model-gpt-5.5-mini" },
        ],
      },
      { id: "fixture:1", heading: "Local", models: [{ id: "local", name: "Local model", testId: "acp-model-local" }] },
    ]);
    expect(result.current.noteFor?.("acp:fixture")).toBeNull();
    expect(result.current.groupsFor("acp:claude")).toBe("after-start");
    expect(result.current.noteFor?.("acp:claude")).toBeNull();
    expect(result.current.groupsFor("missing")).toBe("after-start");
  });

  it("keeps the agent's start row while its own session connects or waits for sign-in with no models yet", async () => {
    for (const status of ["connecting", "auth_required"] as const) {
      useAcpSessionsStore.setState({
        sessions: { warm: session("warm", { status, controls: { models: [], modelId: null, modelConfigId: null } }) },
        activeByProject: { paper: "warm" },
      });
      const { result, unmount } = renderHook(() => useAcpPickerSource("paper"), { wrapper });
      await waitFor(() => expect(result.current.state).toBe("ready"));
      expect(result.current.groupsFor("acp:fixture")).toBe("after-start");
      unmount();
    }
  });

  it("says the models appear once a ready agent runs, and when the agent picks the model itself", async () => {
    useAcpSessionsStore.setState({
      sessions: { saved: session("saved", { controls: { models: [], modelId: null, modelConfigId: null } }) },
      activeByProject: { paper: "saved" },
    });
    const other = agent("other", { definition: { ...agent().definition, id: "other", name: "Other CLI" } });
    vi.mocked(acpCatalog).mockResolvedValue([agent(), other]);
    const { result } = renderHook(() => useAcpPickerSource("paper"), { wrapper });
    await waitFor(() => expect(result.current.state).toBe("ready"));

    expect(result.current.groupsFor("acp:fixture")).toEqual([]);
    expect(result.current.noteFor?.("acp:fixture")).toBe("Model managed by the agent");
    expect(result.current.groupsFor("acp:other")).toBe("after-start");
    expect(result.current.noteFor?.("acp:other")).toBe("Models appear once Other CLI is running.");
  });
});

describe("the model list before an agent runs", () => {
  const other = agent("other", { definition: { ...agent().definition, id: "other", name: "Other CLI" } });

  beforeEach(() => {
    vi.mocked(acpCatalog).mockResolvedValue([agent(), other]);
  });

  it("lists the catalog's models, folds the 1M twin into its plain row and says when the list was read", async () => {
    client.setQueryData(["acp", "models", "other"], probed("other"));
    const { result } = renderHook(() => useAcpPickerSource("paper"), { wrapper });
    await waitFor(() => expect(result.current.state).toBe("ready"));
    await waitFor(() => expect(result.current.groupsFor("acp:other")).not.toBe("after-start"));
    expect(result.current.groupsFor("acp:other")).toEqual([
      {
        id: "other:0",
        models: [
          { id: "opus", name: "Opus", testId: "acp-model-opus" },
          { id: "haiku", name: "Haiku", testId: "acp-model-haiku" },
        ],
      },
    ]);
    expect(result.current.noteFor?.("acp:other")).toBe("Last updated 5 minutes ago.");
    expect(result.current.noteFor?.("acp:fixture")).toBe("Models appear once Research CLI is running.");
  });

  it("says while it checks and when the check fails, and lets the running conversation's own list win", async () => {
    const check = deferred<AcpModelCatalog>();
    void client.fetchQuery({ queryKey: ["acp", "models", "fixture"], queryFn: () => check.promise }).catch(() => undefined);
    const { result } = renderHook(() => useAcpPickerSource("paper"), { wrapper });
    await waitFor(() => expect(result.current.noteFor?.("acp:fixture")).toBe("Checking for models\u2026"));
    await act(async () => check.reject(new Error("offline")));
    await waitFor(() => expect(result.current.noteFor?.("acp:fixture")).toBe("Couldn't update the model list."));
    client.setQueryData(["acp", "models", "fixture"], probed("fixture", { error: "The agent did not answer." }));
    await waitFor(() => expect(result.current.groupsFor("acp:fixture")).not.toBe("after-start"));
    expect(result.current.noteFor?.("acp:fixture")).toBe("Couldn't update the model list.");

    act(() => useAcpSessionsStore.setState({ sessions: { saved: session() }, activeByProject: { paper: "saved" } }));
    await waitFor(() => expect(result.current.noteFor?.("acp:fixture")).toBeNull());
    expect(result.current.groupsFor("acp:fixture")).toEqual([
      { id: "fixture:0", models: [{ id: "first", name: "First model", testId: "acp-model-first" }, { id: "chosen", name: "Chosen model", testId: "acp-model-chosen" }] },
    ]);
  });

  it("offers the start row for an agent whose probe found options but no models", async () => {
    client.setQueryData(["acp", "models", "other"], probed("other", {
      models: [],
      options: [selectOption("mode", "Mode", "mode", "agent", [choice("agent", "Agent"), choice("plan", "Plan")])],
    }));
    const { result } = renderHook(() => useAcpPickerSource("paper"), { wrapper });
    await waitFor(() => expect(result.current.state).toBe("ready"));
    await waitFor(() => expect(result.current.noteFor?.("acp:other")).toBe("Model managed by the agent"));
    expect(result.current.groupsFor("acp:other")).toBe("after-start");
  });

  it("keeps the remembered choice over the catalog's default", async () => {
    client.setQueryData(["acp", "models", "other"], probed("other", { checkedAt: null }));
    const remembered = () => ({ models: [{ modelId: "haiku", name: "Haiku" }], modelId: "haiku", modelConfigId: null });
    const { result } = renderHook(() => useAcpPickerSource("paper", remembered), { wrapper });
    await waitFor(() => expect(result.current.groupsFor("acp:other")).not.toBe("after-start"));
    expect(result.current.noteFor?.("acp:other")).toBeNull();
  });
});

describe("the agents shown in the picker", () => {
  const other = agent("other", { definition: { ...agent().definition, id: "other", name: "Other CLI" } });
  const third = agent("third", { definition: { ...agent().definition, id: "third", name: "Third CLI" } });

  it("leaves hidden agents out and follows the chosen order, then the catalog's", async () => {
    vi.mocked(acpCatalog).mockResolvedValue([agent(), other, third, claude]);
    vi.mocked(acpPreferences).mockResolvedValue({ ...PREFERENCES, hiddenAgents: ["other"], agentOrder: ["claude", "third"] });
    const { result } = renderHook(() => useAcpPickerSource("paper"), { wrapper });
    await waitFor(() => expect(result.current.entries.map((entry) => entry.id)).toEqual(["acp:claude", "acp:third", "acp:fixture"]));
  });

  it("keeps a hidden agent while it runs the current conversation", async () => {
    vi.mocked(acpCatalog).mockResolvedValue([agent(), other]);
    vi.mocked(acpPreferences).mockResolvedValue({ ...PREFERENCES, hiddenAgents: ["fixture", "other"] });
    useAcpSessionsStore.setState({ sessions: { saved: session() }, activeByProject: { paper: "saved" } });
    const { result } = renderHook(() => useAcpPickerSource("paper"), { wrapper });
    await waitFor(() => expect(result.current.entries.map((entry) => entry.id)).toEqual(["acp:fixture"]));
    act(() => useAcpSessionsStore.setState({ activeByProject: {} }));
    await waitFor(() => expect(result.current.entries).toEqual([]));
  });

  it("follows a change saved in Settings", async () => {
    vi.mocked(acpCatalog).mockResolvedValue([agent(), other]);
    vi.mocked(acpSetPreferences).mockImplementation(async (saved) => saved);
    const changed = vi.fn();
    window.addEventListener(ACP_PREFERENCES_CHANGED, changed);
    const { result } = renderHook(() => ({ source: useAcpPickerSource("paper"), settings: useAcpPreferences() }), { wrapper });
    await waitFor(() => expect(result.current.settings.prefs).not.toBeNull());
    await waitFor(() => expect(result.current.source.entries).toHaveLength(2));
    act(() => result.current.settings.change({ hiddenAgents: ["fixture"], agentOrder: ["other"] }));
    await waitFor(() => expect(result.current.source.entries.map((entry) => entry.id)).toEqual(["acp:other"]));
    await waitFor(() => expect(changed).toHaveBeenCalledOnce());
    window.removeEventListener(ACP_PREFERENCES_CHANGED, changed);
  });
});

describe("the models of a CLI conversation", () => {
  it("reads the agent's model option first and its plain model list otherwise", () => {
    const config = selectOption("model", "Model", "model", "b", [choice("a", "Alpha", { group: "Lab" }), choice("b", "Beta", { blocked: true })]);
    const options = session("saved", { controls: { models: [{ modelId: "old", name: "Old" }], modelId: "old", modelConfigId: null, options: [config] } });
    expect(modelConfigOption(options.controls)).toBe(config);
    expect(sessionModelChoices(options.controls)).toEqual([
      { id: "a", name: "Alpha", description: null, group: "Lab", blocked: false },
      { id: "b", name: "Beta", description: null, group: null, blocked: true },
    ]);
    expect(modelConfigOption(session().controls)).toBeUndefined();
    expect(sessionModelChoices(session().controls)).toEqual([
      { id: "first", name: "First model", description: null, group: null, blocked: false },
      { id: "chosen", name: "Chosen model", description: null, group: null, blocked: false },
    ]);
  });
});
