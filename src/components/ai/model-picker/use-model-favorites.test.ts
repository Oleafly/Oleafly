// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "@/lib/tauri";
import { useToastStore } from "@/store/toast";
import { modelKey } from "@/lib/ai-model-state";
import { useModelFavorites } from "./use-model-favorites";

const { saveFavorites } = vi.hoisted(() => ({ saveFavorites: vi.fn() }));

vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri")>()),
  setAiModelFavorites: saveFavorites,
}));

const GPT = modelKey("openai", "gpt-6-luna");

function config(favorites: { provider: string; model: string }[]): AppConfig {
  return { ai_model_favorites: favorites } as unknown as AppConfig;
}

beforeEach(() => {
  saveFavorites.mockReset();
});

describe("useModelFavorites", () => {
  it("reads the stored favorites", () => {
    const { result } = renderHook(() => useModelFavorites([{ provider: "openai", model: "gpt-6-luna" }]));
    expect(result.current.keys).toEqual(new Set([GPT]));
  });

  it("shows a change at once and sends the wanted states in order, so two quick clicks end where they started", async () => {
    const answers: ((config: AppConfig) => void)[] = [];
    saveFavorites.mockImplementation(() => new Promise<AppConfig>((resolve) => answers.push(resolve)));
    const { result } = renderHook(() => useModelFavorites([]));

    act(() => result.current.set("openai", "gpt-6-luna", true));
    expect(result.current.keys.has(GPT)).toBe(true);
    act(() => result.current.set("openai", "gpt-6-luna", false));
    expect(result.current.keys.has(GPT)).toBe(false);

    await waitFor(() => expect(saveFavorites).toHaveBeenCalledTimes(1));
    await act(async () => answers[0](config([{ provider: "openai", model: "gpt-6-luna" }])));
    await waitFor(() => expect(saveFavorites).toHaveBeenCalledTimes(2));
    expect(result.current.keys.has(GPT)).toBe(false);
    await act(async () => answers[1](config([])));

    expect(saveFavorites.mock.calls).toEqual([
      [[{ provider: "openai", model: "gpt-6-luna", favorite: true }]],
      [[{ provider: "openai", model: "gpt-6-luna", favorite: false }]],
    ]);
    expect(result.current.keys.has(GPT)).toBe(false);
  });

  it("goes back to the stored state and says so when the save fails", async () => {
    saveFavorites.mockRejectedValue(new Error("disk full"));
    const { result } = renderHook(() => useModelFavorites([]));
    act(() => result.current.set("openai", "gpt-6-luna", true));
    expect(result.current.keys.has(GPT)).toBe(true);
    await waitFor(() => expect(result.current.keys.has(GPT)).toBe(false));
    expect(useToastStore.getState().toasts.some((toast) => toast.kind === "error")).toBe(true);
  });
});
