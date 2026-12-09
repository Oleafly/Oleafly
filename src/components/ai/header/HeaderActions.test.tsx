// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { BarChart3, History, Plus, Settings2, Wrench } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HeaderAction } from "@/components/ai/assistant-contracts";
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { HeaderActions, headerActionSlots } from "./HeaderActions";

const MORE = enShell.toolbar.moreActions;
const clientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");

function rowWidth(pixels: number) {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return this.dataset.testid === "assistant-header-actions" ? pixels : 0;
    },
  });
}

afterEach(() => {
  if (clientWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", clientWidth);
});

function action(id: string, label: string, over: Partial<HeaderAction> = {}): HeaderAction {
  const icons = { new: Plus, history: History, tools: Wrench, usage: BarChart3, settings: Settings2 } as const;
  return { id, label, icon: icons[id as keyof typeof icons] ?? Plus, onSelect: vi.fn(), ...over };
}

const ACTIONS: readonly HeaderAction[] = [
  action("history", "Chat history", { dataTour: "ai-history" }),
  action("tools", "Tools · 4 of 5 enabled"),
  action("usage", "Usage report", { testId: "header-usage" }),
  action("settings", "Assistant settings", { disabled: true }),
];

describe("HeaderActions", () => {
  it("draws every action as a muted 1.75rem icon button when the row has room", () => {
    rowWidth(400);
    render(<HeaderActions actions={ACTIONS} />);

    const history = screen.getByRole("button", { name: "Chat history" });
    expect(history).toHaveClass("size-7", "text-muted-foreground");
    expect(history).toHaveAttribute("data-tour", "ai-history");
    expect(screen.getByRole("button", { name: "Tools · 4 of 5 enabled" })).toBeInTheDocument();
    expect(screen.getByTestId("header-usage")).toHaveAccessibleName("Usage report");
    expect(screen.getByRole("button", { name: "Assistant settings" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: MORE })).toBeNull();
  });

  it("keeps each action in its slot when another tab's actions differ", () => {
    rowWidth(400);
    const builtIn = [action("history", "Chat history"), action("tools", "Tools"), action("usage", "Usage report"), action("settings", "Assistant settings")];
    const agent = [action("history", "Chat history"), action("usage", "Usage report"), action("agent-setup", "Agent setup")];
    const slots = headerActionSlots([builtIn, agent]);
    expect(slots).toEqual(["history", "tools", "usage", "settings"]);

    const view = render(<HeaderActions actions={agent} slots={slots} />);
    const row = screen.getByTestId("assistant-header-actions");
    const order = () =>
      [...row.querySelectorAll("button, [data-header-slot]")].map(
        (node) => node.getAttribute("data-header-slot") ?? node.getAttribute("aria-label"),
      );
    expect(order()).toEqual(["Chat history", "tools", "Usage report", "Agent setup"]);

    view.rerender(<HeaderActions actions={builtIn} slots={slots} />);
    expect(order()).toEqual(["Chat history", "Tools", "Usage report", "Assistant settings"]);
  });

  it("runs an action from its button", () => {
    rowWidth(400);
    const actions = [action("new", "New chat")];
    render(<HeaderActions actions={actions} />);

    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(actions[0].onSelect).toHaveBeenCalledOnce();
  });

  it("folds actions into More from the right when the row is short", () => {
    rowWidth(60);
    render(<HeaderActions actions={ACTIONS} />);

    expect(screen.getByRole("button", { name: "Chat history" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Usage report" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: MORE }));
    const menu = screen.getByRole("menu");
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Tools · 4 of 5 enabled",
      "Usage report",
      "Assistant settings",
    ]);
    expect(within(menu).getByRole("menuitem", { name: "Assistant settings" })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(within(menu).getByTestId("header-usage"));
    expect(ACTIONS[2].onSelect).toHaveBeenCalledOnce();
  });

  it("asks for the room its actions need and leaves the rest of the row its reserve", () => {
    rowWidth(400);
    const { rerender } = render(<HeaderActions actions={ACTIONS} />);
    expect(screen.getByTestId("assistant-header-actions").style.minWidth).toBe("min(7.375rem, max(1.75rem, calc(100% - 8rem)))");

    rerender(<HeaderActions actions={ACTIONS} reserveRem={12} />);
    expect(screen.getByTestId("assistant-header-actions").style.minWidth).toBe("min(7.375rem, max(1.75rem, calc(100% - 12rem)))");
  });

  it("renders nothing without actions", () => {
    const { container } = render(<HeaderActions actions={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
