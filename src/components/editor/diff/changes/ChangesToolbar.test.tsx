// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { initTestI18n } from "@/components/ai/acp/tests/ui-fixtures";
import { loadNamespace } from "@/i18n";
import annotations from "@/i18n/locales/en/annotations.json" with { type: "json" };
import editor from "@/i18n/locales/en/editor.json" with { type: "json" };
import shell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { ChangesToolbar, type ChangesToolbarProps } from "./ChangesToolbar";

const copy = annotations.diff;

function show(overrides: Partial<ChangesToolbarProps> = {}) {
  const props: ChangesToolbarProps = {
    picker: <span>{copy.latestTurn}</span>,
    added: 12,
    removed: 0,
    allCollapsed: false,
    onCollapseAll: vi.fn(),
    mode: "unified",
    onMode: vi.fn(),
    wrap: true,
    onWrap: vi.fn(),
    hideWhitespace: false,
    onHideWhitespace: vi.fn(),
    tree: false,
    onTree: vi.fn(),
    maximized: false,
    onMaximize: vi.fn(),
    ...overrides,
  };
  render(<ChangesToolbar {...props} />);
  return props;
}

beforeAll(async () => {
  await initTestI18n();
  await loadNamespace("annotations");
});

describe("ChangesToolbar", () => {
  it("shows the totals with a zero side and names every toggle by its next action", () => {
    const props = show();
    const toolbar = screen.getByTestId("diff-toolbar");
    expect(toolbar).toHaveTextContent("+12-0");
    fireEvent.click(screen.getByRole("button", { name: copy.collapseAll }));
    expect(props.onCollapseAll).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: copy.wrapOff }));
    expect(props.onWrap).toHaveBeenCalledWith(false);
    fireEvent.click(screen.getByRole("button", { name: copy.hideWhitespace }));
    expect(props.onHideWhitespace).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: copy.showTree }));
    expect(props.onTree).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: copy.maximize }));
    expect(props.onMaximize).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: copy.maximize })).toHaveAttribute("aria-pressed", "false");
  });

  it("moves every control into More on a narrow bar and runs each from there", () => {
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 40 });
    try {
      const props = show({ wrap: false, tree: true });
      const pick = (name: string) => {
        fireEvent.click(screen.getByRole("button", { name: shell.toolbar.moreActions }));
        fireEvent.click(screen.getByRole(name === copy.collapseAll ? "menuitem" : "menuitemcheckbox", { name }));
      };
      expect(screen.queryByRole("button", { name: copy.collapseAll })).toBeNull();
      pick(copy.collapseAll);
      expect(props.onCollapseAll).toHaveBeenCalledWith(true);
      pick(editor.diff.splitView);
      expect(props.onMode).toHaveBeenCalledWith("split");
      pick(copy.wrapOn);
      expect(props.onWrap).toHaveBeenCalledWith(true);
      pick(copy.hideWhitespace);
      expect(props.onHideWhitespace).toHaveBeenCalledWith(true);
      pick(copy.showTree);
      expect(props.onTree).toHaveBeenCalledWith(false);
      pick(copy.maximize);
      expect(props.onMaximize).toHaveBeenCalledOnce();
    } finally {
      if (width) Object.defineProperty(HTMLElement.prototype, "clientWidth", width);
    }
  });
});
