// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import editor from "@/i18n/locales/en/editor.json" with { type: "json" };
import shell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { DiffToolbar } from "./diff-toolbar";

const copy = editor.diff;
const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");

function show(showUnchanged: boolean) {
  const props = { onMode: vi.fn(), onShowUnchanged: vi.fn(), onStep: vi.fn() };
  render(<DiffToolbar heading={copy.workingHeading} mode="split" showUnchanged={showUnchanged} {...props} />);
  return props;
}

function pick(name: string, role: "menuitem" | "menuitemcheckbox" = "menuitem") {
  fireEvent.click(screen.getByRole("button", { name: shell.toolbar.moreActions }));
  fireEvent.click(screen.getByRole(role, { name }));
}

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 40 });
});

afterEach(() => {
  if (width) Object.defineProperty(HTMLElement.prototype, "clientWidth", width);
});

describe("DiffToolbar on a narrow bar", () => {
  it("keeps the heading and steps through changes from More", () => {
    const props = show(false);
    expect(screen.getByText(copy.workingHeading)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: copy.nextChange })).toBeNull();
    pick(copy.previousChange);
    expect(props.onStep).toHaveBeenLastCalledWith("prev");
    pick(copy.nextChange);
    expect(props.onStep).toHaveBeenLastCalledWith("next");
    pick(copy.showUnchanged);
    expect(props.onShowUnchanged).toHaveBeenCalledWith(true);
  });

  it("switches the layout and folds unchanged lines back from More", () => {
    const props = show(true);
    pick(copy.hideUnchanged);
    expect(props.onShowUnchanged).toHaveBeenCalledWith(false);
    fireEvent.click(screen.getByRole("button", { name: shell.toolbar.moreActions }));
    expect(screen.getByRole("menuitemcheckbox", { name: copy.splitView })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: copy.unifiedView }));
    expect(props.onMode).toHaveBeenCalledWith("unified");
    pick(copy.splitView, "menuitemcheckbox");
    expect(props.onMode).toHaveBeenLastCalledWith("split");
  });
});
