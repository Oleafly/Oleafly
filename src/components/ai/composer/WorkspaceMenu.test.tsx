// @vitest-environment jsdom
import { render, renderHook, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en/ai.json" with { type: "json" };
import { useWorkspaceStripItem, type WorkspaceMenuProps, WorkspaceMenu, workspaceChoices } from "./WorkspaceMenu";

const text = en.composer.workspace;

function show(props: Partial<WorkspaceMenuProps> = {}) {
  const onChange = vi.fn();
  render(
    <WorkspaceMenu mode="checkout" git onChange={onChange} {...props}>
      <button type="button">{"Workspace"}</button>
    </WorkspaceMenu>,
  );
  return { onChange, user: userEvent.setup() };
}

describe("WorkspaceMenu", () => {
  it("offers the current checkout or a new worktree under a Workspace heading, with the chosen one checked", async () => {
    const { onChange, user } = show({ mode: "worktree" });
    await user.click(screen.getByRole("button", { name: "Workspace" }));
    const menu = screen.getByRole("menu");
    expect(await within(menu).findByText(text.heading)).toBeInTheDocument();
    const checkout = within(menu).getByRole("menuitemradio", { name: text.checkout });
    const worktree = within(menu).getByRole("menuitemradio", { name: text.worktree });
    expect(checkout.querySelector("svg.lucide-folder")).not.toBeNull();
    expect(worktree.querySelector("svg.lucide-folder-git-2")).not.toBeNull();
    expect(worktree).toHaveAttribute("aria-checked", "true");
    expect(checkout).toHaveAttribute("aria-checked", "false");
    await user.click(checkout);
    expect(onChange).toHaveBeenCalledWith("checkout");
  });

  it("offers the project folder or an own copy for a project without Git", async () => {
    const { onChange, user } = show({ git: false });
    await user.click(screen.getByRole("button", { name: "Workspace" }));
    const menu = screen.getByRole("menu");
    const copy = await within(menu).findByRole("menuitemradio", { name: text.copy });
    expect(within(menu).getByRole("menuitemradio", { name: text.folder })).toHaveAttribute("aria-checked", "true");
    expect(within(menu).queryByText(text.worktree)).toBeNull();
    expect(copy.querySelector("svg.lucide-folders")).not.toBeNull();
    await user.click(copy);
    expect(onChange).toHaveBeenCalledWith("copy");
  });

  it("says a new worktree takes the uncommitted edits along while the project has some", async () => {
    const { onChange, user } = show({ uncommitted: true });
    await user.click(screen.getByRole("button", { name: "Workspace" }));
    const menu = screen.getByRole("menu");
    const worktree = await within(menu).findByRole("menuitemradio", { name: new RegExp(text.worktree) });
    expect(worktree).toHaveTextContent(text.fromCurrentFiles);
    expect(within(menu).queryByText(text.copy)).toBeNull();
    await user.click(worktree);
    expect(onChange).toHaveBeenCalledWith("worktree");
  });

  it("does not open once the chat has started", async () => {
    const { user } = show({ disabled: true });
    await user.click(screen.getByRole("button", { name: "Workspace" }));
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("useWorkspaceStripItem", () => {
  it("adds nothing without a workspace and names the chosen tree with its icon otherwise", () => {
    const onChange = vi.fn();
    const { result, rerender } = renderHook((props?: WorkspaceMenuProps) => useWorkspaceStripItem(props));
    expect(result.current).toBeNull();

    const cases: [WorkspaceMenuProps, string, string][] = [
      [{ mode: "checkout", git: true, onChange }, text.checkout, "lucide-folder"],
      [{ mode: "checkout", git: false, onChange }, text.folder, "lucide-folder"],
      [{ mode: "worktree", git: true, onChange }, text.worktree, "lucide-folder-git-2"],
      [{ mode: "copy", git: false, onChange }, text.copy, "lucide-folders"],
    ];
    for (const [props, label, icon] of cases) {
      rerender(props);
      expect(result.current).toMatchObject({
        id: "workspace",
        label,
        align: "start",
        ariaLabel: text.choice.replace("{{name}}", label),
        tooltip: undefined,
      });
      const Icon = result.current?.icon;
      if (!Icon) throw new Error("the workspace item needs an icon");
      const view = render(<Icon className="size-3" />);
      expect(view.container.querySelector("svg")).toHaveClass(icon);
      view.unmount();
    }

    rerender({ mode: "worktree", git: true, disabled: true, onChange });
    expect(result.current).toMatchObject({ disabled: true, tooltip: text.locked });
  });

  it("names a started worktree chat by its branch and keeps the tree's icon", () => {
    const onChange = vi.fn();
    const { result } = renderHook(() =>
      useWorkspaceStripItem({ mode: "worktree", git: true, disabled: true, detail: "oleafly/intro-1a2b3c", onChange }),
    );
    expect(result.current).toMatchObject({
      label: "oleafly/intro-1a2b3c",
      truncate: "middle",
      ariaLabel: text.choice.replace("{{name}}", "oleafly/intro-1a2b3c"),
      tooltip: text.locked,
    });
  });
});

describe("workspaceChoices", () => {
  it("keeps an own copy in a Git project's menu once a failed worktree switched the tab to it", () => {
    expect(workspaceChoices("checkout", true)).toEqual(["checkout", "worktree"]);
    expect(workspaceChoices("copy", true)).toEqual(["checkout", "worktree", "copy"]);
    expect(workspaceChoices("checkout", false)).toEqual(["checkout", "copy"]);
    expect(workspaceChoices("worktree", true)).toEqual(["checkout", "worktree"]);
  });
});
