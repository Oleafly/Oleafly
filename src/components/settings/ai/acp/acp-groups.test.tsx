import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const { restore } = await vi.hoisted(async () => {
  vi.resetModules();
  const { initTestI18n, installUiDom } = await import("@/components/ai/acp/tests/ui-fixtures");
  await initTestI18n();
  return installUiDom();
});

vi.mock("@/lib/acp", async (original) => ({
  ...await original<typeof import("@/lib/acp")>(),
  acpPreferences: vi.fn(),
  acpSetPreferences: vi.fn(),
  acpAgentPreferences: vi.fn(),
  acpSetAgentPreference: vi.fn(),
  acpProviderChoices: vi.fn(),
  acpAgentUpdates: vi.fn(),
  acpUpdateAgent: vi.fn(),
}));

import {
  acpAgentPreferences, acpAgentUpdates, acpPreferences, acpProviderChoices, acpSetAgentPreference, acpSetPreferences, acpUpdateAgent,
  type AcpAgentStatus, type AcpAgentUpdate, type AcpPreferences,
} from "@/lib/acp";
import { agent, deferred } from "@/components/ai/acp/tests/ui-fixtures";
import { installIntersectionObserverStub, type IntersectionObserverStub } from "@/components/ui/test-intersection-observer";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };
import { AcpAgentPreferenceSections } from "./AcpAgentPreferenceSections";
import { AcpPerformanceSection } from "./AcpPerformanceSection";
import { AcpPickerSection } from "./AcpPickerSection";
import { AcpUpdatesSection } from "./AcpUpdatesSection";
import { useAcpPreferences } from "./agent-preferences";

const copy = enSettings.ai.agents;
const fill = (template: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((text, [key, value]) => text.replace(`{{${key}}}`, String(value)), template);

const prefs = (overrides: Partial<AcpPreferences> = {}): AcpPreferences => ({
  experimentalV2: false, experimentalProviders: false, inactivityMinutes: 20, ...overrides,
});

function storePreferences(initial: AcpPreferences) {
  let stored = initial;
  vi.mocked(acpPreferences).mockImplementation(async () => stored);
  vi.mocked(acpSetPreferences).mockImplementation(async (value) => {
    stored = value;
    return value;
  });
  return () => stored;
}

function cliAgent(id: string, name: string, overrides: Partial<AcpAgentStatus> = {}): AcpAgentStatus {
  return agent(id, {
    definition: { ...agent().definition, id, name, builtin: true },
    cli: { command: id, displayName: name, path: `/usr/local/bin/${id}`, version: "1.0.0", signInCommand: `${id} login` },
    ...overrides,
  });
}

const claude = cliAgent("claude", "Claude Code");
const codex = cliAgent("codex", "Codex", {
  installed: false,
  cli: { command: "codex", displayName: "Codex", path: null, version: null, signInCommand: "codex login" },
});
const gemini = cliAgent("gemini", "Gemini CLI", { installed: false, canInstall: true });
const stranded = cliAgent("pi", "Pi", { installed: false, canInstall: false, cli: null });

const update = (overrides: Partial<AcpAgentUpdate> = {}): AcpAgentUpdate => ({
  agentId: "claude", installed: "2.1.0", latest: "2.1.1", source: "npm",
  command: "npm install -g @anthropic-ai/claude-code@2.1.1 --prefix /opt/homebrew", oneClick: true, ...overrides,
});

let observer: IntersectionObserverStub;

beforeEach(() => {
  vi.resetAllMocks();
  observer = installIntersectionObserverStub(() => true);
  useAcpSessionsStore.setState({ refreshCatalog: vi.fn(async () => true) });
});
afterEach(async () => {
  cleanup();
  observer.restore();
  vi.useRealTimers();
  await new Promise((resolve) => setTimeout(resolve, 0));
});
afterAll(restore);

describe("Shared agent preferences", () => {
  it("keeps a change made in one group when another group saves", async () => {
    const stored = storePreferences(prefs());
    vi.mocked(acpAgentUpdates).mockResolvedValue([]);
    render(
      <>
        <AcpPerformanceSection />
        <AcpUpdatesSection catalog={[]} busy={false} onInstallBridge={vi.fn()} />
      </>,
    );
    const responsive = await screen.findByRole("switch", { name: copy.performance.lowerPriority.label });
    await waitFor(() => expect(responsive).not.toHaveAttribute("aria-disabled"));
    expect(responsive).toHaveAttribute("aria-checked", "true");
    fireEvent.click(responsive);
    fireEvent.click(screen.getByRole("switch", { name: copy.updates.automatic.label }));
    await waitFor(() => expect(stored()).toEqual(prefs({ lowerAgentPriority: false, checkAgentUpdates: false })));
    expect(acpPreferences).toHaveBeenCalledTimes(1);
    expect(responsive).toHaveAttribute("aria-checked", "false");
  });

  it("says why the preferences could not be read or saved", async () => {
    vi.mocked(acpPreferences).mockRejectedValueOnce(new Error("Settings are locked."));
    render(<AcpPerformanceSection />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Settings are locked.");
    expect(screen.getByRole("switch", { name: copy.performance.lowerPriority.label })).toHaveAttribute("aria-disabled", "true");
    cleanup();
    vi.mocked(acpPreferences).mockResolvedValue(prefs({ lowerAgentPriority: true }));
    vi.mocked(acpSetPreferences).mockRejectedValue(new Error("Disk full."));
    render(<AcpPerformanceSection />);
    const responsive = screen.getByRole("switch", { name: copy.performance.lowerPriority.label });
    await waitFor(() => expect(responsive).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(responsive);
    expect(await screen.findByRole("alert")).toHaveTextContent("Disk full.");
    expect(responsive).toHaveAttribute("aria-checked", "true");
  });

  it("keeps the change on screen when the save and the reload both fail", async () => {
    vi.mocked(acpPreferences).mockResolvedValueOnce(prefs()).mockRejectedValue(new Error("Settings are locked."));
    vi.mocked(acpSetPreferences).mockRejectedValue(new Error("Disk full."));
    render(<AcpPerformanceSection />);
    const responsive = screen.getByRole("switch", { name: copy.performance.lowerPriority.label });
    await waitFor(() => expect(responsive).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(responsive);
    expect(await screen.findByRole("alert")).toHaveTextContent("Disk full.");
    expect(acpPreferences).toHaveBeenCalledTimes(2);
  });

  it("ignores a change before the preferences arrive and an answer that comes after the page closed", async () => {
    const failed = deferred<AcpPreferences>();
    vi.mocked(acpPreferences).mockReturnValueOnce(failed.promise);
    render(<AcpPerformanceSection />);
    cleanup();
    await act(async () => failed.reject(new Error("Too late.")));
    const first = deferred<AcpPreferences>();
    vi.mocked(acpPreferences).mockReturnValueOnce(first.promise);
    let change: (patch: Partial<AcpPreferences>) => void = () => {};
    function Probe() {
      change = useAcpPreferences().change;
      return null;
    }
    render(<Probe />);
    change({ lowerAgentPriority: false });
    cleanup();
    await act(async () => first.resolve(prefs()));
    expect(acpSetPreferences).not.toHaveBeenCalled();
    vi.mocked(acpPreferences).mockResolvedValue(prefs({ lowerAgentPriority: false }));
    render(<AcpPerformanceSection />);
    await waitFor(() =>
      expect(screen.getByRole("switch", { name: copy.performance.lowerPriority.label })).toHaveAttribute("aria-checked", "false"),
    );
  });
});

describe("In the model picker", () => {
  const catalog = [claude, codex, gemini, stranded];

  const picker = (
    <AcpPickerSection catalog={catalog}>
      {(agent, { nameId, handle, toggle }) => (
        <div>
          {handle}
          <span id={nameId}>{agent.definition.name}</span>
          {toggle}
        </div>
      )}
    </AcpPickerSection>
  );

  async function renderPicker(saved: AcpPreferences = prefs()) {
    const stored = storePreferences(saved);
    render(picker);
    await waitFor(() => expect(screen.getAllByRole("switch")[0]).toBeEnabled());
    return { stored };
  }

  const names = () =>
    screen.getAllByRole("button", { name: /^Reorder / }).map((button) => button.getAttribute("aria-label"));

  it("lists every agent in the saved order", async () => {
    await renderPicker(prefs({ agentOrder: ["gemini", "claude"] }));
    expect(screen.getByText(fill(copy.picker.installed_other, { count: 1 }))).toBeInTheDocument();
    expect(screen.getByText(copy.picker.description)).toBeInTheDocument();
    expect(names()).toEqual(["Reorder Gemini CLI", "Reorder Claude Code", "Reorder Codex", "Reorder Pi"]);
  });

  it("hides an agent from the model picker and shows it again", async () => {
    const { stored } = await renderPicker(prefs({ hiddenAgents: ["codex"] }));
    const codexSwitch = within(screen.getByTestId("acp-picker-codex")).getByRole("switch", { name: copy.picker.show });
    expect(codexSwitch).toHaveAttribute("aria-checked", "false");
    expect(codexSwitch).toHaveAccessibleDescription("Codex");
    const claudeSwitch = within(screen.getByTestId("acp-picker-claude")).getByRole("switch", { name: copy.picker.show });
    expect(claudeSwitch).toHaveAttribute("aria-checked", "true");
    fireEvent.click(claudeSwitch);
    await waitFor(() => expect(stored().hiddenAgents).toEqual(["codex", "claude"]));
    fireEvent.click(codexSwitch);
    await waitFor(() => expect(stored().hiddenAgents).toEqual(["claude"]));
    expect(codexSwitch).toHaveAttribute("aria-checked", "true");
  });

  it("moves an agent with Alt and the arrow keys and keeps focus on it", async () => {
    const { stored } = await renderPicker();
    const handle = screen.getByRole("button", { name: "Reorder Claude Code" });
    expect(handle).toHaveAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
    handle.focus();
    fireEvent.keyDown(handle, { key: "ArrowUp", altKey: true });
    fireEvent.keyDown(handle, { key: "ArrowDown" });
    expect(acpSetPreferences).not.toHaveBeenCalled();
    fireEvent.keyDown(handle, { key: "ArrowDown", altKey: true });
    await waitFor(() => expect(stored().agentOrder).toEqual(["codex", "claude", "gemini", "pi"]));
    await waitFor(() => expect(names()).toEqual(["Reorder Codex", "Reorder Claude Code", "Reorder Gemini CLI", "Reorder Pi"]));
    expect(screen.getByRole("button", { name: "Reorder Claude Code" })).toHaveFocus();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Reorder Pi" }), { button: 0, clientX: 4, clientY: 4 });
    fireEvent.pointerUp(window, { button: 0, clientX: 4, clientY: 4 });
    expect(stored().agentOrder).toEqual(["codex", "claude", "gemini", "pi"]);
  });

  it("says why a picker change was not saved", async () => {
    await renderPicker();
    vi.mocked(acpSetPreferences).mockRejectedValue(new Error("Disk full."));
    fireEvent.click(within(screen.getByTestId("acp-picker-claude")).getByRole("switch", { name: copy.picker.show }));
    expect(await within(screen.getByTestId("acp-picker")).findByRole("alert")).toHaveTextContent("Disk full.");
  });

  it("moves an agent by dragging its handle", async () => {
    const { stored } = await renderPicker();
    const handle = screen.getByRole("button", { name: "Reorder Claude Code" });
    fireEvent.pointerDown(handle, { button: 0, clientX: 4, clientY: 4 });
    fireEvent.pointerMove(window, { clientX: 4, clientY: 80, buttons: 1 });
    expect(screen.getByTestId("acp-picker-claude")).toHaveClass("opacity-60");
    fireEvent.pointerUp(window, { clientX: 4, clientY: 80 });
    await waitFor(() => expect(stored().agentOrder).toEqual(["codex", "gemini", "pi", "claude"]));
    expect(screen.getByTestId("acp-picker-claude")).not.toHaveClass("opacity-60");
  });

  it("waits for the preferences before the rows can change", async () => {
    vi.mocked(acpPreferences).mockReturnValue(new Promise(() => {}));
    render(picker);
    expect(screen.getByRole("button", { name: "Reorder Claude Code" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reorder Claude Code" })).not.toHaveAttribute("aria-keyshortcuts");
    fireEvent.keyDown(screen.getByRole("button", { name: "Reorder Claude Code" }), { key: "ArrowDown", altKey: true });
    expect(within(screen.getByTestId("acp-picker-claude")).getByRole("switch")).toBeDisabled();
  });
});

describe("Agent updates", () => {
  const catalog = [claude, cliAgent("codex", "Codex"), cliAgent("gemini", "Gemini CLI")];

  function renderUpdates(saved: AcpPreferences = prefs(), list: readonly AcpAgentStatus[] = catalog, onInstallBridge = vi.fn()) {
    storePreferences(saved);
    render(<AcpUpdatesSection catalog={list} busy={false} onInstallBridge={onInstallBridge} />);
    return onInstallBridge;
  }

  const status = () => screen.getByTestId("acp-updates-status");

  it("checks only once the group is on screen, then every hour", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    observer.setVisible(() => false);
    vi.mocked(acpAgentUpdates).mockResolvedValue([]);
    renderUpdates();
    await waitFor(() => expect(screen.getByRole("switch", { name: copy.updates.automatic.label })).not.toHaveAttribute("aria-disabled"));
    expect(acpAgentUpdates).not.toHaveBeenCalled();
    expect(status()).toHaveTextContent(copy.updates.status.notChecked);
    act(() => observer.setVisible(() => true));
    await waitFor(() => expect(acpAgentUpdates).toHaveBeenCalledWith(false));
    expect(await within(status()).findByText(copy.updates.status.upToDate)).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(60 * 60 * 1000); });
    await waitFor(() => expect(acpAgentUpdates).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole("switch", { name: copy.updates.automatic.label }));
    act(() => { vi.advanceTimersByTime(60 * 60 * 1000); });
    expect(acpAgentUpdates).toHaveBeenCalledTimes(2);
  });

  it("checks nothing on its own when automatic checks are off, and checks when asked", async () => {
    const lookup = deferred<AcpAgentUpdate[]>();
    vi.mocked(acpAgentUpdates).mockReturnValueOnce(lookup.promise);
    renderUpdates(prefs({ checkAgentUpdates: false }));
    const automatic = screen.getByRole("switch", { name: copy.updates.automatic.label });
    await waitFor(() => expect(automatic).toHaveAttribute("aria-checked", "false"));
    expect(acpAgentUpdates).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: copy.updates.checkNow }));
    expect(acpAgentUpdates).toHaveBeenCalledWith(true);
    expect(status()).toHaveTextContent(copy.updates.status.checking);
    expect(screen.getByRole("button", { name: copy.updates.checkNow })).toBeDisabled();
    await act(async () => lookup.resolve([update()]));
    expect(status()).toHaveTextContent(copy.updates.status.checking);
    await waitFor(() => expect(status()).toHaveTextContent(fill(copy.updates.status.available_one, { count: 1 })), { timeout: 3000 });
    expect(status()).toHaveTextContent(copy.updates.checkedJustNow);
    expect(screen.getByRole("button", { name: copy.updates.checkNow })).toBeEnabled();
  });

  it("says why the update settings could not be read", async () => {
    vi.mocked(acpPreferences).mockRejectedValue(new Error("Settings are locked."));
    render(<AcpUpdatesSection catalog={catalog} busy={false} onInstallBridge={vi.fn()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Settings are locked.");
    expect(screen.getByRole("switch", { name: copy.updates.automatic.label })).toHaveAttribute("aria-disabled", "true");
    expect(acpAgentUpdates).not.toHaveBeenCalled();
  });

  it("shows only the newest check when two overlap", async () => {
    const older = deferred<AcpAgentUpdate[]>();
    const newer = deferred<AcpAgentUpdate[]>();
    vi.mocked(acpAgentUpdates).mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    renderUpdates();
    const automatic = screen.getByRole("switch", { name: copy.updates.automatic.label });
    await waitFor(() => expect(acpAgentUpdates).toHaveBeenCalledTimes(1));
    fireEvent.click(automatic);
    await waitFor(() => expect(automatic).toHaveAttribute("aria-checked", "false"));
    fireEvent.click(automatic);
    await waitFor(() => expect(acpAgentUpdates).toHaveBeenCalledTimes(2));
    await act(async () => older.resolve([update()]));
    expect(screen.queryByTestId("acp-agent-update-claude")).toBeNull();
    expect(status()).toHaveTextContent(copy.updates.status.checking);
    await act(async () => newer.reject(new Error("Oleafly couldn't reach the package registries.")));
    expect(await screen.findByRole("alert")).toHaveTextContent("Oleafly couldn't reach the package registries.");
  });

  it("says why the check failed", async () => {
    vi.mocked(acpAgentUpdates).mockRejectedValue(new Error("Oleafly couldn't reach the package registries."));
    renderUpdates();
    expect(await screen.findByRole("alert")).toHaveTextContent("Oleafly couldn't reach the package registries.");
    expect(status()).toHaveTextContent(copy.updates.status.notChecked);
  });

  it("lists each outdated agent with its one-click update or the command to copy", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    vi.mocked(acpAgentUpdates).mockResolvedValue([
      update(),
      update({ agentId: "codex", installed: "0.1.0", latest: "0.2.0", source: "unknown", command: "pnpm add -g @openai/codex@0.2.0", oneClick: false }),
      update({ agentId: "gemini", installed: null, latest: null, source: "unknown", command: null, oneClick: false }),
      update({ agentId: "ghost", installed: "1.0.0", latest: "1.1.0", source: "unknown", command: null, oneClick: false }),
    ]);
    renderUpdates();
    expect(await within(status()).findByText(fill(copy.updates.status.available_other, { count: 4 }))).toBeInTheDocument();
    const claudeRow = screen.getByTestId("acp-agent-update-claude");
    expect(claudeRow).toHaveTextContent(fill(copy.updates.outdated, { agent: "Claude Code", installed: "2.1.0", latest: "2.1.1" }));
    expect(claudeRow).toHaveTextContent("npm install -g @anthropic-ai/claude-code@2.1.1 --prefix /opt/homebrew");
    expect(within(claudeRow).getByRole("button", { name: copy.updates.update })).toBeEnabled();
    const codexRow = screen.getByTestId("acp-agent-update-codex");
    fireEvent.click(within(codexRow).getByRole("button", { name: copy.updates.copyCommand }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("pnpm add -g @openai/codex@0.2.0"));
    const geminiRow = screen.getByTestId("acp-agent-update-gemini");
    expect(geminiRow).toHaveTextContent(fill(copy.updates.outdated, { agent: "Gemini CLI", installed: copy.notReported, latest: "" }).trim());
    expect(within(geminiRow).queryByRole("button")).toBeNull();
    expect(screen.getByTestId("acp-agent-update-ghost")).toHaveTextContent("ghost 1.0.0, newest 1.1.0");
  });

  it("updates an agent and says which version it reports now", async () => {
    vi.mocked(acpAgentUpdates).mockResolvedValueOnce([update()]).mockResolvedValue([]);
    const run = deferred<Awaited<ReturnType<typeof acpUpdateAgent>>>();
    vi.mocked(acpUpdateAgent).mockReturnValueOnce(run.promise);
    renderUpdates();
    const row = await screen.findByTestId("acp-agent-update-claude");
    fireEvent.click(within(row).getByRole("button", { name: copy.updates.update }));
    expect(acpUpdateAgent).toHaveBeenCalledWith("claude");
    expect(within(row).getByRole("button", { name: copy.updates.updating })).toBeDisabled();
    expect(row).not.toHaveTextContent(copy.updates.waiting);
    await act(async () => run.resolve({ agentId: "claude", before: "2.1.0", after: "2.1.1", changed: true, error: null }));
    expect(await screen.findByText(fill(copy.updates.updated, { agent: "Claude Code", version: "2.1.1" }))).toBeInTheDocument();
    await waitFor(() => expect(acpAgentUpdates).toHaveBeenLastCalledWith(false));
    expect(useAcpSessionsStore.getState().refreshCatalog).toHaveBeenCalledWith(true);
    await waitFor(() => expect(screen.queryByTestId("acp-agent-update-claude")).toBeNull());
    expect(status()).toHaveTextContent(copy.updates.status.upToDate);
  });

  it("says when an update left the version unchanged or failed", async () => {
    vi.mocked(acpAgentUpdates).mockResolvedValue([
      update(),
      update({ agentId: "codex", source: "homebrew" }),
      update({ agentId: "gemini", source: "native" }),
    ]);
    vi.mocked(acpUpdateAgent).mockImplementation(async (agentId) => {
      if (agentId === "claude") return { agentId, before: "2.1.0", after: null, changed: false, error: null };
      if (agentId === "codex") return { agentId, before: null, after: null, changed: false, error: "npm error EACCES" };
      throw new Error("This agent has no command line tool to update.");
    });
    renderUpdates();
    for (const id of ["claude", "codex", "gemini"]) {
      const row = await screen.findByTestId(`acp-agent-update-${id}`);
      fireEvent.click(within(row).getByRole("button", { name: copy.updates.update }));
      await waitFor(() => expect(within(row).getByRole("button", { name: copy.updates.update })).toBeEnabled());
    }
    expect(screen.getByText(fill(copy.updates.unchanged, { agent: "Claude Code", version: "2.1.0" }))).toBeInTheDocument();
    const alerts = screen.getAllByRole("alert").map((alert) => alert.textContent);
    expect(alerts).toEqual(["npm error EACCES", "This agent has no command line tool to update."]);
    expect(useAcpSessionsStore.getState().refreshCatalog).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByTestId("acp-agent-update-claude")).getByRole("button", { name: copy.updates.update }));
    await waitFor(() => expect(acpUpdateAgent).toHaveBeenCalledTimes(4));
    expect(screen.getAllByText(fill(copy.updates.unchanged, { agent: "Claude Code", version: "2.1.0" }))).toHaveLength(1);
  });

  it("names a version the agent no longer reports", async () => {
    vi.mocked(acpAgentUpdates).mockResolvedValue([update()]);
    vi.mocked(acpUpdateAgent).mockResolvedValue({ agentId: "claude", before: null, after: null, changed: false, error: null });
    renderUpdates();
    fireEvent.click(within(await screen.findByTestId("acp-agent-update-claude")).getByRole("button", { name: copy.updates.update }));
    expect(await screen.findByText(fill(copy.updates.unchanged, { agent: "Claude Code", version: copy.notReported }))).toBeInTheDocument();
  });

  it("makes a second update through the same installer wait for the first", async () => {
    vi.mocked(acpAgentUpdates).mockResolvedValue([update(), update({ agentId: "codex" }), update({ agentId: "gemini", source: "homebrew" })]);
    const first = deferred<Awaited<ReturnType<typeof acpUpdateAgent>>>();
    vi.mocked(acpUpdateAgent).mockReturnValueOnce(first.promise).mockReturnValue(new Promise(() => {}));
    renderUpdates();
    fireEvent.click(within(await screen.findByTestId("acp-agent-update-claude")).getByRole("button", { name: copy.updates.update }));
    fireEvent.click(within(screen.getByTestId("acp-agent-update-codex")).getByRole("button", { name: copy.updates.update }));
    fireEvent.click(within(screen.getByTestId("acp-agent-update-gemini")).getByRole("button", { name: copy.updates.update }));
    expect(screen.getByTestId("acp-agent-update-codex")).toHaveTextContent(copy.updates.waiting);
    expect(screen.getByTestId("acp-agent-update-claude")).not.toHaveTextContent(copy.updates.waiting);
    expect(screen.getByTestId("acp-agent-update-gemini")).not.toHaveTextContent(copy.updates.waiting);
    await act(async () => first.resolve({ agentId: "claude", before: "2.1.0", after: "2.1.0", changed: false, error: null }));
    await waitFor(() => expect(screen.getByTestId("acp-agent-update-codex")).not.toHaveTextContent(copy.updates.waiting));
  });

  it("offers an older bridge from another install as an update", async () => {
    vi.mocked(acpAgentUpdates).mockResolvedValue([]);
    const older = agent("fixture", { installedVersion: "1.0.0" });
    const newer = agent("newer", { installedVersion: "2.0.0" });
    const managed = agent("managed", { installedVersion: "1.0.0", managed: true });
    const unknown = agent("unknown", { installedVersion: null });
    const onInstallBridge = renderUpdates(prefs({ checkAgentUpdates: false }), [older, newer, managed, unknown]);
    expect(await within(status()).findByText(fill(copy.updates.status.available_one, { count: 1 }))).toBeInTheDocument();
    expect(screen.getByText(fill(copy.updates.bridgeOutdated, { agent: "Research CLI", installed: "1.0.0", latest: "1.2.3" }))).toBeInTheDocument();
    expect(screen.queryByTestId("acp-bridge-update-newer")).toBeNull();
    fireEvent.click(screen.getByTestId("acp-bridge-update-fixture"));
    expect(onInstallBridge).toHaveBeenCalledWith(older.definition, expect.any(HTMLButtonElement));
  });

  it("stops quietly when the page closes during an update or a check", async () => {
    vi.mocked(acpAgentUpdates).mockResolvedValueOnce([update()]);
    const run = deferred<Awaited<ReturnType<typeof acpUpdateAgent>>>();
    vi.mocked(acpUpdateAgent).mockReturnValueOnce(run.promise);
    renderUpdates();
    fireEvent.click(within(await screen.findByTestId("acp-agent-update-claude")).getByRole("button", { name: copy.updates.update }));
    const check = deferred<AcpAgentUpdate[]>();
    vi.mocked(acpAgentUpdates).mockReturnValueOnce(check.promise);
    fireEvent.click(screen.getByRole("button", { name: copy.updates.checkNow }));
    cleanup();
    await act(async () => {
      run.resolve({ agentId: "claude", before: "2.1.0", after: "2.1.1", changed: true, error: null });
      check.reject(new Error("Too late."));
    });
    expect(useAcpSessionsStore.getState().refreshCatalog).not.toHaveBeenCalled();
  });
});

describe("Key routing choices", () => {
  it("says why the key choices could not be listed, and stops listening when the card closes", async () => {
    vi.mocked(acpPreferences).mockResolvedValue(prefs({ experimentalProviders: true }));
    vi.mocked(acpAgentPreferences).mockResolvedValue({ effort: null, mode: null, provider: null });
    vi.mocked(acpProviderChoices).mockRejectedValueOnce(new Error("Keys are locked."));
    render(<AcpAgentPreferenceSections agentId="codex" providers />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Keys are locked.");
    cleanup();
    const late = deferred<Awaited<ReturnType<typeof acpProviderChoices>>>();
    vi.mocked(acpProviderChoices).mockReturnValueOnce(late.promise);
    render(<AcpAgentPreferenceSections agentId="codex" providers />);
    cleanup();
    await act(async () => late.resolve([]));
    const failed = deferred<Awaited<ReturnType<typeof acpProviderChoices>>>();
    vi.mocked(acpProviderChoices).mockReturnValueOnce(failed.promise);
    render(<AcpAgentPreferenceSections agentId="codex" providers />);
    cleanup();
    await act(async () => failed.reject(new Error("Too late.")));
    expect(screen.queryByTestId("acp-agent-providers-codex")).toBeNull();
  });
});

describe("Claude Code MCP servers", () => {
  it("loads the user's MCP servers until the switch is turned off", async () => {
    let stored = { effort: { value: "high", name: "High" }, mode: null, provider: null, model: { value: "opus", name: "Opus" } };
    vi.mocked(acpAgentPreferences).mockImplementation(async () => stored);
    vi.mocked(acpSetAgentPreference).mockImplementation(async (_agent, slot, value) => {
      stored = { ...stored, [slot]: value };
      return stored;
    });
    render(<AcpAgentPreferenceSections agentId="claude" providers={false} />);
    const mcp = await screen.findByRole("switch", { name: copy.mcpServers.label });
    await waitFor(() => expect(mcp).not.toHaveAttribute("aria-disabled"));
    expect(mcp).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(copy.mcpServers.description)).toBeInTheDocument();
    fireEvent.click(mcp);
    expect(mcp).toHaveAttribute("aria-checked", "false");
    await waitFor(() => expect(acpSetAgentPreference).toHaveBeenCalledExactlyOnceWith("claude", "loadUserMcpServers", false));
    expect(stored).toMatchObject({ model: { value: "opus", name: "Opus" }, loadUserMcpServers: false });
  });

  it("puts the switch back when the save fails, and is only on the Claude Code card", async () => {
    vi.mocked(acpAgentPreferences).mockResolvedValue({ effort: null, mode: null, provider: null, loadUserMcpServers: false });
    vi.mocked(acpSetAgentPreference).mockRejectedValue(new Error("Could not save."));
    render(<AcpAgentPreferenceSections agentId="claude" providers={false} />);
    const mcp = await screen.findByRole("switch", { name: copy.mcpServers.label });
    await waitFor(() => expect(mcp).toHaveAttribute("aria-checked", "false"));
    fireEvent.click(mcp);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not save.");
    expect(mcp).toHaveAttribute("aria-checked", "false");
    cleanup();
    render(<AcpAgentPreferenceSections agentId="codex" providers={false} />);
    await screen.findByText(copy.remembered.none);
    expect(screen.queryByRole("switch", { name: copy.mcpServers.label })).toBeNull();
  });

  it("drops answers that arrive after the card closed", async () => {
    const load = deferred<Awaited<ReturnType<typeof acpAgentPreferences>>>();
    vi.mocked(acpAgentPreferences).mockReturnValueOnce(load.promise);
    render(<AcpAgentPreferenceSections agentId="claude" providers={false} />);
    cleanup();
    await act(async () => load.reject(new Error("Too late.")));
    vi.mocked(acpAgentPreferences).mockResolvedValue({ effort: null, mode: null, provider: null });
    const save = deferred<Awaited<ReturnType<typeof acpSetAgentPreference>>>();
    vi.mocked(acpSetAgentPreference).mockReturnValueOnce(save.promise);
    render(<AcpAgentPreferenceSections agentId="claude" providers={false} />);
    const mcp = await screen.findByRole("switch", { name: copy.mcpServers.label });
    await waitFor(() => expect(mcp).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(mcp);
    await waitFor(() => expect(acpSetAgentPreference).toHaveBeenCalledTimes(1));
    cleanup();
    await act(async () => save.resolve({ effort: null, mode: null, provider: null, loadUserMcpServers: false }));
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("keeps the switch where it was put when the save and the reload both fail", async () => {
    vi.mocked(acpAgentPreferences)
      .mockResolvedValueOnce({ effort: null, mode: null, provider: null })
      .mockRejectedValue(new Error("Agent settings are locked."));
    vi.mocked(acpSetAgentPreference).mockRejectedValue(new Error("Agent settings are locked."));
    render(<AcpAgentPreferenceSections agentId="claude" providers={false} />);
    const mcp = await screen.findByRole("switch", { name: copy.mcpServers.label });
    await waitFor(() => expect(mcp).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(mcp);
    expect(await screen.findByRole("alert")).toHaveTextContent("Agent settings are locked.");
    expect(mcp).toHaveAttribute("aria-checked", "false");
    expect(acpSetAgentPreference).toHaveBeenCalledExactlyOnceWith("claude", "loadUserMcpServers", false);
  });
});
