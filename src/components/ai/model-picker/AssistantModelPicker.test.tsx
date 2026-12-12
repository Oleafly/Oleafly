// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ModelPickerModel, PickerSource } from "@/components/ai/assistant-contracts";
import en from "@/i18n/locales/en/ai.json" with { type: "json" };
import { configuredModelGroups } from "@/lib/ai-model-groups";
import { AssistantModelPicker, preloadModelPicker } from "./AssistantModelPicker";
import { builtInPickerSource } from "./built-in-source";

vi.mock("@/components/ai/acp/acp-picker-data", () => ({ useAcpModelRefresh: () => null }));

Element.prototype.scrollIntoView = vi.fn();

const providers = builtInPickerSource([
  {
    id: "openai",
    name: "OpenAI",
    models: [
      { id: "gpt-sol", name: "GPT Sol" },
      { id: "gpt-luna", name: "GPT Luna" },
    ],
  },
]);

const agents: PickerSource = {
  id: "acp",
  state: "ready",
  entries: [
    {
      id: "codex",
      kind: "agent",
      name: "Codex",
      logo: (size) => <span data-testid={`codex-logo-${size}`} />,
      readiness: "ready",
      agentId: "codex",
    },
  ],
  groupsFor: () => "after-start",
};

function model(overrides: Partial<ModelPickerModel> = {}): ModelPickerModel {
  return {
    runtime: "built-in",
    sources: [providers, agents],
    selectedEntryId: "openai",
    selectedModelId: "gpt-sol",
    selectedLabel: "GPT Sol",
    onPick: vi.fn(),
    ...overrides,
  };
}

function trigger(): HTMLElement {
  return screen.getByRole("combobox", { name: en.models.ariaLabel });
}

function showTooltip() {
  fireEvent.mouseEnter(trigger().parentElement as HTMLElement);
  act(() => vi.advanceTimersByTime(400));
  return screen.getByRole("tooltip");
}

beforeAll(() => preloadModelPicker(), 30_000);

afterEach(() => {
  vi.useRealTimers();
});

describe("AssistantModelPicker", () => {
  it("is the AI model combobox with its hooks, logo and model name", () => {
    const marked: PickerSource = {
      ...providers,
      entries: providers.entries.map((entry) => ({ ...entry, logo: () => <span data-testid="chosen-logo" /> })),
    };
    render(<AssistantModelPicker model={model({ sources: [marked, agents] })} dataTour="ai-provider-model" />);
    const button = trigger();
    expect(button).toHaveAttribute("data-testid", "assistant-model-picker");
    expect(button).toHaveAttribute("data-runtime", "built-in");
    expect(button).not.toHaveAttribute("data-acp-status");
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button).toHaveTextContent("GPT Sol");
    expect(within(button).getByTestId("chosen-logo")).toBeInTheDocument();
    expect(button.closest('[data-tour="ai-provider-model"]')).not.toBeNull();
    expect(button).toHaveClass("h-7", "text-sm", "font-medium", "min-w-13", "shrink");
    expect(button).not.toHaveClass("shrink-0");
    expect(within(button).getByText("GPT Sol")).toHaveClass("max-w-56", "truncate");
  });

  it("draws the selected entry's logo when no logo is given, and still names a model the list no longer has", () => {
    render(
      <AssistantModelPicker
        model={model({ runtime: "acp", selectedEntryId: "codex", selectedModelId: "o9", selectedLabel: "Retired model" })}
      />,
    );
    expect(within(trigger()).getByTestId("codex-logo-16")).toBeInTheDocument();
    expect(trigger()).toHaveTextContent("Retired model");
    render(<AssistantModelPicker model={model({ selectedEntryId: "gone", selectedLabel: "Old provider model" })} />);
    expect(screen.getByText("Old provider model")).toBeInTheDocument();
  });

  it("marks a model its provider no longer offers as unavailable, on screen, in its description and its tooltip", () => {
    vi.useFakeTimers();
    const groups = configuredModelGroups(
      {
        keys: { openai: "sk" },
        customProviders: [],
        providerModels: { openai: [{ id: "gpt-sol", name: "GPT Sol", enabled: true, source: "fetched" }] },
      },
      { keep: { providerId: "openai", modelId: "gpt-retired" } },
    );
    const sources = [builtInPickerSource(groups), agents];
    const { unmount } = render(<AssistantModelPicker model={model({ sources })} />);
    expect(screen.queryByTestId("assistant-model-unavailable")).toBeNull();
    expect(trigger()).not.toHaveAttribute("aria-describedby");
    unmount();

    render(<AssistantModelPicker model={model({ sources, selectedModelId: "gpt-retired", selectedLabel: "gpt-retired" })} />);
    expect(within(trigger()).getByTestId("assistant-model-unavailable")).toHaveTextContent(en.models.unavailable);
    expect(trigger()).toHaveAccessibleDescription(en.models.unavailableNote);
    expect(showTooltip()).toHaveTextContent(en.models.unavailableNote);
  });

  it("holds the context ring and the usage line in its tooltip, then the model and effort", () => {
    vi.useFakeTimers();
    render(
      <AssistantModelPicker
        model={model({
          effortLabel: "High",
          usage: { snapshot: { context: { used: 80, size: 100 } }, line: "80% of the context window used" },
        })}
      />,
    );
    expect(screen.queryByTestId("ai-context-ring")).toBeNull();
    const tooltip = showTooltip();
    expect(within(tooltip).getByTestId("ai-context-ring")).toHaveAttribute("data-tone", "warning");
    expect(tooltip).toHaveTextContent("80% of the context window used");
    expect(tooltip).toHaveTextContent(en.models.withEffort.replace("{{model}}", "GPT Sol").replace("{{effort}}", "High"));
  });

  it("says so when the context window is unknown", () => {
    vi.useFakeTimers();
    render(<AssistantModelPicker model={model({ usage: { snapshot: { context: { used: 5, size: 0 } }, line: null } })} />);
    const tooltip = showTooltip();
    expect(within(tooltip).getByTestId("ai-context-ring")).toHaveAttribute("data-state", "unknown");
    expect(tooltip).toHaveTextContent(en.usage.contextUnknown);
  });

  it("draws only the logo, the model name and the chevron, since plan, web and persona live in the row", () => {
    render(<AssistantModelPicker model={model()} />);
    const button = trigger();
    expect(button).toHaveTextContent("GPT Sol");
    expect(button.querySelector("[data-indicator]")).toBeNull();
  });

  it("shows a CLI agent's status as a dot, a data hook and a description", () => {
    vi.useFakeTimers();
    render(
      <AssistantModelPicker
        model={model({
          runtime: "acp",
          selectedEntryId: "codex",
          selectedModelId: null,
          selectedLabel: "Default",
          status: { tone: "busy", label: "Codex · running" },
        })}
      />,
    );
    const button = trigger();
    expect(button).toHaveAttribute("data-runtime", "acp");
    expect(button).toHaveAttribute("data-acp-status", "busy");
    expect(within(button).getByTestId("assistant-model-status")).toHaveClass("motion-safe:animate-pulse");
    expect(button).toHaveAccessibleDescription("Codex · running");
    expect(showTooltip()).not.toHaveTextContent("Codex · running");
  });

  it("cannot open while a send is in flight", () => {
    render(<AssistantModelPicker model={model({ disabled: true })} />);
    const button = trigger();
    expect(button).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(button);
    expect(screen.queryByTestId("assistant-model-popup")).toBeNull();
    expect(button).toHaveAttribute("aria-expanded", "false");
  });

  it("closes when a send starts while it is open, and stays closed when the send ends", async () => {
    const reported = vi.fn();
    function Controlled({ sending }: Readonly<{ sending: boolean }>) {
      const [open, setOpen] = useState(true);
      return (
        <AssistantModelPicker
          model={model({ disabled: sending })}
          open={open}
          onOpenChange={(next) => {
            reported(next);
            setOpen(next);
          }}
        />
      );
    }
    const { rerender } = render(<Controlled sending={false} />);
    await screen.findByTestId("assistant-model-popup");
    rerender(<Controlled sending />);
    await waitFor(() => expect(screen.queryByTestId("assistant-model-popup")).toBeNull());
    expect(reported).toHaveBeenLastCalledWith(false);
    rerender(<Controlled sending={false} />);
    expect(screen.queryByTestId("assistant-model-popup")).toBeNull();
    expect(trigger()).toHaveAttribute("aria-expanded", "false");
  });

  it("forgets its own open state when it locks, so unlocking does not reopen it", async () => {
    const { rerender } = render(<AssistantModelPicker model={model()} />);
    fireEvent.click(trigger());
    await screen.findByTestId("assistant-model-popup");
    rerender(<AssistantModelPicker model={model({ disabled: true })} />);
    await waitFor(() => expect(screen.queryByTestId("assistant-model-popup")).toBeNull());
    rerender(<AssistantModelPicker model={model()} />);
    expect(screen.queryByTestId("assistant-model-popup")).toBeNull();
  });

  it("keeps its tooltip away while the popup is open", async () => {
    render(<AssistantModelPicker model={model()} />);
    fireEvent.click(trigger());
    await screen.findByTestId("assistant-model-popup");
    vi.useFakeTimers();
    fireEvent.mouseEnter(trigger().parentElement as HTMLElement);
    act(() => vi.advanceTimersByTime(400));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("opens the popup above the prompt, picks, closes and puts focus back in the prompt", async () => {
    const picked = model();
    render(
      <div data-composer-shell="">
        <textarea aria-label={"Prompt"} defaultValue={"Hello"} />
        <AssistantModelPicker model={picked} />
      </div>,
    );
    fireEvent.click(trigger());
    const popup = await screen.findByTestId("assistant-model-popup");
    expect(trigger()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("dialog", { name: en.models.ariaLabel })).toHaveAttribute("data-glass");
    expect(within(popup).queryByTestId("ai-context-ring")).toBeNull();
    fireEvent.click(within(popup).getByTestId("ai-model-option-openai-gpt-luna"));
    expect(picked.onPick).toHaveBeenCalledWith("openai", "gpt-luna");
    await waitFor(() => expect(screen.queryByTestId("assistant-model-popup")).toBeNull());
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Prompt" })).toHaveFocus());
  });

  it("closes on Escape and returns to the prompt", async () => {
    render(
      <div data-composer-shell="">
        <textarea aria-label={"Prompt"} />
        <AssistantModelPicker model={model()} />
      </div>,
    );
    fireEvent.click(trigger());
    const popup = await screen.findByTestId("assistant-model-popup");
    fireEvent.keyDown(within(popup).getByRole("searchbox"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("assistant-model-popup")).toBeNull());
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Prompt" })).toHaveFocus());
  });

  it("clears a typed search with the first Escape and closes on the next one", async () => {
    render(<AssistantModelPicker model={model()} />);
    fireEvent.click(trigger());
    const popup = await screen.findByTestId("assistant-model-popup");
    const field = within(popup).getByRole("searchbox");
    fireEvent.change(field, { target: { value: "luna" } });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(field).toHaveValue("");
    expect(screen.getByTestId("assistant-model-popup")).toBeInTheDocument();
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("assistant-model-popup")).toBeNull());
  });

  it("stays open for the Escape an input method uses to end a composition, and closes on the next one", async () => {
    render(<AssistantModelPicker model={model()} />);
    fireEvent.click(trigger());
    const popup = await screen.findByTestId("assistant-model-popup");
    const field = within(popup).getByRole("searchbox");
    fireEvent.keyDown(field, { key: "Escape", isComposing: true });
    fireEvent.keyDown(field, { key: "Escape", keyCode: 229 });
    expect(screen.getByTestId("assistant-model-popup")).toBeInTheDocument();
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("assistant-model-popup")).toBeNull());
  });

  it("opens from an outside command and reports when it closes", async () => {
    function Controlled() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            {"Open picker"}
          </button>
          <span data-testid="state">{String(open)}</span>
          <AssistantModelPicker model={model()} open={open} onOpenChange={setOpen} />
        </>
      );
    }
    render(<Controlled />);
    fireEvent.click(screen.getByRole("button", { name: "Open picker" }));
    const popup = await screen.findByTestId("assistant-model-popup");
    fireEvent.keyDown(within(popup).getByRole("searchbox"), { key: "Escape" });
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("false"));
  });

  it("skips rendering again while its props stay the same, so typing never redraws it", () => {
    const logo = vi.fn((size: number) => <span data-size={size} />);
    const shown = model({ sources: [{ ...providers, entries: providers.entries.map((entry) => ({ ...entry, logo })) }] });
    const { rerender } = render(<AssistantModelPicker model={shown} />);
    rerender(<AssistantModelPicker model={shown} />);
    expect(logo).toHaveBeenCalledTimes(1);
  });
});
