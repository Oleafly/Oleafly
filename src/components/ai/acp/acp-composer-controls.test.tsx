import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement, ReactNode } from "react";

const { restore } = await vi.hoisted(async () => {
  vi.resetModules();
  const { initTestI18n, installUiDom } = await import("./tests/ui-fixtures");
  await initTestI18n();
  return installUiDom();
});
vi.mock("@/lib/acp", async (original) => ({
  ...await original<typeof import("@/lib/acp")>(),
  acpCatalog: vi.fn(),
  acpPreferences: vi.fn(),
  acpRefreshModels: vi.fn(),
  acpSetConfigOption: vi.fn(),
  acpSetLaunchOptions: vi.fn(),
  acpSetModel: vi.fn(),
}));
vi.mock("@/components/ai/model-picker/configured-groups", () => ({ useConfiguredBuiltInGroups: () => [] }));
vi.mock("./acp-controls", async (original) => {
  const actual = await original<typeof import("./acp-controls")>();
  return { ...actual, groupControls: vi.fn(actual.groupControls) };
});

import type { AssistantModelPickerProps } from "@/components/ai/assistant-contracts";
import {
  acpCatalog, acpPreferences, acpSetConfigOption, acpSetLaunchOptions, type AcpConfigOption, type AcpSession,
  type AcpSnapshot,
} from "@/lib/acp";
import { MODEL_CHOICE, useAcpAgentMemory } from "@/store/acp-agent-memory";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import { useAcpComposerControls } from "./acp-composer-controls";
import { groupControls } from "./acp-controls";
import { agent, choice, claudeOptions, selectOption, session } from "./tests/ui-fixtures";

afterAll(restore);
afterEach(cleanup);

type Controls = AcpSession["controls"];

let client: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function claudeControls(model: string, effort = "medium"): Controls {
  const options: AcpConfigOption[] = claudeOptions().map((option) => {
    if (option.id === "model") {
      return selectOption("model", "Model", "model", model, [
        choice("default", "Default (recommended)"), choice("opus", "Opus"), choice("opus[1m]", "Opus (1M context)"),
        choice("sonnet", "Sonnet"), choice("sonnet[1m]", "Sonnet (1M context)"), choice("haiku", "Haiku"),
      ]);
    }
    if (option.id === "effort") {
      return selectOption("effort", "Effort", "thought_level", effort, ["default", "low", "medium", "high"].map((level) => choice(level, level)));
    }
    return option;
  });
  const models = options[0].kind.type === "select" ? options[0].kind.options.map((entry) => ({ modelId: entry.value, name: entry.name })) : [];
  return { models, modelId: model, modelConfigId: "model", options };
}

function live(extra: Partial<AcpSession> = {}): AcpSession {
  return session("saved", { controls: claudeControls("opus"), ...extra });
}

function snapshotOf(value: AcpSession): AcpSnapshot {
  return { session: value, permissions: [] };
}

function controlsHook(initial: AcpSession | undefined) {
  const onError = vi.fn();
  const hook = renderHook(({ shown }: { shown: AcpSession | undefined }) => useAcpComposerControls({
    projectId: "paper",
    slot: "paper",
    session: shown,
    agent: agent(),
    agentId: "fixture",
    agentName: "Claude Code",
    connecting: false,
    running: shown?.status === "running",
    composerId: "composer",
    onError,
  }), { wrapper, initialProps: { shown: initial } });
  return { ...hook, onError };
}

function picker(pickers: ReturnType<typeof useAcpComposerControls>["pickers"], id: string) {
  const found = pickers.find((control) => control.id === id);
  if (!found) throw new Error(`No ${id} control.`);
  return found;
}

async function chooseIn(control: ReturnType<typeof picker>, testId: string, role: "menuitemradio" | "radio", name: string) {
  const view = render(control.render());
  fireEvent.pointerDown(screen.getByTestId(testId), { button: 0, ctrlKey: false, pointerType: "mouse" });
  const menu = await screen.findByRole("menu");
  fireEvent.click(await within(menu).findByRole(role, { name }));
  return { menu, close: () => view.unmount() };
}

function pickerModel(result: { current: ReturnType<typeof useAcpComposerControls> }) {
  return (result.current.leading as ReactElement<AssistantModelPickerProps>).props.model;
}

function store(value: AcpSession | undefined) {
  useAcpSessionsStore.setState({
    sessions: value ? { [value.id]: value } : {},
    activeByProject: value ? { paper: value.id } : {},
    composers: {},
  });
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.mocked(acpCatalog).mockReset().mockResolvedValue([agent()]);
  vi.mocked(acpPreferences).mockReset().mockResolvedValue({ experimentalV2: false, experimentalProviders: false, inactivityMinutes: 30 });
  vi.mocked(acpSetConfigOption).mockReset();
  vi.mocked(acpSetLaunchOptions).mockReset();
  vi.mocked(groupControls).mockClear();
  useAcpAgentMemory.setState({ controls: {}, chosen: {} });
  store(undefined);
});

describe("the context window row", () => {
  it("switches a running conversation to the 1M twin of its model", async () => {
    const current = live();
    store(current);
    const longer = live({ controls: claudeControls("opus[1m]") });
    vi.mocked(acpSetConfigOption).mockResolvedValueOnce(snapshotOf(longer));
    const { result } = controlsHook(current);
    const window = picker(result.current.pickers, "context-window");
    expect(result.current.pickers.map((control) => control.id).slice(0, 3)).toEqual(["effort", "context-window", "access"]);
    await chooseIn(window, "acp-context-window-picker", "menuitemradio", "1M tokens");
    await waitFor(() => expect(acpSetConfigOption).toHaveBeenCalledExactlyOnceWith("paper", "saved", "model", "opus[1m]"));
    await waitFor(() => expect(useAcpSessionsStore.getState().sessions.saved?.controls.modelId).toBe("opus[1m]"));
  });

  it("keeps a choice made before the agent starts, and starts new conversations on 200k", async () => {
    useAcpAgentMemory.setState({ controls: { fixture: claudeControls("opus[1m]") } });
    const { result } = controlsHook(undefined);
    expect(pickerModel(result)).toMatchObject({ selectedModelId: "opus", selectedLabel: "Opus" });
    const first = await chooseIn(picker(result.current.pickers, "context-window"), "acp-context-window-picker", "menuitemradio", "1M tokens");
    expect(useAcpAgentMemory.getState().chosen.paper).toEqual({ agentId: "fixture", values: { [MODEL_CHOICE]: "opus[1m]" } });
    expect(acpSetConfigOption).not.toHaveBeenCalled();
    first.close();
    render(picker(result.current.pickers, "context-window").render());
    expect(screen.getByTestId("acp-context-window-picker")).toHaveAccessibleName("Context window: 1M tokens");
  });

  it("keeps 1M when another model with a twin is picked", async () => {
    const current = live({ controls: claudeControls("opus[1m]") });
    store(current);
    vi.mocked(acpSetConfigOption).mockResolvedValue(snapshotOf(current));
    const { result } = controlsHook(current);
    await waitFor(() => expect(pickerModel(result).sources[1].entries).toHaveLength(1));
    act(() => pickerModel(result).onPick("acp:fixture", "sonnet"));
    await waitFor(() => expect(acpSetConfigOption).toHaveBeenCalledExactlyOnceWith("paper", "saved", "model", "sonnet[1m]"));
    act(() => pickerModel(result).onPick("acp:fixture", "haiku"));
    await waitFor(() => expect(acpSetConfigOption).toHaveBeenLastCalledWith("paper", "saved", "model", "haiku"));
  });
});

describe("the auto-compact row", () => {
  it("sets the threshold through the launch options and shows the new snapshot", async () => {
    const launch = { autoCompactTokens: null, autoCompactSupported: true, pending: false };
    const current = live({ launch, usage: { contextSize: 200_000 } });
    store(current);
    const pending = live({ launch: { ...launch, autoCompactTokens: 100_000, pending: true }, usage: { contextSize: 200_000 } });
    vi.mocked(acpSetLaunchOptions).mockResolvedValueOnce(snapshotOf(pending));
    const { result, rerender } = controlsHook(current);
    const first = await chooseIn(picker(result.current.pickers, "auto-compact"), "acp-auto-compact-picker", "menuitemradio", "At 100,000 tokens");
    expect(first.menu).toHaveTextContent("Oleafly restarts Claude Code and resumes this conversation.");
    await waitFor(() => expect(acpSetLaunchOptions).toHaveBeenCalledExactlyOnceWith("paper", "saved", { autoCompactTokens: 100_000 }));
    await waitFor(() => expect(useAcpSessionsStore.getState().sessions.saved?.launch?.pending).toBe(true));
    first.close();
    rerender({ shown: pending });
    await chooseIn(picker(result.current.pickers, "auto-compact"), "acp-auto-compact-picker", "menuitemradio", "At 100,000 tokens");
    expect(acpSetLaunchOptions).toHaveBeenCalledOnce();
  });

  it("is missing until the agent supports it and reports its window", () => {
    const { result } = controlsHook(live());
    expect(result.current.pickers.some((control) => control.id === "auto-compact")).toBe(false);
  });
});

describe("the effort card during a turn", () => {
  it("queues a pick, shows it with its note and applies it once the turn ends", async () => {
    const running = live({ status: "running" });
    store(running);
    vi.mocked(acpSetConfigOption).mockResolvedValue(snapshotOf(live({ controls: claudeControls("opus", "high") })));
    const { result, rerender } = controlsHook(running);
    const first = await chooseIn(picker(result.current.pickers, "effort"), "acp-effort-picker", "radio", "High");
    fireEvent.click(screen.getByRole("switch", { name: "Fast" }));
    expect(useAcpAgentMemory.getState().chosen.paper).toEqual({
      agentId: "fixture", values: { effort: "high", fast: { type: "boolean", value: true } },
    });
    expect(acpSetConfigOption).not.toHaveBeenCalled();
    first.close();

    const view = render(picker(result.current.pickers, "effort").render());
    fireEvent.pointerDown(screen.getByTestId("acp-effort-picker"), { button: 0, ctrlKey: false, pointerType: "mouse" });
    const card = await screen.findByRole("menu");
    expect(await within(card).findByRole("radio", { name: "High" })).toHaveAttribute("aria-checked", "true");
    expect(card).toHaveTextContent("Applies after this turn.");
    expect(within(card).getByRole("button", { name: "Use model default" })).toBeEnabled();
    view.unmount();

    const ready = live();
    store(ready);
    rerender({ shown: ready });
    await waitFor(() => expect(acpSetConfigOption).toHaveBeenCalledWith("paper", "saved", "effort", "high"));
    await waitFor(() => expect(acpSetConfigOption).toHaveBeenCalledWith("paper", "saved", "fast", { type: "boolean", value: true }));
    expect(useAcpAgentMemory.getState().chosen.paper).toBeUndefined();
  });

  it("drops a queued pick when the conversation ends instead", async () => {
    const running = live({ status: "running" });
    store(running);
    const { result, rerender } = controlsHook(running);
    await chooseIn(picker(result.current.pickers, "effort"), "acp-effort-picker", "radio", "Low");
    expect(useAcpAgentMemory.getState().chosen.paper?.values).toEqual({ effort: "low" });
    rerender({ shown: live({ status: "cancelling" }) });
    expect(useAcpAgentMemory.getState().chosen.paper?.values).toEqual({ effort: "low" });
    const failed = live({ status: "failed" });
    store(failed);
    rerender({ shown: failed });
    await waitFor(() => expect(useAcpAgentMemory.getState().chosen.paper).toBeUndefined());
    expect(acpSetConfigOption).not.toHaveBeenCalled();
  });

  it("drops a queued pick when the slot moves to another conversation", async () => {
    const running = live({ status: "running" });
    store(running);
    const { result, rerender } = controlsHook(running);
    await chooseIn(picker(result.current.pickers, "effort"), "acp-effort-picker", "radio", "Low");
    const next = session("next", { controls: claudeControls("opus") });
    store(next);
    rerender({ shown: next });
    await waitFor(() => expect(useAcpAgentMemory.getState().chosen.paper).toBeUndefined());
  });

  it("sends a pick at once when the agent is ready", async () => {
    const current = live();
    store(current);
    vi.mocked(acpSetConfigOption).mockResolvedValue(snapshotOf(current));
    const { result } = controlsHook(current);
    expect(result.current.pickers.some((control) => control.id === "option-fast")).toBe(false);
    const { menu } = await chooseIn(picker(result.current.pickers, "effort"), "acp-effort-picker", "radio", "High");
    await waitFor(() => expect(acpSetConfigOption).toHaveBeenCalledExactlyOnceWith("paper", "saved", "effort", "high"));
    fireEvent.click(within(menu).getByRole("button", { name: "Use model default" }));
    await waitFor(() => expect(acpSetConfigOption).toHaveBeenLastCalledWith("paper", "saved", "effort", "default"));
  });
});

describe("the approval mode and a refused change", () => {
  it("changes the mode and shows the agent's refusal", async () => {
    const current = live();
    store(current);
    vi.mocked(acpSetConfigOption).mockRejectedValueOnce(new Error("Plan mode is not available here."));
    const { result, onError } = controlsHook(current);
    await chooseIn(picker(result.current.pickers, "access"), "acp-mode-picker", "menuitemradio", "Plan");
    await waitFor(() => expect(onError).toHaveBeenLastCalledWith("Plan mode is not available here."));
    expect(acpSetConfigOption).toHaveBeenCalledExactlyOnceWith("paper", "saved", "mode", "plan");
  });
});

describe("the control groups", () => {
  it("groups the controls once per change", async () => {
    const current = live();
    store(current);
    const { rerender } = controlsHook(current);
    await waitFor(() => expect(acpCatalog).toHaveBeenCalled());
    expect(groupControls).toHaveBeenCalledOnce();
    rerender({ shown: current });
    expect(groupControls).toHaveBeenCalledOnce();
    rerender({ shown: live({ controls: claudeControls("sonnet") }) });
    expect(groupControls).toHaveBeenCalledTimes(2);
  });
});
