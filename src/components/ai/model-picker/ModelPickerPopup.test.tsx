// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ContractAction, ModelPickerModel, PickerEntry, PickerSource } from "@/components/ai/assistant-contracts";
import en from "@/i18n/locales/en/ai.json" with { type: "json" };
import { configuredModelGroups } from "@/lib/ai-model-groups";
import type { AppConfig, StoredModel } from "@/lib/tauri";
import { builtInPickerSource } from "./built-in-source";
import { MODEL_LIST_HEIGHT } from "./composer-control";
import ModelPickerPopup from "./ModelPickerPopup";

const { state, saveFavorites, announce, refresh } = vi.hoisted(() => ({
  state: { config: null as AppConfig | null },
  saveFavorites: vi.fn(),
  announce: vi.fn(),
  refresh: vi.fn<(agentId: string | null) => ContractAction | null>(),
}));

vi.mock("@/components/ai/acp/acp-picker-data", () => ({ useAcpModelRefresh: refresh }));

vi.mock("@/hooks/use-provider-config", () => ({
  useProviderConfig: () => ({ config: state.config, failed: false }),
}));

vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri")>()),
  setAiModelFavorites: saveFavorites,
}));

vi.mock("@/components/ui/announcer", () => ({ announce }));

Element.prototype.scrollIntoView = vi.fn();

const GEMINI_SETUP = en.models.railNotReady.replace("{{name}}", "Gemini CLI");

const providers = builtInPickerSource([
  {
    id: "openai",
    name: "OpenAI",
    models: [
      { id: "gpt-6.1-sol", name: "GPT-6.1 Sol", trust: "verified" },
      { id: "gpt-6-luna", name: "GPT-6 Luna" },
      { id: "gpt-4o", name: "GPT-4o" },
      { id: "gpt-4.1", name: "GPT-4.1" },
    ],
  },
  { id: "anthropic", name: "Anthropic", models: [{ id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" }] },
]);

function agent(id: string, overrides: Partial<PickerEntry> = {}): PickerEntry {
  return {
    id,
    kind: "agent",
    name: id === "codex" ? "Codex" : "Gemini CLI",
    logo: (size) => <span data-testid={`logo-${id}-${size}`} />,
    readiness: "ready",
    agentId: id,
    testId: `agent-${id}`,
    ...overrides,
  };
}

function agents(overrides: Partial<PickerSource> = {}): PickerSource {
  return {
    id: "acp",
    state: "ready",
    entries: [
      agent("codex"),
      agent("gemini", {
        readiness: "setup",
        reason: "Install the ACP bridge to connect this agent.",
        setup: { label: "Install bridge", run: vi.fn(), testId: "agent-gemini-setup" },
      }),
    ],
    groupsFor: (entryId) => (entryId === "codex" ? "after-start" : []),
    noteFor: (entryId) => (entryId === "codex" ? "Models appear once Codex is running." : null),
    ...overrides,
  };
}

function model(overrides: Partial<ModelPickerModel> = {}): ModelPickerModel {
  return {
    runtime: "built-in",
    sources: [providers, agents()],
    selectedEntryId: "openai",
    selectedModelId: "gpt-6.1-sol",
    selectedLabel: "GPT-6.1 Sol",
    onPick: vi.fn(),
    onOpenProviderSettings: vi.fn(),
    ...overrides,
  };
}

function config(
  favorites: { provider: string; model: string }[] = [],
  providerModels: Record<string, StoredModel[]> = {},
): AppConfig {
  return { ai_model_favorites: favorites, ai_provider_models: providerModels } as unknown as AppConfig;
}

function search(): HTMLElement {
  return screen.getByRole("searchbox", { name: en.models.searchLabel });
}

function rail(): HTMLElement {
  return screen.getByRole("toolbar", { name: en.models.railLabel });
}

function option(id: string): HTMLElement {
  return screen.getByTestId(`ai-model-option-${id}`);
}

function shownOptions(): string[] {
  return within(screen.getByRole("listbox"))
    .getAllByRole("option")
    .map((row) => row.getAttribute("data-testid") ?? "");
}

beforeEach(() => {
  state.config = null;
  saveFavorites.mockReset();
  announce.mockReset();
  refresh.mockReset().mockReturnValue(null);
});

describe("ModelPickerPopup", () => {
  it("lists Favorites, a divider, the Oleafly providers, a divider, then the CLI agents in its rail", () => {
    render(<ModelPickerPopup model={model()} onClose={vi.fn()} />);
    const names = within(rail()).getAllByRole("button").map((button) => button.getAttribute("aria-label"));
    expect(names).toEqual([en.models.favorites, "OpenAI", "Anthropic", "Codex", GEMINI_SETUP]);
    expect(within(rail()).getAllByRole("separator")).toHaveLength(2);
    expect(within(rail()).getByRole("button", { name: "OpenAI" })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows the selected provider's current models with the current one ticked, and picks one", () => {
    const onClose = vi.fn();
    const picked = model();
    render(<ModelPickerPopup model={picked} onClose={onClose} />);
    expect(search()).toHaveFocus();
    const sol = option("openai-gpt-6.1-sol");
    expect(sol.querySelector('[data-slot="check-badge"]')).not.toBeNull();
    expect(sol).toHaveAccessibleName("GPT-6.1 Sol, OpenAI");
    expect(screen.queryByTestId("ai-model-option-anthropic-claude-sonnet-5-5")).toBeNull();

    fireEvent.click(option("openai-gpt-6-luna"));
    expect(picked.onPick).toHaveBeenCalledWith("openai", "gpt-6-luna");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("folds older models under a last Legacy models row that opens in place", () => {
    const picked = model();
    render(<ModelPickerPopup model={picked} onClose={vi.fn()} />);
    const fold = screen.getByTestId("ai-model-legacy-openai");
    expect(shownOptions()).toEqual([
      "ai-model-option-openai-gpt-6.1-sol",
      "ai-model-option-openai-gpt-6-luna",
      "ai-model-legacy-openai",
    ]);
    expect(fold).toHaveTextContent(en.models.legacy);
    expect(fold).toHaveTextContent(en.models.legacyCount_other.replace("{{count}}", "2"));
    expect(fold).toHaveAttribute("aria-expanded", "false");

    fireEvent.keyDown(search(), { key: "ArrowDown" });
    fireEvent.keyDown(search(), { key: "ArrowDown" });
    expect(search()).toHaveAttribute("aria-activedescendant", fold.id);
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(screen.getByTestId("ai-model-legacy-openai")).toHaveAttribute("aria-expanded", "true");
    expect(shownOptions().slice(-2)).toEqual(["ai-model-option-openai-gpt-4o", "ai-model-option-openai-gpt-4.1"]);
    expect(picked.onPick).not.toHaveBeenCalled();
    expect(within(option("openai-gpt-4o")).getByText("Ctrl+3")).toBeInTheDocument();

    fireEvent.click(option("openai-gpt-4.1"));
    expect(picked.onPick).toHaveBeenCalledWith("openai", "gpt-4.1");
  });

  it("opens the fold on arrival when the current model is an older one", () => {
    render(
      <ModelPickerPopup model={model({ selectedModelId: "gpt-4o", selectedLabel: "GPT-4o" })} onClose={vi.fn()} />,
    );
    expect(screen.getByTestId("ai-model-legacy-openai")).toHaveAttribute("aria-expanded", "true");
    expect(option("openai-gpt-4o").querySelector('[data-slot="check-badge"]')).not.toBeNull();
    expect(search()).toHaveAttribute("aria-activedescendant", option("openai-gpt-4o").id);
  });

  it("keeps a custom model current", () => {
    state.config = config([], {
      openai: [{ id: "gpt-4.1", name: "GPT-4.1", enabled: true, source: "custom" }],
    });
    render(<ModelPickerPopup model={model()} onClose={vi.fn()} />);
    expect(shownOptions()).toContain("ai-model-option-openai-gpt-4.1");
    expect(screen.getByTestId("ai-model-legacy-openai")).toHaveTextContent(
      en.models.legacyCount_one.replace("{{count}}", "1"),
    );
  });

  it("opens on the current model's own list when that model is not a favorite", () => {
    state.config = config([{ provider: "anthropic", model: "claude-sonnet-5-5" }]);
    render(<ModelPickerPopup model={model()} onClose={vi.fn()} />);
    expect(within(rail()).getByRole("button", { name: "OpenAI" })).toHaveAttribute("aria-pressed", "true");
    expect(shownOptions()).toContain("ai-model-option-openai-gpt-6.1-sol");
  });

  it("opens on Favorites when the current model is a favorite, in rail order, numbered and starred quietly", () => {
    state.config = config([
      { provider: "anthropic", model: "claude-sonnet-5-5" },
      { provider: "openai", model: "gpt-4o" },
      { provider: "lab", model: "gone" },
    ]);
    render(<ModelPickerPopup model={model({ selectedModelId: "gpt-4o", selectedLabel: "GPT-4o" })} onClose={vi.fn()} />);
    expect(within(rail()).getByRole("button", { name: en.models.favorites })).toHaveAttribute("aria-pressed", "true");
    expect(shownOptions()).toEqual(["ai-model-option-openai-gpt-4o", "ai-model-option-anthropic-claude-sonnet-5-5"]);
    expect(option("openai-gpt-4o")).toHaveAccessibleName("GPT-4o, OpenAI");
    expect(within(option("anthropic-claude-sonnet-5-5")).getByText("Ctrl+2")).toBeInTheDocument();
    const star = screen.getByTestId("ai-model-option-openai-gpt-4o-favorite");
    expect(star).toHaveAccessibleName(en.models.removeFavorite);
    expect(star).toHaveClass("opacity-0");
  });

  it("floats favorites to the top of their provider and never folds them", () => {
    state.config = config([{ provider: "openai", model: "gpt-4o" }]);
    render(<ModelPickerPopup model={model()} onClose={vi.fn()} />);
    fireEvent.click(within(rail()).getByRole("button", { name: "OpenAI" }));
    expect(shownOptions()).toEqual([
      "ai-model-option-openai-gpt-4o",
      "ai-model-option-openai-gpt-6.1-sol",
      "ai-model-option-openai-gpt-6-luna",
      "ai-model-legacy-openai",
    ]);
    expect(screen.getByTestId("ai-model-option-openai-gpt-4o-favorite")).not.toHaveClass("opacity-0");
  });

  it("keeps a blocked current model in its provider's list, disabled and explained, and opens there", () => {
    state.config = config([{ provider: "anthropic", model: "claude-sonnet-5-5" }]);
    const blocked = builtInPickerSource([
      {
        id: "openai",
        name: "OpenAI",
        models: [
          { id: "gpt-6.1-sol", name: "GPT-6.1 Sol", trust: "verified" },
          { id: "gpt-6-astra", name: "GPT-6 Astra", trust: "blocked" },
          { id: "gpt-6-luna", name: "GPT-6 Luna", trust: "blocked" },
          { id: "gpt-4o", name: "GPT-4o" },
        ],
      },
      { id: "anthropic", name: "Anthropic", models: [{ id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" }] },
    ]);
    const picked = model({
      sources: [blocked, agents()],
      selectedModelId: "gpt-6-luna",
      selectedLabel: "GPT-6 Luna",
    });
    render(<ModelPickerPopup model={picked} onClose={vi.fn()} />);
    expect(within(rail()).getByRole("button", { name: "OpenAI" })).toHaveAttribute("aria-pressed", "true");
    expect(shownOptions()).toEqual([
      "ai-model-option-openai-gpt-6.1-sol",
      "ai-model-option-openai-gpt-6-luna",
      "ai-model-legacy-openai",
    ]);
    const luna = option("openai-gpt-6-luna");
    expect(luna).toHaveAttribute("aria-disabled", "true");
    expect(luna).toHaveAccessibleDescription(`${en.models.current}. ${en.models.blocked}`);
    expect(luna.querySelector('[data-slot="check-badge"]')).not.toBeNull();
    expect(luna).not.toHaveAttribute("aria-keyshortcuts");
    expect(search()).toHaveAttribute("aria-activedescendant", luna.id);
    expect(within(option("openai-gpt-6.1-sol")).getByText("Ctrl+1")).toBeInTheDocument();
    fireEvent.click(luna);
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(picked.onPick).not.toHaveBeenCalled();
  });

  it("stays on the current entry when it needs a look, even with favorites", () => {
    state.config = config([{ provider: "openai", model: "gpt-6-luna" }]);
    render(
      <ModelPickerPopup
        model={model({ runtime: "acp", selectedEntryId: "gemini", selectedModelId: null, selectedLabel: "Gemini CLI" })}
        onClose={vi.fn()}
      />,
    );
    expect(within(rail()).getByRole("button", { name: GEMINI_SETUP })).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps a current model its provider no longer offers as the last row, marked unavailable, and opens there", () => {
    state.config = config([
      { provider: "anthropic", model: "claude-sonnet-5-5" },
      { provider: "openai", model: "gpt-retired" },
    ]);
    const groups = configuredModelGroups(
      {
        keys: { openai: "sk", anthropic: "sk" },
        customProviders: [],
        providerModels: {
          openai: [
            { id: "gpt-6.1-sol", name: "GPT-6.1 Sol", enabled: true, source: "builtin" },
            { id: "gpt-6-luna", name: "GPT-6 Luna", enabled: true, source: "builtin" },
          ],
          anthropic: [{ id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", enabled: true, source: "builtin" }],
        },
      },
      { keep: { providerId: "openai", modelId: "gpt-retired" } },
    );
    const picked = model({
      sources: [builtInPickerSource(groups), agents()],
      selectedModelId: "gpt-retired",
      selectedLabel: "gpt-retired",
    });
    render(<ModelPickerPopup model={picked} onClose={vi.fn()} />);
    expect(within(rail()).getByRole("button", { name: "OpenAI" })).toHaveAttribute("aria-pressed", "true");
    expect(shownOptions().at(-1)).toBe("ai-model-option-openai-gpt-retired");
    const retired = option("openai-gpt-retired");
    expect(retired).toHaveTextContent(en.models.unavailable);
    expect(retired).toHaveAccessibleDescription(`${en.models.current}. ${en.models.unavailableNote}`);
    expect(retired).toHaveAttribute("data-tooltip", en.models.unavailableNote);
    expect(screen.queryByTestId("ai-model-legacy-openai")).toBeNull();
    expect(screen.getByTestId("ai-model-option-openai-gpt-retired-favorite")).toHaveAccessibleName(
      en.models.removeFavorite,
    );

    fireEvent.click(within(rail()).getByRole("button", { name: en.models.favorites }));
    expect(shownOptions()).toEqual(["ai-model-option-anthropic-claude-sonnet-5-5"]);
  });

  it("offers no star on an unavailable model that is not a favorite yet", () => {
    state.config = config();
    const groups = configuredModelGroups(
      {
        keys: { openai: "sk" },
        customProviders: [],
        providerModels: { openai: [{ id: "gpt-6-luna", name: "GPT-6 Luna", enabled: true, source: "builtin" }] },
      },
      { keep: { providerId: "openai", modelId: "gpt-retired" } },
    );
    render(
      <ModelPickerPopup
        model={model({
          sources: [builtInPickerSource(groups), agents()],
          selectedModelId: "gpt-retired",
          selectedLabel: "gpt-retired",
        })}
        onClose={vi.fn()}
      />,
    );
    expect(option("openai-gpt-retired")).toHaveTextContent(en.models.unavailable);
    expect(screen.queryByTestId("ai-model-option-openai-gpt-retired-favorite")).toBeNull();
    expect(screen.getByTestId("ai-model-option-openai-gpt-6-luna-favorite")).toHaveAccessibleName(en.models.addFavorite);
  });

  it("folds a dated snapshot under Legacy models when its undated model is listed beside it", () => {
    state.config = config();
    const lab = builtInPickerSource([
      {
        id: "lab",
        name: "Lab",
        models: [
          { id: "lab-1", name: "Lab 1" },
          { id: "lab-1-2026-11-20", name: "Lab 1 (2026-11-20)" },
          { id: "lab-2-20261120", name: "Lab 2 (20261120)" },
        ],
      },
    ]);
    render(
      <ModelPickerPopup
        model={model({ sources: [lab, agents()], selectedEntryId: "lab", selectedModelId: "lab-1", selectedLabel: "Lab 1" })}
        onClose={vi.fn()}
      />,
    );
    expect(shownOptions()).toEqual([
      "ai-model-option-lab-lab-1",
      "ai-model-option-lab-lab-2-20261120",
      "ai-model-legacy-lab",
    ]);
    expect(screen.getByTestId("ai-model-legacy-lab")).toHaveTextContent(
      en.models.legacyCount_one.replace("{{count}}", "1"),
    );
  });

  it("says there are no favorites yet and stays on the tab after the last one goes", async () => {
    state.config = config([{ provider: "openai", model: "gpt-6-luna" }]);
    saveFavorites.mockImplementation(async () => {
      state.config = config([]);
      return state.config;
    });
    render(<ModelPickerPopup model={model({ selectedModelId: "gpt-6-luna" })} onClose={vi.fn()} />);
    fireEvent.click(screen.getByTestId("ai-model-option-openai-gpt-6-luna-favorite"));
    expect(await screen.findByText(en.models.noFavorites)).toBeVisible();
    await waitFor(() =>
      expect(saveFavorites).toHaveBeenCalledWith([{ provider: "openai", model: "gpt-6-luna", favorite: false }]),
    );
    expect(screen.getByText(en.models.noFavoritesHint)).toBeVisible();
    expect(within(rail()).getByRole("button", { name: en.models.favorites })).toHaveAttribute("aria-pressed", "true");
  });

  it("stars a model at once, saves the wanted state and tells the open views", async () => {
    const heard = vi.fn();
    window.addEventListener("oleafly:ai-config-changed", heard);
    saveFavorites.mockImplementation(async () => {
      state.config = config([{ provider: "openai", model: "gpt-6-luna" }]);
      return state.config;
    });
    try {
      const picked = model();
      render(<ModelPickerPopup model={picked} onClose={vi.fn()} />);
      fireEvent.click(screen.getByTestId("ai-model-option-openai-gpt-6-luna-favorite"));
      expect(screen.getByTestId("ai-model-option-openai-gpt-6-luna-favorite")).toHaveAccessibleName(
        en.models.removeFavorite,
      );
      expect(shownOptions()[0]).toBe("ai-model-option-openai-gpt-6-luna");
      await waitFor(() => expect(heard).toHaveBeenCalledOnce());
      expect(saveFavorites).toHaveBeenCalledWith([{ provider: "openai", model: "gpt-6-luna", favorite: true }]);
      expect((heard.mock.calls[0][0] as CustomEvent<AppConfig>).detail).toBe(state.config);
      expect(screen.getByTestId("ai-model-option-openai-gpt-6-luna-favorite")).toHaveAccessibleName(
        en.models.removeFavorite,
      );
      expect(picked.onPick).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("oleafly:ai-config-changed", heard);
    }
  });

  it("puts the star back when the favorite could not be saved", async () => {
    saveFavorites.mockRejectedValue(new Error("disk full"));
    render(<ModelPickerPopup model={model()} onClose={vi.fn()} />);
    fireEvent.click(screen.getByTestId("ai-model-option-openai-gpt-6-luna-favorite"));
    await waitFor(() =>
      expect(screen.getByTestId("ai-model-option-openai-gpt-6-luna-favorite")).toHaveAccessibleName(
        en.models.addFavorite,
      ),
    );
  });

  it("picks the Nth model with Mod and a digit, closes and says which model it picked", () => {
    const onClose = vi.fn();
    const picked = model();
    render(<ModelPickerPopup model={picked} onClose={onClose} />);
    expect(fireEvent.keyDown(search(), { key: "9", code: "Digit9", ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(search(), { key: "2", code: "Digit2", ctrlKey: true, repeat: true })).toBe(true);
    expect(fireEvent.keyDown(search(), { key: "2", code: "Digit2", ctrlKey: true, isComposing: true })).toBe(true);
    expect(fireEvent.keyDown(search(), { key: "2", code: "Digit2" })).toBe(true);
    expect(picked.onPick).not.toHaveBeenCalled();

    expect(fireEvent.keyDown(search(), { key: "@", code: "Digit2", ctrlKey: true })).toBe(false);
    expect(picked.onPick).toHaveBeenCalledWith("openai", "gpt-6-luna");
    expect(onClose).toHaveBeenCalledOnce();
    expect(announce).toHaveBeenCalledWith(en.models.picked.replace("{{name}}", "GPT-6 Luna"));
  });

  it("cycles Favorites and the entries with Mod+Shift and the arrows, clearing the search", () => {
    render(<ModelPickerPopup model={model()} onClose={vi.fn()} />);
    fireEvent.change(search(), { target: { value: "gpt" } });
    expect(fireEvent.keyDown(search(), { key: "ArrowDown", ctrlKey: true, shiftKey: true })).toBe(false);
    expect(search()).toHaveValue("");
    expect(within(rail()).getByRole("button", { name: "Anthropic" })).toHaveAttribute("aria-pressed", "true");
    expect(announce).toHaveBeenLastCalledWith("Anthropic");
    fireEvent.keyDown(search(), { key: "ArrowUp", ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(search(), { key: "ArrowUp", ctrlKey: true, shiftKey: true });
    expect(within(rail()).getByRole("button", { name: en.models.favorites })).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(search(), { key: "ArrowUp", ctrlKey: true, shiftKey: true });
    expect(within(rail()).getByRole("button", { name: GEMINI_SETUP })).toHaveAttribute("aria-pressed", "true");
    expect(search()).toHaveFocus();
  });

  it("leaves an agent that cannot run here out of the cycle", () => {
    const sources = [
      providers,
      agents({
        entries: [agent("codex"), agent("gemini", { readiness: "unavailable", reason: "Not on this computer." })],
      }),
    ];
    render(<ModelPickerPopup model={model({ sources })} onClose={vi.fn()} />);
    fireEvent.keyDown(search(), { key: "ArrowUp", ctrlKey: true, shiftKey: true });
    expect(within(rail()).getByRole("button", { name: en.models.favorites })).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(search(), { key: "ArrowUp", ctrlKey: true, shiftKey: true });
    expect(within(rail()).getByRole("button", { name: "Codex" })).toHaveAttribute("aria-pressed", "true");
  });

  it("clears a typed search with Escape and leaves the next Escape to close the popup", () => {
    const onClose = vi.fn();
    render(<ModelPickerPopup model={model()} onClose={onClose} />);
    fireEvent.change(search(), { target: { value: "gpt" } });
    expect(fireEvent.keyDown(search(), { key: "Escape", isComposing: true })).toBe(true);
    expect(search()).toHaveValue("gpt");
    expect(fireEvent.keyDown(search(), { key: "Escape" })).toBe(false);
    expect(search()).toHaveValue("");
    expect(rail()).toBeInTheDocument();
    expect(fireEvent.keyDown(search(), { key: "Escape" })).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("sends focus back to the search after a click in the rail", () => {
    render(<ModelPickerPopup model={model()} onClose={vi.fn()} />);
    const anthropic = within(rail()).getByRole("button", { name: "Anthropic" });
    act(() => anthropic.focus());
    fireEvent.click(anthropic);
    expect(search()).toHaveFocus();
    expect(option("anthropic-claude-sonnet-5-5")).toBeInTheDocument();
  });

  it("shows an agent it can set up as usual and gives its readiness detail and one action in the list column", () => {
    const setup = vi.fn();
    const sources = [
      providers,
      agents({
        entries: [
          agent("codex"),
          agent("gemini", {
            readiness: "setup",
            reason: "Install the ACP bridge to connect this agent.",
            setup: { label: "Install bridge", run: setup, testId: "agent-gemini-setup" },
          }),
        ],
      }),
    ];
    const picked = model({ sources });
    render(<ModelPickerPopup model={picked} onClose={vi.fn()} />);
    const gemini = screen.getByRole("button", { name: GEMINI_SETUP });
    expect(gemini).not.toHaveAttribute("aria-disabled");
    expect(gemini.firstElementChild).not.toHaveClass("opacity-50");
    expect(gemini).toHaveAccessibleDescription("Install the ACP bridge to connect this agent.");

    fireEvent.click(gemini);
    expect(screen.queryByRole("listbox")).toBeNull();
    const detail = screen
      .getAllByText("Install the ACP bridge to connect this agent.")
      .find((node) => !node.classList.contains("sr-only"));
    expect(detail).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Install bridge" }));
    expect(setup).toHaveBeenCalledOnce();
    expect(picked.onPick).not.toHaveBeenCalled();
  });

  it("dims an agent that cannot run here, keeps it reachable and still explains it", () => {
    const sources = [
      providers,
      agents({
        entries: [
          agent("codex"),
          agent("gemini", {
            readiness: "unavailable",
            reason: "This agent cannot run on this computer.",
            setup: { label: "Set up Gemini CLI", run: vi.fn(), testId: "agent-gemini-setup" },
          }),
        ],
      }),
    ];
    render(<ModelPickerPopup model={model({ sources })} onClose={vi.fn()} />);
    const gemini = screen.getByRole("button", { name: en.models.railUnavailable.replace("{{name}}", "Gemini CLI") });
    expect(gemini).toHaveAttribute("aria-disabled", "true");
    expect(gemini).toHaveClass("hover:bg-transparent");
    expect(gemini.firstElementChild).toHaveClass("opacity-50");
    fireEvent.click(gemini);
    expect(screen.getByRole("button", { name: "Set up Gemini CLI" })).toBeVisible();
  });

  it("lists every entry it can set up under an empty Favorites tab, each with its action", () => {
    state.config = config();
    const install = vi.fn();
    const sources = [
      builtInPickerSource([]),
      agents({
        entries: [
          agent("codex"),
          agent("gemini", {
            readiness: "setup",
            reason: "Install the ACP bridge to connect this agent.",
            setup: { label: "Install bridge", run: install, testId: "agent-gemini-setup" },
          }),
          agent("goose", {
            name: "Goose",
            readiness: "unavailable",
            reason: "This agent cannot run on this computer.",
            setup: { label: "Set up Goose", run: vi.fn() },
          }),
        ],
      }),
    ];
    const picked = model({ sources, selectedEntryId: null });
    render(<ModelPickerPopup model={picked} onClose={vi.fn()} />);
    fireEvent.click(within(rail()).getByRole("button", { name: en.models.favorites }));
    expect(screen.getByText(en.models.noFavorites)).toBeVisible();
    const notices = screen.getByTestId("ai-model-setup-notices");
    expect(within(notices).getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      `${en.models.noProvider}${en.models.setUpProvider}`,
      "Gemini CLIInstall the ACP bridge to connect this agent.Install bridge",
    ]);
    const bridge = within(notices).getByRole("button", { name: "Install bridge" });
    expect(bridge).toHaveAccessibleDescription("Gemini CLI Install the ACP bridge to connect this agent.");
    fireEvent.click(bridge);
    expect(install).toHaveBeenCalledOnce();
    const setUp = within(notices).getByRole("button", { name: en.models.setUpProvider });
    expect(setUp).toHaveAccessibleDescription(en.models.noProvider);
    fireEvent.click(setUp);
    expect(picked.onOpenProviderSettings).toHaveBeenCalledOnce();
  });

  it("keeps the setup list off the Favorites tab once it has a favorite", () => {
    state.config = config([{ provider: "openai", model: "gpt-6-luna" }]);
    render(<ModelPickerPopup model={model({ selectedModelId: "gpt-6-luna" })} onClose={vi.fn()} />);
    expect(within(rail()).getByRole("button", { name: en.models.favorites })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("ai-model-setup-notices")).toBeNull();
  });

  it("sizes the list from its tallest tab and keeps that size while it stays open", () => {
    state.config = config();
    const { rerender } = render(<ModelPickerPopup model={model()} onClose={vi.fn()} />);
    const columns = screen.getByTestId("ai-model-columns");
    expect(columns.style.getPropertyValue("--model-list-height")).toBe("14.625rem");

    const lab = {
      id: "lab",
      name: "Lab",
      models: Array.from({ length: 6 }, (_, index) => ({ id: `lab-${index}`, name: `Lab ${index}` })),
    };
    const longer = builtInPickerSource([
      { id: "openai", name: "OpenAI", models: [{ id: "gpt-6.1-sol", name: "GPT-6.1 Sol" }] },
      lab,
    ]);
    rerender(<ModelPickerPopup model={model({ sources: [longer, agents()] })} onClose={vi.fn()} />);
    expect(columns.style.getPropertyValue("--model-list-height")).toBe("14.625rem");
  });

  it("fits a short list instead of the full height", () => {
    state.config = config();
    const short = builtInPickerSource([
      { id: "anthropic", name: "Anthropic", models: [{ id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" }] },
    ]);
    render(
      <ModelPickerPopup
        model={model({ sources: [short], selectedEntryId: "anthropic", selectedModelId: "claude-sonnet-5-5" })}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByTestId("ai-model-columns").style.getPropertyValue("--model-list-height")).toBe("9.375rem");
  });

  it("takes its size once the settings and agents have loaded", () => {
    const { rerender } = render(
      <ModelPickerPopup model={model({ sources: [providers, agents({ state: "loading", entries: [] })] })} onClose={vi.fn()} />,
    );
    const columns = screen.getByTestId("ai-model-columns");
    expect(columns.style.getPropertyValue("--model-list-height")).toBe("12rem");
    state.config = config();
    const many = agents({
      entries: [agent("codex")],
      groupsFor: () => [
        { id: "all", models: Array.from({ length: 8 }, (_, index) => ({ id: `m${index}`, name: `M${index}` })) },
      ],
      noteFor: () => null,
    });
    rerender(<ModelPickerPopup model={model({ sources: [providers, many] })} onClose={vi.fn()} />);
    expect(columns.style.getPropertyValue("--model-list-height")).toBe("27rem");
  });

  it("shows the remembered model and the note for an agent that has not started, and picks the agent", () => {
    const onClose = vi.fn();
    const picked = model({ runtime: "acp", selectedEntryId: "codex", selectedModelId: null, selectedLabel: "Default" });
    render(<ModelPickerPopup model={picked} onClose={onClose} />);
    const row = screen.getByTestId("ai-model-option-codex-default");
    expect(row).toHaveTextContent("Default");
    expect(row.querySelector('[data-slot="check-badge"]')).not.toBeNull();
    expect(screen.queryByRole("button", { name: en.models.addFavorite })).toBeNull();
    expect(screen.getByTestId("ai-model-note")).toHaveTextContent("Models appear once Codex is running.");
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(picked.onPick).toHaveBeenCalledWith("codex", null);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("checks the shown agent's models and offers Retry beside the note when the check failed", () => {
    const run = vi.fn();
    refresh.mockImplementation((agentId) => (agentId === "codex" ? { label: "Retry", run, testId: "models-retry" } : null));
    state.config = config();
    render(<ModelPickerPopup model={model()} onClose={vi.fn()} />);
    expect(refresh).toHaveBeenLastCalledWith(null);
    fireEvent.click(within(rail()).getByRole("button", { name: "Codex" }));
    expect(refresh).toHaveBeenLastCalledWith("codex");
    expect(screen.getByTestId("ai-model-note")).toHaveTextContent("Models appear once Codex is running.");
    fireEvent.click(screen.getByTestId("models-retry"));
    expect(run).toHaveBeenCalledOnce();
    fireEvent.change(search(), { target: { value: "codex" } });
    expect(refresh).toHaveBeenLastCalledWith(null);
    expect(screen.queryByTestId("models-retry")).toBeNull();
  });

  it("searches every entry in one flat list without the rail, older models included, at the same height", () => {
    state.config = config();
    render(<ModelPickerPopup model={model()} onClose={vi.fn()} />);
    const columns = screen.getByTestId("ai-model-columns");
    expect(columns).toHaveClass(MODEL_LIST_HEIGHT);
    const height = columns.style.getPropertyValue("--model-list-height");

    fireEvent.change(search(), { target: { value: "gpt 4" } });
    expect(screen.queryByRole("toolbar", { name: en.models.railLabel })).toBeNull();
    expect(shownOptions()).toEqual(["ai-model-option-openai-gpt-4o", "ai-model-option-openai-gpt-4.1"]);
    expect(search()).toHaveAttribute("aria-activedescendant", option("openai-gpt-4o").id);
    expect(columns.style.getPropertyValue("--model-list-height")).toBe(height);

    fireEvent.change(search(), { target: { value: "anthropic" } });
    expect(shownOptions()).toEqual(["ai-model-option-anthropic-claude-sonnet-5-5"]);

    fireEvent.change(search(), { target: { value: "codex" } });
    expect(screen.getByTestId("ai-model-option-codex-default")).toBeInTheDocument();

    fireEvent.change(search(), { target: { value: "nothing like it" } });
    expect(screen.getByText(en.models.emptyTitle)).toBeVisible();
    expect(screen.getByText(en.models.emptyHint)).toBeVisible();

    fireEvent.change(search(), { target: { value: "" } });
    expect(rail()).toBeInTheDocument();
    expect(within(rail()).getByRole("button", { name: "OpenAI" })).toHaveAttribute("aria-pressed", "true");
  });

  it("ranks search results, favorites first, then the best matches in list order", () => {
    state.config = config([{ provider: "openai", model: "gpt-4.1" }]);
    render(<ModelPickerPopup model={model()} onClose={vi.fn()} />);
    fireEvent.change(search(), { target: { value: "gpt" } });
    expect(shownOptions()).toEqual([
      "ai-model-option-openai-gpt-4.1",
      "ai-model-option-openai-gpt-6.1-sol",
      "ai-model-option-openai-gpt-6-luna",
      "ai-model-option-openai-gpt-4o",
    ]);
    expect(search()).toHaveAttribute("aria-activedescendant", option("openai-gpt-4.1").id);
    expect(screen.getByTestId("ai-model-option-openai-gpt-4.1-favorite")).not.toHaveClass("opacity-0");
    fireEvent.change(search(), { target: { value: "claude sonnet 5.5" } });
    expect(shownOptions()).toEqual(["ai-model-option-anthropic-claude-sonnet-5-5"]);
  });

  it("names a searched model's group beside its entry", () => {
    const grouped = agents({
      entries: [agent("codex")],
      groupsFor: () => [{ id: "fast", heading: "Fast", models: [{ id: "spark", name: "Spark" }] }],
    });
    render(<ModelPickerPopup model={model({ sources: [providers, grouped] })} onClose={vi.fn()} />);
    fireEvent.change(search(), { target: { value: "spark" } });
    const heading = en.models.groupHeading.replace("{{entry}}", "Codex").replace("{{group}}", "Fast");
    expect(screen.getByTestId("ai-model-option-fast-spark")).toHaveAccessibleName(`Spark, ${heading}`);
  });

  it("starts the list at the top again after a new rail entry or a search", () => {
    render(<ModelPickerPopup model={model()} onClose={vi.fn()} />);
    screen.getByRole("listbox").scrollTop = 200;
    fireEvent.click(within(rail()).getByRole("button", { name: "Anthropic" }));
    expect(screen.getByRole("listbox").scrollTop).toBe(0);
    screen.getByRole("listbox").scrollTop = 200;
    fireEvent.change(search(), { target: { value: "gpt" } });
    expect(screen.getByRole("listbox").scrollTop).toBe(0);
  });

  it("moves through the models and back to the rail with the keyboard", () => {
    const picked = model();
    render(<ModelPickerPopup model={picked} onClose={vi.fn()} />);
    const field = search();
    expect(field).toHaveAttribute("aria-activedescendant", option("openai-gpt-6.1-sol").id);
    fireEvent.keyDown(field, { key: "ArrowDown" });
    expect(field).toHaveAttribute("aria-activedescendant", option("openai-gpt-6-luna").id);

    fireEvent.keyDown(field, { key: "ArrowLeft" });
    const openai = screen.getByRole("button", { name: "OpenAI" });
    expect(openai).toHaveFocus();
    fireEvent.keyDown(openai, { key: "ArrowDown" });
    expect(screen.getByRole("button", { name: "Anthropic" })).toHaveFocus();
    expect(option("anthropic-claude-sonnet-5-5")).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("button", { name: "Anthropic" }), { key: "ArrowRight" });
    expect(field).toHaveFocus();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(picked.onPick).toHaveBeenCalledWith("anthropic", "claude-sonnet-5-5");
  });

  it("leaves keys on the search field's clear button to the button", () => {
    const picked = model();
    render(<ModelPickerPopup model={picked} onClose={vi.fn()} />);
    fireEvent.change(search(), { target: { value: "gpt" } });
    const clear = screen.getByRole("button", { name: "Clear filter" });
    fireEvent.keyDown(clear, { key: "Enter" });
    fireEvent.keyDown(clear, { key: "ArrowDown" });
    expect(picked.onPick).not.toHaveBeenCalled();
    fireEvent.click(clear);
    expect(search()).toHaveValue("");
  });

  it("stands placeholders in while the agents load", () => {
    render(
      <ModelPickerPopup
        model={model({ sources: [agents({ state: "loading", entries: [] })], selectedEntryId: null })}
        onClose={vi.fn()}
      />,
    );
    expect(within(rail()).getAllByTestId("ai-model-rail-placeholder")).toHaveLength(3);
    const loading = screen.getByRole("status");
    expect(loading).toHaveTextContent(en.models.loading);
    expect(loading.closest('[aria-busy="true"]')).not.toBeNull();
  });

  it("shows Loading models, not a CLI agent, while the Oleafly providers load", () => {
    const picked = model({ sources: [builtInPickerSource([], { loading: true }), agents()], selectedEntryId: null });
    render(<ModelPickerPopup model={picked} onClose={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent(en.models.loading);
    expect(screen.queryByTestId("ai-model-note")).toBeNull();
    expect(within(rail()).getByRole("button", { name: "Codex" })).toHaveAttribute("aria-pressed", "false");
  });

  it("offers Retry when the agents could not load", () => {
    const retry = vi.fn();
    const picked = model({
      runtime: "acp",
      selectedEntryId: null,
      sources: [providers, agents({ state: "error", entries: [], retry: { label: "Retry", run: retry } })],
    });
    render(<ModelPickerPopup model={picked} onClose={vi.fn()} />);
    expect(screen.getByRole("alert")).toHaveTextContent(en.models.agentsFailed);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it("sends people to provider settings when no Oleafly provider is set up", () => {
    const picked = model({ sources: [builtInPickerSource([]), agents()], selectedEntryId: null });
    render(<ModelPickerPopup model={picked} onClose={vi.fn()} />);
    expect(screen.getByText(en.models.noProvider)).toBeVisible();
    fireEvent.click(screen.getByTestId("ai-model-set-up-provider"));
    expect(picked.onOpenProviderSettings).toHaveBeenCalledOnce();
  });

  it("ends with the model columns, with no options area and no context ring", () => {
    render(<ModelPickerPopup model={model()} onClose={vi.fn()} />);
    const popup = screen.getByTestId("assistant-model-popup");
    expect(popup.lastElementChild).toBe(screen.getByTestId("ai-model-columns"));
    expect(within(popup).queryByRole("switch")).toBeNull();
    expect(within(popup).queryByTestId("ai-context-ring")).toBeNull();
  });
});
