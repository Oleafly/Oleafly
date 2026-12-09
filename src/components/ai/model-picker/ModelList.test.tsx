// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en/ai.json" with { type: "json" };
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import {
  filterModelGroups,
  ModelList,
  type ModelListGroup,
  type ModelListPick,
  useModelListNav,
} from "./ModelList";

Element.prototype.scrollIntoView = vi.fn();

const GROUPS: ModelListGroup[] = [
  {
    id: "openai",
    heading: "OpenAI",
    models: [
      { id: "sol", name: "GPT Sol", trust: "verified" },
      { id: "blocked", name: "GPT Old", trust: "blocked", blockedReason: "Breaks tool calls." },
      { id: "luna", name: "GPT Luna", description: "Fast and small" },
    ],
  },
  { id: "anthropic", heading: "Anthropic", models: [{ id: "sonnet", name: "Claude Sonnet", testId: "custom-sonnet" }] },
];

function Harness({
  groups = GROUPS,
  current = null,
  onChoose = vi.fn(),
}: Readonly<{ groups?: ModelListGroup[]; current?: ModelListPick | null; onChoose?: (pick: ModelListPick) => void }>) {
  const nav = useModelListNav({ groups, current, onChoose });
  return (
    <>
      <input aria-label={"Search"} aria-activedescendant={nav.activeId} onKeyDown={(event) => nav.onKeyDown(event)} />
      <ModelList nav={nav} groups={groups} label={"Models"} emptyTitle={"Nothing"} emptyHint={"Try again"} />
    </>
  );
}

describe("ModelList", () => {
  it("lists every model as an option with its test id, headings and badges", () => {
    render(<Harness current={{ groupId: "anthropic", modelId: "sonnet" }} />);
    const list = screen.getByRole("listbox", { name: "Models" });
    expect(list).toHaveTextContent("OpenAI");
    expect(list).toHaveTextContent("Anthropic");
    expect(screen.getAllByRole("option")).toHaveLength(4);
    expect(screen.getByTestId("ai-model-option-openai-sol")).toHaveTextContent("GPT Sol");
    expect(screen.getByTestId("ai-model-trust-verified")).toBeInTheDocument();
    expect(screen.getByTestId("ai-model-option-openai-luna")).toHaveTextContent("Fast and small");
    const sonnet = screen.getByTestId("custom-sonnet");
    expect(sonnet.querySelector('[data-slot="check-badge"]')).not.toBeNull();
    expect(screen.getByTestId("ai-model-option-openai-sol").querySelector('[data-slot="check-badge"]')).toBeNull();
  });

  it("starts on the current model, skips blocked ones and picks with Enter", () => {
    const onChoose = vi.fn();
    render(<Harness current={{ groupId: "openai", modelId: "sol" }} onChoose={onChoose} />);
    const search = screen.getByRole("textbox", { name: "Search" });
    expect(screen.getByTestId("ai-model-option-openai-sol")).toHaveAttribute("aria-selected", "true");
    expect(search).toHaveAttribute("aria-activedescendant", screen.getByTestId("ai-model-option-openai-sol").id);

    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(screen.getByTestId("ai-model-option-openai-luna")).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onChoose).toHaveBeenCalledWith({ groupId: "openai", modelId: "luna" });
  });

  it("leaves the Enter that confirms an IME composition to the input method", () => {
    const onChoose = vi.fn();
    render(<Harness onChoose={onChoose} />);
    const search = screen.getByRole("textbox", { name: "Search" });
    fireEvent.keyDown(search, { key: "Enter", keyCode: 229 });
    fireEvent.keyDown(search, { key: "Enter", isComposing: true });
    fireEvent.keyDown(search, { key: "ArrowDown", keyCode: 229 });
    expect(onChoose).not.toHaveBeenCalled();
    expect(screen.getByTestId("ai-model-option-openai-sol")).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onChoose).toHaveBeenCalledWith({ groupId: "openai", modelId: "sol" });
  });

  it("wraps around from the first option and from no highlight", () => {
    render(<Harness />);
    const search = screen.getByRole("textbox", { name: "Search" });
    expect(screen.getByTestId("ai-model-option-openai-sol")).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(search, { key: "ArrowUp" });
    expect(screen.getByTestId("custom-sonnet")).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(screen.getByTestId("ai-model-option-openai-sol")).toHaveAttribute("aria-selected", "true");
  });

  it("keeps a blocked model visible and hoverable but never picks it", () => {
    const onChoose = vi.fn();
    render(<Harness onChoose={onChoose} />);
    const blocked = screen.getByTestId("ai-model-option-openai-blocked");
    expect(blocked).toHaveAttribute("aria-disabled", "true");
    expect(blocked).toHaveAccessibleName(/Blocked\. Breaks tool calls\./);
    fireEvent.mouseEnter(blocked);
    expect(blocked).toHaveAttribute("aria-selected", "true");
    fireEvent.click(blocked);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Search" }), { key: "Enter" });
    expect(onChoose).not.toHaveBeenCalled();
  });

  it("brings the highlighted option into view when the keys move it, not when the pointer does", () => {
    const scroll = vi.mocked(Element.prototype.scrollIntoView);
    render(<Harness />);
    scroll.mockClear();
    fireEvent.mouseEnter(screen.getByTestId("ai-model-option-openai-luna"));
    expect(scroll).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Search" }), { key: "ArrowDown" });
    expect(scroll.mock.contexts).toContain(screen.getByTestId("custom-sonnet"));
  });

  it("marks a model its provider no longer offers", () => {
    render(<Harness groups={[{ id: "openai", models: [{ id: "gone", name: "GPT Gone", unavailable: true }] }]} />);
    const gone = screen.getByTestId("ai-model-option-openai-gone");
    expect(gone).toHaveAccessibleName(`GPT Gone ${en.models.unavailable}`);
    expect(within(gone).getByText(en.models.unavailable)).toHaveAttribute("data-tooltip", en.models.unavailableNote);
  });

  it("says so when nothing matches", () => {
    render(<Harness groups={[]} />);
    expect(screen.getByText("Nothing")).toBeInTheDocument();
    expect(screen.getByText("Try again")).toBeInTheDocument();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });
});

describe("ModelList names", () => {
  it("shows a cut model name in full in one list tooltip, and no tooltip when it fits", () => {
    vi.useFakeTimers();
    const sizes = {
      scroll: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollWidth"),
      client: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth"),
    };
    Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
      configurable: true,
      get(this: HTMLElement) {
        return this.textContent === "A very long model name" ? 300 : 10;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 100 });
    try {
      render(
        <Harness
          groups={[
            { id: "lab", models: [{ id: "long", name: "A very long model name" }, { id: "short", name: "Tiny" }] },
          ]}
        />,
      );
      fireEvent.pointerOver(screen.getByText("A very long model name"));
      act(() => vi.advanceTimersByTime(400));
      expect(screen.getByRole("tooltip")).toHaveTextContent("A very long model name");
      fireEvent.pointerOver(screen.getByText("Tiny"));
      act(() => vi.advanceTimersByTime(400));
      expect(screen.queryByRole("tooltip")).toBeNull();
    } finally {
      for (const [name, descriptor] of [["scrollWidth", sizes.scroll], ["clientWidth", sizes.client]] as const) {
        if (descriptor) Object.defineProperty(HTMLElement.prototype, name, descriptor);
      }
      vi.useRealTimers();
    }
  });

  it("explains a capability chip through the list tooltip instead of one tooltip per chip", () => {
    vi.useFakeTimers();
    try {
      render(
        <Harness
          groups={[
            {
              id: "lab",
              models: [
                {
                  id: "wide",
                  name: "Wide",
                  metadata: {
                    name: "Wide",
                    contextWindow: 200_000,
                    inputModalities: ["text"],
                    outputModalities: ["text"],
                    reasoning: false,
                    attachment: false,
                    structuredOutput: false,
                    status: "active",
                  },
                },
              ],
            },
          ]}
        />,
      );
      const chip = screen.getByTestId("ai-model-chip-context");
      expect(chip.closest("[data-tooltip]")).toBe(chip);
      fireEvent.pointerOver(chip);
      act(() => vi.advanceTimersByTime(400));
      expect(screen.getAllByRole("tooltip")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

const PICKER_GROUPS: ModelListGroup[] = [
  {
    id: "openai",
    subtitle: "OpenAI",
    logo: <span data-testid="openai-logo" />,
    models: [
      { id: "sol", name: "GPT Sol", favorite: true },
      { id: "luna", name: "GPT Luna", favorite: false, fresh: true },
      { id: "old", name: "GPT Old", favorite: false, trust: "blocked", blockedReason: "Breaks tool calls." },
    ],
  },
  {
    id: "openai-legacy",
    subtitle: "OpenAI",
    fold: { open: false, label: "Legacy models", detail: "2 models", testId: "legacy-fold" },
    models: [
      { id: "four", name: "GPT Four", favorite: false },
      { id: "three", name: "GPT Three", favorite: false },
    ],
  },
];

function PickerHarness({
  groups = PICKER_GROUPS,
  current = { groupId: "openai", modelId: "sol" },
  onChoose = vi.fn(),
  onToggleFold = vi.fn(),
  onToggleFavorite = vi.fn(),
  quietStars = false,
}: Readonly<{
  groups?: ModelListGroup[];
  current?: ModelListPick | null;
  onChoose?: (pick: ModelListPick) => void;
  onToggleFold?: (groupId: string) => void;
  onToggleFavorite?: (pick: ModelListPick, favorite: boolean) => void;
  quietStars?: boolean;
}>) {
  const nav = useModelListNav({ groups, current, onChoose, onToggleFold });
  return (
    <>
      <input aria-label={"Search"} aria-activedescendant={nav.activeId} onKeyDown={(event) => nav.onKeyDown(event)} />
      <ModelList
        nav={nav}
        groups={groups}
        label={"Models"}
        layout="picker"
        onToggleFavorite={onToggleFavorite}
        quietStars={quietStars}
      />
      <output data-testid="slots">{[1, 2, 3].map((slot) => nav.slotPick(slot)?.modelId ?? "-").join(",")}</output>
    </>
  );
}

describe("ModelList picker rows", () => {
  it("draws two lines, the model and its provider, and names the option with both", () => {
    render(<PickerHarness />);
    const sol = screen.getByTestId("ai-model-option-openai-sol");
    expect(sol).toHaveAccessibleName("GPT Sol, OpenAI");
    expect(sol).toHaveTextContent("OpenAI");
    expect(within(sol).getByTestId("openai-logo")).toBeInTheDocument();
    expect(sol.querySelector('[data-slot="check-badge"]')).not.toBeNull();
    expect(screen.getByTestId("ai-model-option-openai-luna").querySelector('[data-slot="check-badge"]')).toBeNull();
  });

  it("numbers the first models it can pick, skipping blocked and folded rows", () => {
    render(<PickerHarness />);
    const sol = screen.getByTestId("ai-model-option-openai-sol");
    expect(within(sol).getByText("Ctrl+1")).toBeInTheDocument();
    expect(sol).toHaveAttribute("aria-keyshortcuts", "Control+1");
    expect(within(screen.getByTestId("ai-model-option-openai-luna")).getByText("Ctrl+2")).toBeInTheDocument();
    const blocked = screen.getByTestId("ai-model-option-openai-old");
    expect(blocked).not.toHaveAttribute("aria-keyshortcuts");
    expect(within(blocked).queryByText(/Ctrl\+/)).toBeNull();
    expect(screen.getByTestId("slots")).toHaveTextContent("sol,luna,-");
    expect(within(screen.getByTestId("legacy-fold")).queryByText(/Ctrl\+/)).toBeNull();
  });

  it("folds older models under one row that opens in place and never takes a number", () => {
    const onToggleFold = vi.fn();
    const { rerender } = render(<PickerHarness onToggleFold={onToggleFold} />);
    const fold = screen.getByTestId("legacy-fold");
    expect(fold).toHaveAttribute("role", "option");
    expect(fold).toHaveAttribute("aria-expanded", "false");
    expect(fold).toHaveTextContent("Legacy models");
    expect(fold).toHaveTextContent("2 models");
    expect(screen.queryByTestId("ai-model-option-openai-legacy-four")).toBeNull();
    const search = screen.getByRole("textbox", { name: "Search" });
    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(fold).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onToggleFold).toHaveBeenCalledWith("openai-legacy");
    fireEvent.click(fold);
    expect(onToggleFold).toHaveBeenCalledTimes(2);

    const open = PICKER_GROUPS.map((group) => (group.fold ? { ...group, fold: { ...group.fold, open: true } } : group));
    rerender(<PickerHarness groups={open} onToggleFold={onToggleFold} />);
    expect(screen.getByTestId("legacy-fold")).toHaveAttribute("aria-expanded", "true");
    const four = screen.getByTestId("ai-model-option-openai-legacy-four");
    expect(within(four).getByText("Ctrl+3")).toBeInTheDocument();
    expect(screen.getByTestId("slots")).toHaveTextContent("sol,luna,four");
  });

  it("stars a model without picking it, and keeps the star of a favorite in view", () => {
    const onChoose = vi.fn();
    const onToggleFavorite = vi.fn();
    render(<PickerHarness onChoose={onChoose} onToggleFavorite={onToggleFavorite} />);
    const solStar = screen.getByTestId("ai-model-option-openai-sol-favorite");
    const lunaStar = screen.getByTestId("ai-model-option-openai-luna-favorite");
    expect(solStar).toHaveAccessibleName(en.models.removeFavorite);
    expect(solStar).not.toHaveClass("opacity-0");
    expect(lunaStar).toHaveAccessibleName(en.models.addFavorite);
    expect(lunaStar).toHaveClass("opacity-0", "group-hover/row:opacity-100", "focus-visible:opacity-100");
    fireEvent.click(lunaStar);
    expect(onToggleFavorite).toHaveBeenCalledWith({ groupId: "openai", modelId: "luna" }, true);
    fireEvent.click(solStar);
    expect(onToggleFavorite).toHaveBeenLastCalledWith({ groupId: "openai", modelId: "sol" }, false);
    expect(onChoose).not.toHaveBeenCalled();
    expect(screen.getByTestId("ai-model-option-openai-old-favorite")).toBeDisabled();
  });

  it("pins the key hint to the right edge with the star just before it, outside the option", () => {
    render(<PickerHarness />);
    const sol = screen.getByTestId("ai-model-option-openai-sol");
    const star = screen.getByTestId("ai-model-option-openai-sol-favorite");
    expect(sol).not.toContainElement(star);
    expect(within(sol).getByText("Ctrl+1").previousElementSibling).toHaveClass("size-6");
    expect(star.nextElementSibling).toHaveTextContent("Ctrl+1");
    expect(star.nextElementSibling).toHaveClass("invisible");
    const old = screen.getByTestId("ai-model-option-openai-old-favorite");
    expect(old.nextElementSibling).toBeNull();
  });

  it("tells screen readers which row is the current model", () => {
    render(<PickerHarness />);
    expect(screen.getByTestId("ai-model-option-openai-sol")).toHaveAccessibleDescription(en.models.current);
    expect(screen.getByTestId("ai-model-option-openai-luna")).toHaveAccessibleDescription(en.models.newModel);
  });

  it("hides even the filled stars until hover on the favorites list", () => {
    render(<PickerHarness quietStars />);
    expect(screen.getByTestId("ai-model-option-openai-sol-favorite")).toHaveClass("opacity-0");
  });

  it("marks a new model, and reads out why a blocked model cannot be picked", () => {
    const onChoose = vi.fn();
    render(<PickerHarness onChoose={onChoose} />);
    const luna = screen.getByTestId("ai-model-option-openai-luna");
    expect(luna).toHaveTextContent(enCommon.state.new);
    expect(luna).toHaveAccessibleDescription(en.models.newModel);
    const blocked = screen.getByTestId("ai-model-option-openai-old");
    expect(blocked).toHaveAttribute("aria-disabled", "true");
    expect(blocked).toHaveAccessibleDescription("Breaks tool calls.");
    expect(blocked).toHaveAttribute("data-tooltip", "Breaks tool calls.");
    fireEvent.click(blocked);
    expect(onChoose).not.toHaveBeenCalled();
  });

  it("marks a model its provider no longer offers and says so to screen readers", () => {
    render(
      <PickerHarness
        groups={[{ id: "openai", subtitle: "OpenAI", models: [{ id: "gone", name: "GPT Gone", favorite: false, unavailable: true }] }]}
        current={{ groupId: "openai", modelId: "gone" }}
      />,
    );
    const gone = screen.getByTestId("ai-model-option-openai-gone");
    expect(gone).toHaveAccessibleName("GPT Gone, OpenAI");
    expect(gone).toHaveTextContent(en.models.unavailable);
    expect(gone).toHaveAccessibleDescription(`${en.models.current}. ${en.models.unavailableNote}`);
    expect(gone).toHaveAttribute("data-tooltip", en.models.unavailableNote);
    expect(within(gone).getByText("Ctrl+1")).toBeInTheDocument();
  });

  it("leaves the star out where a row cannot be a favorite", () => {
    render(
      <PickerHarness groups={[{ id: "codex", subtitle: "Codex", models: [{ id: "default", name: "Codex" }] }]} current={null} />,
    );
    expect(screen.queryByRole("button", { name: en.models.addFavorite })).toBeNull();
  });
});

describe("filterModelGroups", () => {
  it("matches the heading, name, id and description, and drops empty groups", () => {
    expect(filterModelGroups(GROUPS, "anthro").map((group) => group.id)).toEqual(["anthropic"]);
    expect(filterModelGroups(GROUPS, "small")[0].models.map((model) => model.id)).toEqual(["luna"]);
    expect(filterModelGroups(GROUPS, "SOL")[0].models.map((model) => model.id)).toEqual(["sol"]);
    expect(filterModelGroups(GROUPS, "  ")).toHaveLength(2);
    expect(filterModelGroups(GROUPS, "nothing here")).toEqual([]);
  });
});
