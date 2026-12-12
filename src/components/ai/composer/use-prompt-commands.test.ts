// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en/ai.json" with { type: "json" };

const state = vi.hoisted(() => ({
  imported: 0,
  failing: false,
  gate: Promise.resolve(),
  files: { engine: { capabilities: { formatting_profile: "latex" } } },
}));
const logError = vi.hoisted(() => vi.fn(async (_scope: string, _error: unknown) => {}));

vi.mock("@/components/ai/prompt-shortcuts", async (importOriginal) => {
  if (state.failing) throw new Error("The prompt list did not load.");
  state.imported += 1;
  await state.gate;
  return importOriginal();
});

vi.mock("@/lib/log", () => ({ logError }));

vi.mock("@/store/files", () => ({
  useFilesStore: (selector: (files: typeof state.files) => unknown) => selector(state.files),
}));

import { usePromptCommands } from "./use-prompt-commands";

describe("usePromptCommands", () => {
  it("loads nothing while prompts are off", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => usePromptCommands(false, vi.fn()));
    vi.advanceTimersByTime(5_000);
    vi.useRealTimers();
    expect(result.current).toEqual([]);
    expect(state.imported).toBe(0);
  });

  it("logs a prompt list that fails to load and lists no prompts", async () => {
    state.failing = true;
    const { result } = renderHook(() => usePromptCommands(true, vi.fn()));

    await waitFor(() => expect(logError).toHaveBeenCalledWith("load prompt shortcuts", expect.any(Error)));
    expect(result.current).toEqual([]);
    state.failing = false;
  });

  it("loads the prompts once after the app goes idle, even past a composer that closed meanwhile, and lists them under Prompts", async () => {
    let release!: () => void;
    state.gate = new Promise((resolve) => {
      release = resolve;
    });
    const closed = renderHook(() => usePromptCommands(true, vi.fn()));
    await waitFor(() => expect(state.imported).toBe(1));
    closed.unmount();

    const { result } = renderHook(() => usePromptCommands(true, vi.fn()));
    expect(result.current).toEqual([]);
    release();
    await waitFor(() => expect(result.current.length).toBeGreaterThan(0));
    expect(state.imported).toBe(1);
    expect(new Set(result.current.map((item) => item.group))).toEqual(new Set([en.composer.prompts]));
    const improve = result.current.find((item) => item.id === "prompt:improve-writing");
    expect(improve?.label).toBe(en.shortcuts.improveWriting.label);
    expect(improve?.insertText).toBeUndefined();
  });

  it("hands the picked prompt's text to the caller, which puts it in the box", async () => {
    const onPick = vi.fn();
    const { result } = renderHook(({ pick }) => usePromptCommands(true, pick), { initialProps: { pick: onPick } });
    await waitFor(() => expect(result.current.length).toBeGreaterThan(0));
    result.current.find((item) => item.id === "prompt:generate-table")?.run?.();
    expect(onPick).toHaveBeenCalledWith("Draft a LaTeX table for: ");
  });

  it("speaks Typst in a Typst project", async () => {
    state.files = { engine: { capabilities: { formatting_profile: "typst" } } };
    const onPick = vi.fn();
    const { result } = renderHook(() => usePromptCommands(true, onPick));
    await waitFor(() => expect(result.current.length).toBeGreaterThan(0));
    result.current.find((item) => item.id === "prompt:generate-table")?.run?.();
    expect(onPick).toHaveBeenCalledWith("Draft a Typst table for: ");
  });
});
