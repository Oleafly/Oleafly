// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ModelPickerModel, PickerEntry, PickerSource } from "@/components/ai/assistant-contracts";
import en from "@/i18n/locales/en/ai.json" with { type: "json" };
import { FAVORITES_ITEM, FAVORITES_RAIL_KEY, initialRailKey, ProviderRail, railKey, railSections } from "./ProviderRail";

function entry(id: string, overrides: Partial<PickerEntry> = {}): PickerEntry {
  return {
    id,
    kind: "provider",
    name: id.toUpperCase(),
    logo: (size) => <span data-testid={`logo-${id}`} data-size={size} />,
    readiness: "ready",
    testId: `rail-${id}`,
    ...overrides,
  };
}

function source(id: PickerSource["id"], entries: PickerEntry[], state: PickerSource["state"] = "ready"): PickerSource {
  return { id, entries, state, groupsFor: () => [] };
}

function model(overrides: Partial<ModelPickerModel> = {}): ModelPickerModel {
  return {
    runtime: "built-in",
    sources: [],
    selectedEntryId: null,
    selectedModelId: null,
    selectedLabel: "",
    onPick: vi.fn(),
    ...overrides,
  };
}

describe("railSections", () => {
  it("keeps the sources in order and leaves out an empty agent source", () => {
    const sections = railSections([
      source("built-in", [entry("openai")]),
      source("acp", []),
    ]);
    expect(sections.map((section) => section.map((item) => item.kind))).toEqual([["entry"]]);
  });

  it("stands three placeholders in for a loading source and one row for a failed one", () => {
    const sections = railSections([source("built-in", [], "loading"), source("acp", [entry("codex")], "error")]);
    expect(sections[0].map((item) => item.kind)).toEqual(["loading", "loading", "loading"]);
    expect(sections[1].map((item) => item.kind)).toEqual(["error"]);
  });

  it("offers provider set-up when no Oleafly provider is configured", () => {
    expect(railSections([source("built-in", [])])[0].map((item) => item.kind)).toEqual(["setup"]);
  });
});

describe("initialRailKey", () => {
  const items = railSections([source("built-in", [entry("openai"), entry("anthropic")]), source("acp", [entry("codex")])]).flat();

  it("starts on the selected entry, then on the runtime's first entry", () => {
    expect(initialRailKey(items, model({ selectedEntryId: "anthropic" }))).toBe(railKey("built-in", "anthropic"));
    expect(initialRailKey(items, model({ runtime: "acp", selectedEntryId: "missing" }))).toBe(railKey("acp", "codex"));
    expect(initialRailKey(items, model({ selectedEntryId: null }))).toBe(railKey("built-in", "openai"));
    expect(initialRailKey([], model())).toBeNull();
    expect(initialRailKey([FAVORITES_ITEM, ...items], model({ selectedEntryId: null }))).toBe(railKey("built-in", "openai"));
  });

  it("waits for the runtime's own source while it loads instead of starting on another source", () => {
    const loading = railSections([source("built-in", [], "loading"), source("acp", [entry("codex")])]).flat();
    expect(initialRailKey(loading, model())).toBeNull();
    expect(initialRailKey(loading, model({ runtime: "acp" }))).toBe(railKey("acp", "codex"));
    const failed = railSections([source("built-in", [entry("openai")]), source("acp", [], "error")]).flat();
    expect(initialRailKey(failed, model({ runtime: "acp" }))).toBe(railKey("acp", "error"));
  });
});

describe("ProviderRail", () => {
  const sections = railSections([
    source("built-in", [entry("openai"), entry("anthropic")]),
    source("acp", [entry("codex", { kind: "agent", readiness: "setup", reason: "Install the bridge" })]),
  ]);
  const codexName = en.models.railNotReady.replace("{{name}}", "CODEX");

  it("is a vertical toolbar of logo buttons with a divider between providers and agents", () => {
    render(
      <ProviderRail sections={sections} active={railKey("built-in", "openai")} label={"Providers and agents"} onActivate={vi.fn()} onEnterList={vi.fn()} />,
    );
    const rail = screen.getByRole("toolbar", { name: "Providers and agents" });
    expect(rail).toHaveAttribute("aria-orientation", "vertical");
    expect(screen.getAllByRole("separator")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "OPENAI" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "ANTHROPIC" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("logo-openai")).toHaveAttribute("data-size", "20");
    expect(screen.getByTestId("ai-model-rail-bar")).toBeInTheDocument();
  });

  it("shows an agent it can set up as usual, named by its state and described by its reason", () => {
    render(
      <ProviderRail sections={sections} active={null} label={"Providers and agents"} onActivate={vi.fn()} onEnterList={vi.fn()} />,
    );
    const codex = screen.getByRole("button", { name: codexName });
    expect(codex).not.toHaveAttribute("aria-disabled");
    expect(codex).toHaveAccessibleDescription("Install the bridge");
    expect(codex.firstElementChild).not.toHaveClass("opacity-50");
    expect(screen.queryByTestId("ai-model-rail-bar")).toBeNull();
  });

  it("dims an agent that cannot run here but keeps it reachable, described by its reason", () => {
    const onActivate = vi.fn();
    const dimmed = railSections([
      source("acp", [entry("goose", { kind: "agent", readiness: "unavailable", reason: "Not on this computer" })]),
    ]);
    render(
      <ProviderRail sections={dimmed} active={null} label={"Providers and agents"} onActivate={onActivate} onEnterList={vi.fn()} />,
    );
    const goose = screen.getByRole("button", { name: en.models.railUnavailable.replace("{{name}}", "GOOSE") });
    expect(goose).toHaveAttribute("aria-disabled", "true");
    expect(goose).not.toBeDisabled();
    expect(goose).toHaveAttribute("tabindex", "0");
    expect(goose).toHaveAccessibleDescription("Not on this computer");
    expect(goose).toHaveClass("hover:bg-transparent");
    expect(goose.firstElementChild).toHaveClass("opacity-50");
    fireEvent.click(goose);
    expect(onActivate).toHaveBeenCalledWith(railKey("acp", "goose"));
  });

  it("moves with Up and Down, keeps one tab stop, and hands Right to the list", () => {
    const onActivate = vi.fn();
    const onEnterList = vi.fn();
    render(
      <ProviderRail
        sections={sections}
        active={railKey("built-in", "openai")}
        label={"Providers and agents"}
        onActivate={onActivate}
        onEnterList={onEnterList}
      />,
    );
    const openai = screen.getByRole("button", { name: "OPENAI" });
    expect(openai).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("button", { name: "ANTHROPIC" })).toHaveAttribute("tabindex", "-1");

    fireEvent.keyDown(openai, { key: "ArrowDown" });
    expect(onActivate).toHaveBeenLastCalledWith(railKey("built-in", "anthropic"));
    expect(screen.getByRole("button", { name: "ANTHROPIC" })).toHaveFocus();
    fireEvent.keyDown(openai, { key: "End" });
    expect(onActivate).toHaveBeenLastCalledWith(railKey("acp", "codex"));
    fireEvent.keyDown(openai, { key: "ArrowUp" });
    expect(onActivate).toHaveBeenLastCalledWith(railKey("built-in", "openai"));
    fireEvent.keyDown(openai, { key: "ArrowRight" });
    expect(onEnterList).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: codexName }));
    expect(onActivate).toHaveBeenLastCalledWith(railKey("acp", "codex"));
    expect(onEnterList).toHaveBeenCalledTimes(2);
  });

  it("leaves arrows held with a modifier to the popup", () => {
    const onActivate = vi.fn();
    render(
      <ProviderRail
        sections={sections}
        active={railKey("built-in", "openai")}
        label={"Providers and agents"}
        onActivate={onActivate}
        onEnterList={vi.fn()}
      />,
    );
    const openai = screen.getByRole("button", { name: "OPENAI" });
    fireEvent.keyDown(openai, { key: "ArrowDown", metaKey: true, shiftKey: true });
    fireEvent.keyDown(openai, { key: "ArrowDown", ctrlKey: true, shiftKey: true });
    expect(onActivate).not.toHaveBeenCalled();
  });

  it("starts with a Favorites star and a divider before the providers", () => {
    const onActivate = vi.fn();
    render(
      <ProviderRail
        sections={[[FAVORITES_ITEM], ...sections]}
        active={FAVORITES_RAIL_KEY}
        label={"Providers and agents"}
        onActivate={onActivate}
        onEnterList={vi.fn()}
      />,
    );
    const rail = screen.getByRole("toolbar", { name: "Providers and agents" });
    const buttons = screen.getAllByRole("button");
    expect(buttons[0]).toHaveAccessibleName(en.models.favorites);
    expect(buttons[0]).toHaveAttribute("aria-pressed", "true");
    expect(buttons[0]).toHaveAttribute("tabindex", "0");
    expect(screen.getAllByRole("separator")).toHaveLength(2);
    expect(rail.firstElementChild?.nextElementSibling?.tagName).toBe("HR");
    fireEvent.keyDown(buttons[0], { key: "ArrowDown" });
    expect(onActivate).toHaveBeenLastCalledWith(railKey("built-in", "openai"));
  });

  it("marks the active entry only with the bar, slid to it and measured inside the rail", () => {
    const tops: Record<string, number> = {
      [railKey("built-in", "openai")]: 8,
      [railKey("built-in", "anthropic")]: 36,
      [railKey("acp", "codex")]: 81,
    };
    const descriptors = {
      top: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop"),
      height: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight"),
    };
    Object.defineProperty(HTMLElement.prototype, "offsetTop", {
      configurable: true,
      get(this: HTMLElement) {
        return tops[this.dataset.railKey ?? ""] ?? 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        return this.dataset.railKey ? 24 : 0;
      },
    });
    try {
      const props = { sections, label: "Providers and agents", onActivate: vi.fn(), onEnterList: vi.fn() };
      const { rerender } = render(<ProviderRail {...props} active={railKey("built-in", "openai")} />);
      const rail = screen.getByRole("toolbar", { name: "Providers and agents" });
      const openai = screen.getByRole("button", { name: "OPENAI" });
      expect(openai.parentElement?.closest(".relative")).toBe(rail);
      expect(openai).toHaveClass("size-9");
      expect(openai.className).not.toMatch(/(^|\s)bg-/);
      expect(screen.getByTestId("ai-model-rail-bar")).toHaveClass("right-1", "w-[3px]", "h-5");
      expect(screen.getByTestId("ai-model-rail-bar")).toHaveStyle({ top: "10px" });

      rerender(<ProviderRail {...props} active={railKey("built-in", "anthropic")} />);
      expect(screen.getByTestId("ai-model-rail-bar")).toHaveStyle({ top: "38px" });

      rerender(<ProviderRail {...props} active={railKey("acp", "codex")} />);
      expect(screen.getByTestId("ai-model-rail-bar")).toHaveStyle({ top: "83px" });
    } finally {
      for (const [name, descriptor] of [["offsetTop", descriptors.top], ["offsetHeight", descriptors.height]] as const) {
        if (descriptor) Object.defineProperty(HTMLElement.prototype, name, descriptor);
      }
    }
  });
});
