// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GitBranch } from "lucide-react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContextStripItem } from "@/components/ai/assistant-contracts";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ProjectCoverMark } from "@/components/ui/project-cover-mark";
import en from "@/i18n/locales/en/ai.json" with { type: "json" };
import { ComposerContextStrip, stripLabelWidths } from "./ComposerContextStrip";

const project: ContextStripItem = {
  id: "folder",
  mark: <ProjectCoverMark color="#a3c4f3" />,
  label: "Thesis",
  align: "start",
  tooltip: "~/Papers/thesis",
  testId: "composer-strip-folder",
};

function menu(onPick: () => void) {
  return (trigger: ReactElement) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onSelect={onPick}>{"draft"}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function branch(onPick = vi.fn(), label = "main"): ContextStripItem {
  return {
    id: "branch",
    icon: GitBranch,
    label,
    align: "end",
    truncate: "middle",
    ariaLabel: `Branch ${label}`,
    tooltip: `Branch ${label}`,
    menu: menu(onPick),
    testId: "composer-strip-branch",
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
});

describe("ComposerContextStrip", () => {
  it("renders nothing when it has nothing to show", () => {
    const { container } = render(<ComposerContextStrip items={[]} label={en.composer.stripLabel} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("puts the project's cover and name on the left as plain text, and the branch on the right as a menu button", async () => {
    const onPick = vi.fn();
    const user = userEvent.setup();
    render(<ComposerContextStrip items={[branch(onPick), project]} label={en.composer.stripLabel} />);
    const strip = screen.getByRole("group", { name: en.composer.stripLabel });
    expect(strip).toHaveClass("rounded-b-2xl", "-mt-4", "text-xs");
    const first = screen.getByTestId("composer-strip-folder");
    const last = screen.getByRole("button", { name: "Branch main" });
    expect(first.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(first).toHaveTextContent("Thesis");
    expect(first.querySelector("[data-project-cover='#a3c4f3']")).toHaveClass("size-3", "rounded-full");
    expect(first.querySelector("svg")).toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(last).toHaveAttribute("aria-haspopup", "menu");
    expect(last.querySelector("svg.lucide-chevron-down")).not.toBeNull();

    await user.click(last);
    await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "draft" }));
    expect(onPick).toHaveBeenCalledOnce();

    await user.hover(first);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("~/Papers/thesis");
  });

  it("cuts a long branch name in the middle", () => {
    render(
      <ComposerContextStrip
        items={[branch(vi.fn(), "feature/a-very-long-branch-name-for-the-review-round-two")]}
        label={en.composer.stripLabel}
      />,
    );
    const shown = screen.getByRole("button").textContent ?? "";
    expect(shown).toContain("…");
    expect(shown.endsWith("review-round-two".slice(-14))).toBe(true);
  });

  it("shrinks every label to its icon together when the strip is too narrow, keeping the names for screen readers", () => {
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 90 });
    render(<ComposerContextStrip items={[project, branch()]} label={en.composer.stripLabel} />);
    const strip = screen.getByRole("group");
    expect(strip).toHaveAttribute("data-labels", "icons");
    expect(screen.getByText("Thesis")).toHaveClass("sr-only");
    expect(screen.getByRole("button", { name: "Branch main" })).toBeInTheDocument();
  });

  it("keeps every label whole while the strip has room", () => {
    const items = [project, branch()];
    expect(stripLabelWidths(items, Number.POSITIVE_INFINITY)).toEqual([39, 26]);
    expect(stripLabelWidths(items, 0)).toEqual([39, 26]);
    expect(stripLabelWidths(items, 400)).toEqual([39, 26]);
  });

  it("cuts the longest label first and keeps the short ones whole", () => {
    const long = { ...project, label: "Outline check (Typst)" };
    const workspace = { ...branch(), id: "workspace", align: "start" as const, label: "Current checkout", truncate: undefined };
    const [name, tree, ref] = stripLabelWidths([long, workspace, branch()], 380);
    expect(ref).toBe(26);
    expect(name).toBeLessThan(137);
    expect(tree).toBeLessThanOrEqual(104);
    expect(name).toBeGreaterThanOrEqual(40);
    expect(Math.max(name, tree)).toBe(name);
  });

  it("drops labels from the end of the strip only when even cut labels do not fit", () => {
    const long = { ...project, label: "Outline check (Typst)" };
    const workspace = { ...branch(), id: "workspace", align: "start" as const, label: "Current checkout", truncate: undefined };
    const widths = stripLabelWidths([long, workspace, branch()], 220);
    expect(widths[0]).toBeGreaterThanOrEqual(40);
    expect(widths[2]).toBe(0);
    expect(stripLabelWidths([long, workspace, branch()], 90)).toEqual([0, 0, 0]);
  });

  it("cuts the project name with an ellipsis and keeps the full name in its tooltip", async () => {
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 200 });
    const user = userEvent.setup();
    const long = { ...project, label: "Outline check (Typst)", tooltip: undefined };
    render(<ComposerContextStrip items={[long, branch()]} label={en.composer.stripLabel} />);
    expect(screen.getByRole("group")).toHaveAttribute("data-labels", "shown");
    const name = screen.getByText("Outline check (Typst)");
    expect(name).toHaveClass("truncate");
    expect(name).not.toHaveClass("sr-only");
    expect(screen.getByText("main")).not.toHaveClass("sr-only");
    expect(screen.getByText("main").style.maxWidth).toBe("");
    expect(name.style.maxWidth).not.toBe("");
    await user.hover(screen.getByTestId("composer-strip-folder"));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Outline check (Typst)");
  });

  it("shows the workspace choice right after the project only when one is given, and counts it when fitting", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const view = render(<ComposerContextStrip items={[project, branch()]} label={en.composer.stripLabel} />);
    expect(screen.queryByTestId("composer-strip-workspace")).toBeNull();

    view.rerender(
      <ComposerContextStrip
        items={[project, branch()]}
        label={en.composer.stripLabel}
        workspace={{ mode: "checkout", git: true, onChange }}
      />,
    );
    const workspace = screen.getByRole("button", {
      name: en.composer.workspace.choice.replace("{{name}}", en.composer.workspace.checkout),
    });
    expect(workspace).toHaveTextContent(en.composer.workspace.checkout);
    const order = [screen.getByTestId("composer-strip-folder"), workspace, screen.getByTestId("composer-strip-branch")];
    expect(order[0].compareDocumentPosition(order[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(order[1].compareDocumentPosition(order[2]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await user.click(workspace);
    await user.click(await screen.findByRole("menuitemradio", { name: en.composer.workspace.worktree }));
    expect(onChange).toHaveBeenCalledWith("worktree");

    view.unmount();

    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 260 });
    const narrow = render(<ComposerContextStrip items={[project, branch()]} label={en.composer.stripLabel} />);
    expect(screen.getByRole("group")).toHaveAttribute("data-labels", "shown");
    narrow.unmount();
    render(
      <ComposerContextStrip
        items={[project, branch()]}
        label={en.composer.stripLabel}
        workspace={{ mode: "checkout", git: true, onChange }}
      />,
    );
    expect(screen.getByRole("group")).toHaveAttribute("data-labels", "partial");
    expect(screen.getByText("Thesis")).not.toHaveClass("sr-only");
  });

  it("names the workspace for a project without Git, and locks it with a reason once the chat has started", async () => {
    const user = userEvent.setup();
    render(
      <ComposerContextStrip
        items={[project]}
        label={en.composer.stripLabel}
        workspace={{ mode: "checkout", git: false, disabled: true, onChange: vi.fn() }}
      />,
    );
    const workspace = screen.getByTestId("composer-strip-workspace");
    expect(workspace).toHaveTextContent(en.composer.workspace.folder);
    expect(workspace).toBeDisabled();
    await user.hover(workspace.parentElement as HTMLElement);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(en.composer.workspace.locked);
  });
});
