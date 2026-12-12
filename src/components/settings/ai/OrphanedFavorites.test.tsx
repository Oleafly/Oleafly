// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };
import type { AppConfig } from "@/lib/tauri";
import { useToastStore } from "@/store/toast";
import { OrphanedFavorites, orphanedFavorites } from "./OrphanedFavorites";

const { state, saveFavorites } = vi.hoisted(() => ({
  state: {
    config: null as AppConfig | null,
    agents: undefined as { definition: { id: string } }[] | undefined,
  },
  saveFavorites: vi.fn(),
}));

vi.mock("@/hooks/use-provider-config", () => ({
  useProviderConfig: () => ({ config: state.config, failed: false }),
}));

vi.mock("@/components/ai/use-agent-targets", () => ({
  useAcpCatalog: () => ({ data: state.agents }),
}));

vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri")>()),
  setAiModelFavorites: saveFavorites,
}));

const strings = enSettings.ai.models.favorites;

function removeName(model: string, provider: string): string {
  return strings.removeOrphanAriaLabel.replace("{{model}}", model).replace("{{provider}}", provider);
}

function config(favorites: { provider: string; model: string }[], overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    ai_provider: "openai",
    ai_api_key: "",
    ai_keys: { openai: "sk" },
    ai_custom_providers: [
      { id: "lmstudio", name: "LM Studio", baseURL: "http://localhost:1234/v1", keyOptional: true },
      { id: "lab", name: "Lab", baseURL: "http://lab.test/v1" },
    ],
    ai_model_favorites: favorites,
    ...overrides,
  } as unknown as AppConfig;
}

const FAVORITES = [
  { provider: "openai", model: "gpt-6-luna" },
  { provider: "anthropic", model: "claude-opus-5-5" },
  { provider: "lmstudio", model: "qwen" },
  { provider: "lab", model: "lab-1" },
  { provider: "gone-lab", model: "lab-1" },
  { provider: "acp:codex", model: "gpt-6.1-sol" },
  { provider: "acp:retired", model: "old" },
];

beforeEach(() => {
  state.config = config(FAVORITES);
  state.agents = [{ definition: { id: "codex" } }];
  saveFavorites.mockReset();
  useToastStore.setState({ toasts: [] });
});

describe("orphanedFavorites", () => {
  const known = new Set(["acp:codex"]);

  it("lists favorites whose provider or agent is no longer set up, in stored order", () => {
    expect(orphanedFavorites(config(FAVORITES), known)).toEqual([
      { provider: "anthropic", model: "claude-opus-5-5" },
      { provider: "lab", model: "lab-1" },
      { provider: "gone-lab", model: "lab-1" },
      { provider: "acp:retired", model: "old" },
    ]);
  });

  it("keeps agent favorites out of the list until the agent catalog is known", () => {
    expect(orphanedFavorites(config(FAVORITES), null).map((favorite) => favorite.provider)).toEqual([
      "anthropic",
      "lab",
      "gone-lab",
    ]);
  });

  it("counts a provider set up through the older single key as configured, and lists nothing without favorites", () => {
    const legacy = config(FAVORITES, { ai_provider: "anthropic", ai_api_key: "sk-old", ai_keys: {} });
    expect(orphanedFavorites(legacy, known).map((favorite) => favorite.provider)).toEqual([
      "openai",
      "lab",
      "gone-lab",
      "acp:retired",
    ]);
    expect(orphanedFavorites(config([], { ai_model_favorites: undefined }), known)).toEqual([]);
  });
});

describe("OrphanedFavorites", () => {
  it("lists the favorites this computer can't use, named by provider, each with its own remove button", () => {
    render(<OrphanedFavorites />);
    const section = screen.getByTestId("ai-orphaned-favorites");
    expect(within(section).getByText(strings.title)).toBeVisible();
    expect(within(section).getByText(strings.description)).toBeVisible();
    expect(within(section).getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "claude-opus-5-5Anthropic",
      "lab-1Lab",
      "lab-1gone-lab",
      "oldretired",
    ]);
    expect(within(section).getByRole("button", { name: removeName("lab-1", "Lab") })).toBeEnabled();
    expect(within(section).getByRole("button", { name: removeName("lab-1", "gone-lab") })).toBeEnabled();
  });

  it("shows nothing when every favorite still has its provider", () => {
    state.config = config([{ provider: "openai", model: "gpt-6-luna" }]);
    const { container } = render(<OrphanedFavorites />);
    expect(container).toBeEmptyDOMElement();
  });

  it("waits for the agent catalog before calling an agent favorite stray", () => {
    state.agents = undefined;
    render(<OrphanedFavorites />);
    expect(screen.queryByTestId("ai-orphaned-favorite-acp:retired-old")).toBeNull();
    expect(screen.getByTestId("ai-orphaned-favorite-gone-lab-lab-1")).toBeInTheDocument();
  });

  it("drops a favorite at once through the shared favorites save and tells the open views", async () => {
    const heard = vi.fn();
    window.addEventListener("oleafly:ai-config-changed", heard);
    const saved = config(FAVORITES.filter((favorite) => favorite.provider !== "gone-lab"));
    saveFavorites.mockResolvedValue(saved);
    try {
      render(<OrphanedFavorites />);
      fireEvent.click(screen.getByRole("button", { name: removeName("lab-1", "gone-lab") }));
      expect(screen.queryByTestId("ai-orphaned-favorite-gone-lab-lab-1")).toBeNull();
      expect(screen.getByTestId("ai-orphaned-favorite-lab-lab-1")).toBeInTheDocument();
      await waitFor(() => expect(heard).toHaveBeenCalledOnce());
      expect(saveFavorites).toHaveBeenCalledExactlyOnceWith([{ provider: "gone-lab", model: "lab-1", favorite: false }]);
      expect((heard.mock.calls[0][0] as CustomEvent<AppConfig>).detail).toBe(saved);
    } finally {
      window.removeEventListener("oleafly:ai-config-changed", heard);
    }
  });

  it("brings the favorite back and says so when it could not be removed", async () => {
    saveFavorites.mockRejectedValue(new Error("disk full"));
    render(<OrphanedFavorites />);
    fireEvent.click(screen.getByRole("button", { name: removeName("old", "retired") }));
    expect(screen.queryByTestId("ai-orphaned-favorite-acp:retired-old")).toBeNull();
    await waitFor(() =>
      expect(useToastStore.getState().toasts.map((toast) => toast.message)).toContain(enAi.models.favoriteFailed),
    );
    expect(await screen.findByTestId("ai-orphaned-favorite-acp:retired-old")).toBeInTheDocument();
  });
});
