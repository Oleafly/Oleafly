// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Download, GitFork, Trash2 } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AssistantHeaderModel, HeaderMenuItem } from "@/components/ai/assistant-contracts";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import { confirmWord } from "@/lib/test-utils";
import { ConversationCrumb } from "./ConversationCrumb";

const TITLE = "Draft the related work";
const EXPORT: HeaderMenuItem = { id: "export", label: "Export chat", onSelect: () => {} };

function model(over: Partial<AssistantHeaderModel> = {}): AssistantHeaderModel {
  return {
    title: TITLE,
    untitledLabel: enAi.history.untitled,
    menu: [EXPORT],
    actions: [],
    ...over,
  };
}

function titleButton() {
  return screen.getByTestId("assistant-conversation-title");
}

function openMenu() {
  fireEvent.click(titleButton());
  return screen.findByRole("menu", { name: enAi.acp.header.menu });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("ConversationCrumb", () => {
  it("shows the conversation title as the crumb's only place", () => {
    render(<ConversationCrumb header={model()} />);

    const crumb = screen.getByRole("navigation", { name: enAi.header.crumbLabel });
    const list = within(crumb).getByRole("list");
    expect(list.tagName).toBe("OL");
    expect(list).toHaveClass("text-muted-foreground");
    expect(within(list).getAllByRole("listitem").map((item) => item.textContent)).toEqual([TITLE]);
    expect(crumb.querySelector('[data-slot="breadcrumb-separator"]')).toBeNull();
  });

  it("names the title button by the title, or by the untitled label in muted text", () => {
    const { rerender } = render(<ConversationCrumb header={model()} />);
    expect(titleButton()).toHaveAccessibleName(TITLE);
    expect(titleButton()).toHaveAttribute("aria-haspopup", "menu");
    expect(titleButton()).toHaveClass("text-foreground", "font-medium");

    rerender(<ConversationCrumb header={model({ title: null })} />);
    expect(titleButton()).toHaveAccessibleName(enAi.history.untitled);
    expect(titleButton()).toHaveClass("text-muted-foreground");
  });

  it("keeps the chevron invisible until the crumb is hovered or focused, and always shows it for coarse pointers", () => {
    render(<ConversationCrumb header={model()} />);

    expect(screen.getByRole("navigation")).toHaveClass("group/crumb");
    const chevron = titleButton().querySelector("svg.lucide-chevron-down");
    expect(chevron).toHaveAttribute("aria-hidden", "true");
    expect(chevron).toHaveClass(
      "opacity-0",
      "group-hover/crumb:opacity-100",
      "group-focus-within/crumb:opacity-100",
      "pointer-coarse:opacity-100",
      "motion-safe:transition-opacity",
      "motion-safe:duration-150",
    );
    expect(chevron?.getAttribute("class")).not.toMatch(/(?:^|\s)transition-opacity/);
  });

  it("lists Rename first, the producer's items next and destructive ones last in red, with reasons as descriptions", async () => {
    const exportChat = vi.fn();
    render(
      <ConversationCrumb
        header={model({
          onRename: vi.fn(),
          menu: [
            { id: "delete", label: "Delete chat", icon: Trash2, destructive: true, onSelect: vi.fn(), testId: "crumb-delete" },
            { id: "export", label: "Export chat", icon: Download, onSelect: exportChat },
            {
              id: "fork",
              label: "Fork conversation",
              icon: GitFork,
              disabled: true,
              reason: "This agent cannot fork conversations.",
              onSelect: vi.fn(),
            },
          ],
        })}
      />,
    );

    const menu = await openMenu();
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      enCommon.actions.rename,
      "Export chat",
      "Fork conversationThis agent cannot fork conversations.",
      "Delete chat",
    ]);
    const separators = within(menu).getAllByRole("separator");
    expect(separators).toHaveLength(1);
    expect(separators[0].nextElementSibling).toBe(screen.getByTestId("crumb-delete"));
    expect(screen.getByTestId("crumb-delete")).toHaveClass("text-destructive");
    expect(within(menu).getByRole("menuitem", { name: /Fork conversation/ })).toHaveAttribute("aria-disabled", "true");

    fireEvent.click(within(menu).getByRole("menuitem", { name: "Export chat" }));
    expect(exportChat).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("puts a separator where an item asks for one", async () => {
    render(
      <ConversationCrumb
        header={model({
          menu: [
            { id: "export", label: "Export chat", onSelect: vi.fn() },
            { id: "sign-out", label: "Sign out of Claude", separatorBefore: true, onSelect: vi.fn() },
          ],
        })}
      />,
    );

    const menu = await openMenu();
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Export chat",
      "Sign out of Claude",
    ]);
    expect(within(menu).getAllByRole("separator")).toHaveLength(1);
  });

  it("renames on double-click: the field selects the title, Enter saves a trimmed title and returns focus", async () => {
    const onRename = vi.fn();
    render(<ConversationCrumb header={model({ onRename })} />);

    fireEvent.doubleClick(titleButton());
    const field = (await screen.findByRole("textbox", { name: enAi.acp.history.renameLabel })) as HTMLInputElement;
    await waitFor(() => expect(field).toHaveFocus());
    expect(field.value).toBe(TITLE);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, TITLE.length]);

    fireEvent.change(field, { target: { value: "  Methods  " } });
    fireEvent.keyDown(field, { key: "Enter" });

    expect(onRename).toHaveBeenCalledExactlyOnceWith("Methods");
    expect(screen.queryByRole("textbox")).toBeNull();
    await waitFor(() => expect(titleButton()).toHaveFocus());
  });

  it("names an untitled conversation from an empty field", async () => {
    const onRename = vi.fn();
    render(<ConversationCrumb header={model({ title: null, onRename })} />);

    fireEvent.doubleClick(titleButton());
    const field = (await screen.findByRole("textbox", { name: enAi.acp.history.renameLabel })) as HTMLInputElement;
    expect(field.value).toBe("");
    fireEvent.change(field, { target: { value: "Methods" } });
    fireEvent.keyDown(field, { key: "Enter" });

    expect(onRename).toHaveBeenCalledExactlyOnceWith("Methods");
  });

  it("leaves the title alone when the chevron is double-clicked", () => {
    render(<ConversationCrumb header={model({ onRename: vi.fn() })} />);

    fireEvent.doubleClick(titleButton().querySelector("svg.lucide-chevron-down") as Element);

    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("opens the menu once for a mouse click, from the press rather than the click that follows", async () => {
    render(<ConversationCrumb header={model()} />);

    fireEvent.pointerDown(titleButton(), { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.click(titleButton(), { detail: 1 });

    expect(await screen.findByRole("menu", { name: enAi.acp.header.menu })).toBeInTheDocument();
    expect(titleButton()).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps the title on Escape, on an empty field and on an unchanged one", async () => {
    const onRename = vi.fn();
    render(<ConversationCrumb header={model({ onRename })} />);

    fireEvent.doubleClick(titleButton());
    let field = await screen.findByRole("textbox", { name: enAi.acp.history.renameLabel });
    fireEvent.change(field, { target: { value: "Something else" } });
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => expect(titleButton()).toHaveFocus());

    fireEvent.doubleClick(titleButton());
    field = await screen.findByRole("textbox", { name: enAi.acp.history.renameLabel });
    fireEvent.change(field, { target: { value: "   " } });
    fireEvent.keyDown(field, { key: "Enter" });

    fireEvent.doubleClick(titleButton());
    field = await screen.findByRole("textbox", { name: enAi.acp.history.renameLabel });
    fireEvent.change(field, { target: { value: ` ${TITLE} ` } });
    fireEvent.blur(field);

    expect(onRename).not.toHaveBeenCalled();
    expect(titleButton()).toHaveAccessibleName(TITLE);
  });

  it("ignores Enter while an input method is composing and cancels when focus moves to another button", async () => {
    const onRename = vi.fn();
    render(
      <>
        <ConversationCrumb header={model({ onRename })} />
        <button type="button">{"New chat"}</button>
      </>,
    );

    fireEvent.doubleClick(titleButton());
    const field = await screen.findByRole("textbox", { name: enAi.acp.history.renameLabel });
    fireEvent.change(field, { target: { value: "日本語" } });
    confirmWord(field);
    expect(field).toBeInTheDocument();

    fireEvent.blur(field, { relatedTarget: screen.getByRole("button", { name: "New chat" }) });
    expect(onRename).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("starts the rename from the menu and offers no rename without a handler", async () => {
    const onRename = vi.fn();
    const { rerender } = render(<ConversationCrumb header={model({ onRename })} />);

    fireEvent.click(within(await openMenu()).getByRole("menuitem", { name: enCommon.actions.rename }));
    const field = await screen.findByRole("textbox", { name: enAi.acp.history.renameLabel });
    await waitFor(() => expect(field).toHaveFocus());
    fireEvent.keyDown(field, { key: "Escape" });

    rerender(<ConversationCrumb header={model({ menu: [{ id: "export", label: "Export chat", onSelect: vi.fn() }] })} />);
    expect(within(await openMenu()).queryByRole("menuitem", { name: enCommon.actions.rename })).toBeNull();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    fireEvent.doubleClick(titleButton());
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("shows the title as plain text, without a menu or chevron, when there is nothing to offer", () => {
    render(<ConversationCrumb header={model({ menu: [] })} />);

    const title = titleButton();
    expect(title.tagName).toBe("SPAN");
    expect(title).toHaveAttribute("aria-current", "page");
    expect(title).toHaveTextContent(TITLE);
    expect(screen.queryByRole("button")).toBeNull();
    expect(document.querySelector("svg.lucide-chevron-down")).toBeNull();
    fireEvent.doubleClick(title);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("shows a producer's title tooltip on hover", () => {
    vi.useFakeTimers();
    render(<ConversationCrumb header={model({ titleTooltip: "Started at 1a2b3c4" })} />);

    fireEvent.mouseEnter(titleButton().parentElement as HTMLElement);
    act(() => vi.advanceTimersByTime(400));

    expect(screen.getByRole("tooltip")).toHaveTextContent("Started at 1a2b3c4");
  });
});
