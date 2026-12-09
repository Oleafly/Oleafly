import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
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
}));
vi.mock("@/lib/toast", () => ({ toast: { error: vi.fn() } }));

import { acpCatalog, acpInstall } from "@/lib/acp";
import { toast } from "@/lib/toast";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import { useSettingsStore } from "@/store/settings";
import { agent, choice, deferred, selectOption, session } from "./tests/ui-fixtures";
import { modelConfigOption, sessionModelChoices, useAcpPickerSource } from "./acp-picker-source";

afterAll(restore);

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return createElement(QueryClientProvider, { client }, children);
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
