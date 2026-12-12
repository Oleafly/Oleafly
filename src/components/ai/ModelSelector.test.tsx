// @vitest-environment jsdom

import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { ModelSelector, ModelTrustBadge } from "./ModelSelector";

Element.prototype.scrollIntoView = vi.fn();

const groups = [
  {
    id: "openai",
    name: "OpenAI",
    models: [
      { id: "gpt-5.6-luna", name: "GPT-5.6 Luna" },
      { id: "gpt-5.6-sol", name: "GPT-5.6 Sol" },
    ],
  },
  {
    id: "anthropic",
    name: "Anthropic",
    models: [{ id: "claude-sonnet", name: "Claude Sonnet" }],
  },
];

beforeAll(async () => {
  render(<ModelSelector providerId="openai" modelId="gpt-5.6-luna" groups={groups} onChange={vi.fn()} />);
  fireEvent.click(screen.getByRole("combobox", { name: "AI model" }));
  await screen.findByRole("combobox", { name: "Search models" });
  cleanup();
});

describe("ModelSelector", () => {
  it("loads its list on first open and then opens at once", () => {
    render(<ModelSelector providerId="openai" modelId="gpt-5.6-luna" groups={groups} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("combobox", { name: "AI model" }));
    expect(screen.getByRole("combobox", { name: "Search models" })).toHaveFocus();
  });

  it("keeps the selected model name in its tooltip when the label collapses", async () => {
    render(
      <ModelSelector
        compact
        providerId="openai"
        modelId="gpt-5.6-luna"
        groups={groups}
        onChange={vi.fn()}
      />,
    );

    const trigger = screen.getByRole("combobox", { name: "AI model" });
    fireEvent.mouseEnter(trigger.parentElement as HTMLElement);

    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "GPT-5.6 Luna. Switch provider or model",
    );
  });

  it("opens from an external command and reports when the picker closes", () => {
    function ControlledPicker() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            {"Open model picker"}
          </button>
          <ModelSelector
            open={open}
            onOpenChange={setOpen}
            providerId="openai"
            modelId="gpt-5.6-luna"
            groups={groups}
            onChange={() => {}}
          />
        </>
      );
    }

    render(<ControlledPicker />);
    fireEvent.click(screen.getByRole("button", { name: "Open model picker" }));
    const search = screen.getByRole("combobox", { name: "Search models" });
    expect(search).toBeInTheDocument();
    expect(search).toHaveFocus();
    expect(search.closest("[data-state='open']")).toHaveClass("z-[80]");

    fireEvent.click(screen.getByText("GPT-5.6 Sol"));
    expect(screen.queryByRole("combobox", { name: "Search models" })).not.toBeInTheDocument();
  });

  it("gives the compact trigger readable text by default, centred without full-size padding", () => {
    render(
      <ModelSelector
        compact
        providerId="openai"
        modelId="gpt-5.6-luna"
        groups={groups}
        onChange={vi.fn()}
      />,
    );

    const trigger = screen.getByRole("combobox", { name: "AI model" });
    expect(trigger).toHaveClass("text-xs", "items-center", "py-0", "leading-none");
    expect(trigger).not.toHaveClass("text-[0.625rem]");
  });

  it("moves through the list with the arrow keys from the search field and picks with Enter", () => {
    const onChange = vi.fn();
    render(<ModelSelector providerId="openai" modelId="gpt-5.6-luna" groups={groups} onChange={onChange} />);

    fireEvent.click(screen.getByRole("combobox", { name: "AI model" }));
    const search = screen.getByRole("combobox", { name: "Search models" });
    const luna = screen.getByTestId("ai-model-option-openai-gpt-5.6-luna");
    expect(search).toHaveAttribute("aria-activedescendant", luna.id);
    expect(luna.querySelector('[data-slot="check-badge"]')).not.toBeNull();

    fireEvent.keyDown(search, { key: "ArrowDown" });
    const sol = screen.getByTestId("ai-model-option-openai-gpt-5.6-sol");
    expect(sol).toHaveAttribute("aria-selected", "true");
    expect(search).toHaveAttribute("aria-activedescendant", sol.id);

    fireEvent.keyDown(search, { key: "ArrowUp" });
    fireEvent.keyDown(search, { key: "ArrowUp" });
    expect(screen.getByTestId("ai-model-option-anthropic-claude-sonnet")).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(search, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("anthropic", "claude-sonnet");
    expect(screen.queryByRole("combobox", { name: "Search models" })).not.toBeInTheDocument();
  });

  it("opens on the model in use and brings it into view", async () => {
    const scroll = vi.mocked(Element.prototype.scrollIntoView);
    scroll.mockClear();
    render(
      <ModelSelector
        providerId="anthropic"
        modelId="claude-sonnet"
        groups={groups}
        onChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("combobox", { name: "AI model" }));
    const current = screen.getByTestId("ai-model-option-anthropic-claude-sonnet");

    await waitFor(() => expect(current).toHaveAttribute("aria-selected", "true"));
    expect(screen.getByTestId("ai-model-option-openai-gpt-5.6-luna")).toHaveAttribute("aria-selected", "false");
    await waitFor(() => expect(scroll.mock.contexts).toContain(current));
  });

  it("filters by model name or provider and handles an empty result", () => {
    render(
      <ModelSelector
        providerId="openai"
        modelId="gpt-5.6-luna"
        groups={groups}
        onChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("combobox", { name: "AI model" }));
    const search = screen.getByRole("combobox", { name: "Search models" });

    fireEvent.change(search, { target: { value: "sonnet" } });
    expect(screen.getByText("Claude Sonnet")).toBeInTheDocument();
    expect(screen.queryByText("GPT-5.6 Sol")).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: "not-a-model" } });
    expect(screen.getByText("No models found")).toBeInTheDocument();
    expect(screen.getByText("Try a different search.")).toBeInTheDocument();
  });

  it("shows a new search's results from the top of the list", () => {
    render(
      <ModelSelector
        providerId="openai"
        modelId="gpt-5.6-luna"
        groups={groups}
        onChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("combobox", { name: "AI model" }));
    const list = screen.getByRole("listbox");
    list.scrollTop = 240;

    fireEvent.change(screen.getByRole("combobox", { name: "Search models" }), { target: { value: "sol" } });

    expect(screen.getByText("GPT-5.6 Sol")).toBeInTheDocument();
    expect(list.scrollTop).toBe(0);
  });

  it("shows trust badges and capability chips beside each model", () => {
    render(
      <ModelSelector
        providerId="openai"
        modelId="gpt-5.6-luna"
        groups={[
          {
            id: "openai",
            name: "OpenAI",
            models: [
              {
                id: "gpt-5.6-luna",
                name: "GPT-5.6 Luna",
                trust: "verified",
                metadata: {
                  name: "GPT-5.6 Luna",
                  contextWindow: 128000,
                  inputModalities: ["text", "image"],
                  outputModalities: ["text"],
                  toolCall: true,
                  reasoning: true,
                  attachment: true,
                  structuredOutput: true,
                  status: "deprecated",
                },
              },
              { id: "gpt-5.6-sol", name: "GPT-5.6 Sol", trust: "untested" },
              { id: "plain", name: "Plain" },
            ],
          },
        ]}
        onChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("combobox", { name: "AI model" }));

    expect(screen.getByTestId("ai-model-trust-verified")).toHaveTextContent("Verified");
    expect(screen.getByTestId("ai-model-trust-untested")).toHaveTextContent("Untested");
    expect(screen.getByTestId("ai-model-chip-context")).toHaveTextContent("128k");
    expect(screen.getByTestId("ai-model-chip-vision")).toHaveTextContent("Vision");
    expect(screen.getByTestId("ai-model-chip-tools")).toHaveTextContent("Tools");
    expect(screen.getByTestId("ai-model-chip-reasoning")).toHaveTextContent("Reasoning");
    expect(screen.getByTestId("ai-model-chip-deprecated")).toHaveTextContent("Deprecated");
    expect(screen.queryByTestId("ai-model-trust-blocked")).not.toBeInTheDocument();

    const luna = screen.getByTestId("ai-model-option-openai-gpt-5.6-luna");
    expect(luna).toHaveAccessibleName(/Accepts images/);
    expect(luna).toHaveAccessibleName(/Can call tools/);
    expect(luna).toHaveAccessibleName(/The provider has deprecated this model/);
    expect(luna).not.toHaveAccessibleName(/128k/);
  });

  it("keeps a blocked model visible but not selectable, with its reason", async () => {
    const onChange = vi.fn();
    render(
      <ModelSelector
        providerId="openai"
        modelId="gpt-5.6-luna"
        groups={[
          {
            id: "openai",
            name: "OpenAI",
            models: [
              { id: "gpt-5.6-luna", name: "GPT-5.6 Luna", trust: "verified" },
              {
                id: "gpt-5.6-sol",
                name: "GPT-5.6 Sol",
                trust: "blocked",
                blockedReason: "Its thinking output breaks the assistant loop.",
              },
            ],
          },
        ]}
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole("combobox", { name: "AI model" }));
    const blocked = screen.getByTestId("ai-model-option-openai-gpt-5.6-sol");
    expect(blocked).toHaveAttribute("aria-disabled", "true");
    expect(blocked).toHaveAccessibleName(
      /Blocked\. Its thinking output breaks the assistant loop\./,
    );

    fireEvent.click(screen.getByText("GPT-5.6 Sol"));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("combobox", { name: "Search models" })).toBeInTheDocument();

    const badge = screen.getByTestId("ai-model-trust-blocked");
    fireEvent.mouseEnter(badge.parentElement as HTMLElement);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Its thinking output breaks the assistant loop.",
    );
  });

  it("selects a filtered model and closes the picker", () => {
    const onChange = vi.fn();
    render(
      <ModelSelector
        providerId="openai"
        modelId="gpt-5.6-luna"
        groups={groups}
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole("combobox", { name: "AI model" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Search models" }), {
      target: { value: "sol" },
    });
    fireEvent.click(screen.getByText("GPT-5.6 Sol"));

    expect(onChange).toHaveBeenCalledWith("openai", "gpt-5.6-sol");
    expect(
      screen.queryByRole("combobox", { name: "Search models" }),
    ).not.toBeInTheDocument();
  });
});

describe("ModelSelector labels and reset", () => {
  it("names a model that is not in the list by its id, and asks for a model when none is set", () => {
    const { rerender } = render(
      <ModelSelector providerId="openai" modelId="gpt-legacy" groups={groups} onChange={vi.fn()} />,
    );
    expect(screen.getByRole("combobox", { name: "AI model" })).toHaveTextContent("gpt-legacy");

    rerender(<ModelSelector providerId="" modelId="" groups={groups} onChange={vi.fn()} />);
    expect(screen.getByRole("combobox", { name: "AI model" })).toHaveTextContent("Select a model");
  });

  it("forgets the search when the picker closes", () => {
    render(<ModelSelector providerId="openai" modelId="gpt-5.6-luna" groups={groups} onChange={vi.fn()} />);
    const trigger = screen.getByRole("combobox", { name: "AI model" });
    fireEvent.click(trigger);
    fireEvent.change(screen.getByRole("combobox", { name: "Search models" }), { target: { value: "sonnet" } });

    fireEvent.keyDown(screen.getByRole("combobox", { name: "Search models" }), { key: "Escape" });
    expect(screen.queryByRole("combobox", { name: "Search models" })).toBeNull();
    fireEvent.click(trigger);

    expect(screen.getByRole("combobox", { name: "Search models" })).toHaveValue("");
    expect(screen.getByText("GPT-5.6 Sol")).toBeInTheDocument();
  });
});

describe("ModelTrustBadge", () => {
  it("renders nothing for a model with no trust verdict", () => {
    const { container } = render(<ModelTrustBadge trust={undefined} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("makes a blocked badge reachable by keyboard and reads out its reason", () => {
    render(<ModelTrustBadge trust="blocked" reason="Fails tool calls." focusable />);

    const badge = screen.getByTestId("ai-model-trust-blocked");
    expect(badge.tagName).toBe("BUTTON");
    expect(badge).toHaveTextContent("Blocked. Fails tool calls.");
  });

  it("keeps other verdicts as plain labels even when focusable", () => {
    render(<ModelTrustBadge trust="verified" focusable />);

    expect(screen.getByTestId("ai-model-trust-verified").tagName).toBe("SPAN");
  });
});

