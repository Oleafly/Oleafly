// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { cancelWord, confirmWord } from "@/lib/test-utils";
import { BranchNameForm, BranchSwitcher, type BranchSwitcherProps } from "./BranchSwitcher";

const text = enShell.sourceControl;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function show(props: Partial<BranchSwitcherProps> = {}) {
  const onCheckout = props.onCheckout ?? vi.fn();
  const view = render(
    <BranchSwitcher
      branches={["main", "draft", "figures", "review/abstract"]}
      current="main"
      worktrees={["figures"]}
      {...props}
      onCheckout={onCheckout}
    >
      <button type="button">{"Branch main"}</button>
    </BranchSwitcher>,
  );
  return { ...view, onCheckout, user: userEvent.setup() };
}

async function open(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Branch main" }));
  return screen.getByRole("menu");
}

function rows(menu: HTMLElement) {
  return within(menu)
    .getAllByRole("menuitem")
    .map((row) => row.textContent);
}

describe("BranchSwitcher", () => {
  it("lists the branches under a focused search field, tags the current and worktree ones, and ends with Create branch", async () => {
    const { user } = show();
    const menu = await open(user);
    const search = within(menu).getByRole("searchbox", { name: text.searchRefsLabel });
    expect(search).toHaveFocus();
    expect(search).toHaveAttribute("placeholder", text.searchRefs);
    expect(within(menu).getByText(text.branch)).toBeInTheDocument();
    expect(rows(menu)).toEqual([
      `main ${text.currentBranchTag}`,
      "draft",
      `figures ${text.worktreeBranchTag}`,
      "review/abstract",
      text.createBranch,
    ]);
    expect(within(menu).getByRole("menuitem", { name: `main ${text.currentBranchTag}` })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(within(menu).getByRole("menuitem", { name: `figures ${text.worktreeBranchTag}` })).not.toHaveAttribute(
      "aria-disabled",
    );
    expect(within(menu).queryByRole("separator")).toBeNull();
  });

  it("filters by name, says when nothing matches, and clears the search on Escape before it closes", async () => {
    const { user } = show();
    const menu = await open(user);
    await user.keyboard("REV");
    expect(rows(menu)).toEqual(["review/abstract", text.createBranch]);
    await user.keyboard("{Backspace}{Backspace}{Backspace}zzz");
    expect(within(menu).getByText(text.noBranchMatch)).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(screen.getByRole("menu")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("moves between the search field and the rows with the arrow keys, and sends typing back to the search", async () => {
    const { user } = show();
    const menu = await open(user);
    const search = within(menu).getByRole("searchbox");
    await user.keyboard("{ArrowDown}");
    const draft = within(menu).getByRole("menuitem", { name: "draft" });
    expect(draft).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(search).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(within(menu).getByRole("menuitem", { name: "review/abstract" })).toHaveFocus();

    act(() => draft.focus());
    fireEvent.keyDown(draft, { key: "f" });
    expect(search).toHaveFocus();
    expect(search).toHaveValue("f");
    fireEvent.keyDown(within(menu).getByRole("menuitem", { name: `figures ${text.worktreeBranchTag}` }), {
      key: "Backspace",
    });
    expect(search).toHaveValue("");
  });

  it("switches to the first branch that can be switched to when Enter is pressed in the search, and closes", async () => {
    const { user, onCheckout } = show();
    await open(user);
    await user.keyboard("a");
    expect(rows(screen.getByRole("menu"))[0]).toBe(`main ${text.currentBranchTag}`);
    await user.keyboard("{Enter}");
    expect(onCheckout).toHaveBeenCalledWith("draft");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("closes at once when the host reports nothing, and stays open with a spinner until an awaited switch succeeds", async () => {
    const plain = show();
    await plain.user.click(screen.getByRole("button", { name: "Branch main" }));
    await plain.user.click(screen.getByRole("menuitem", { name: "draft" }));
    expect(plain.onCheckout).toHaveBeenCalledWith("draft");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    plain.unmount();

    const pending = deferred<boolean>();
    const awaited = show({ onCheckout: vi.fn(() => pending.promise) });
    const menu = await open(awaited.user);
    const draft = within(menu).getByRole("menuitem", { name: "draft" });
    await awaited.user.click(draft);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(draft.querySelector("svg.animate-spin")).not.toBeNull();
    await act(async () => pending.resolve(true));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("keeps the list open with the error when an awaited switch fails", async () => {
    const { user, rerender } = show({ onCheckout: vi.fn(async () => false) });
    const menu = await open(user);
    await user.click(within(menu).getByRole("menuitem", { name: "draft" }));
    rerender(
      <BranchSwitcher
        branches={["main", "draft"]}
        current="main"
        error="error: Your local changes would be overwritten by checkout."
        onCheckout={vi.fn(async () => false)}
      >
        <button type="button">{"Branch main"}</button>
      </BranchSwitcher>,
    );
    expect(within(screen.getByRole("menu")).getByRole("alert")).toHaveTextContent("would be overwritten");
  });

  it("explains why switching is blocked and leaves only Create branch available", async () => {
    const { user } = show({ switchBlocked: "Wait for the assistant", onCreateRequest: vi.fn() });
    const menu = await open(user);
    expect(within(menu).getByText("Wait for the assistant")).toBeInTheDocument();
    for (const name of ["draft", "review/abstract"]) {
      expect(within(menu).getByRole("menuitem", { name })).toHaveAttribute("aria-disabled", "true");
    }
    expect(within(menu).getByRole("menuitem", { name: text.createBranch })).not.toHaveAttribute("aria-disabled");
  });

  it("shows a loading row until the branches arrive, and only the error when they could not be read", async () => {
    const { user, unmount } = show({ loading: true, branches: [] });
    let menu = await open(user);
    expect(within(menu).getByText(enCommon.state.loading)).toBeInTheDocument();
    expect(within(menu).queryByText(text.noBranchMatch)).toBeNull();
    unmount();

    const failed = show({ branches: [], error: "fatal: not a git repository" });
    menu = await open(failed.user);
    expect(within(menu).getByRole("alert")).toHaveTextContent("not a git repository");
    expect(within(menu).queryByText(text.noBranchMatch)).toBeNull();
  });

  it("hands Create branch to the host when it has its own form", async () => {
    const onCreateRequest = vi.fn();
    const { user } = show({ onCreateRequest });
    const menu = await open(user);
    await user.click(within(menu).getByRole("menuitem", { name: text.createBranch }));
    expect(onCreateRequest).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("names a new branch inside the menu, starting from the search text, and goes back to the list once it exists", async () => {
    const answers = [false, true];
    const onCreate = vi.fn(async () => answers.shift() ?? true);
    const { user } = show({ onCreate });
    const menu = await open(user);
    await user.keyboard("fix-figures");
    await user.click(within(menu).getByRole("menuitem", { name: text.createBranch }));
    const name = screen.getByRole("textbox", { name: text.branchName });
    expect(name).toHaveValue("fix-figures");
    expect(name).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onCreate).toHaveBeenLastCalledWith("fix-figures");
    expect(screen.getByRole("textbox", { name: text.branchName })).toHaveValue("fix-figures");

    await user.click(screen.getByRole("button", { name: text.create }));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: text.branchName })).toBeNull());
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("goes back from the name field to the list on Escape without closing the menu", async () => {
    const { user } = show({ onCreate: vi.fn(async () => true) });
    const menu = await open(user);
    await user.click(within(menu).getByRole("menuitem", { name: text.createBranch }));
    await user.keyboard("draft2{Escape}");
    expect(screen.queryByRole("textbox", { name: text.branchName })).toBeNull();
    expect(screen.getByRole("searchbox")).toHaveFocus();
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });
});

describe("BranchNameForm", () => {
  it("creates on Enter but not while an input method is composing, and cancels on Escape or the close button", () => {
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    render(<BranchNameForm value="draft" onChange={vi.fn()} onSubmit={onSubmit} onCancel={onCancel} />);
    const field = screen.getByRole("textbox", { name: text.branchName });
    confirmWord(field);
    expect(onSubmit).not.toHaveBeenCalled();
    cancelWord(field);
    expect(onCancel).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledOnce();
    fireEvent.keyDown(field, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: enCommon.actions.cancel }));
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it("keeps Create unavailable for an empty name or while busy", () => {
    const view = render(<BranchNameForm value="  " onChange={vi.fn()} onSubmit={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole("button", { name: text.create })).toBeDisabled();
    view.rerender(<BranchNameForm value="draft" busy onChange={vi.fn()} onSubmit={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole("button", { name: text.create })).toBeDisabled();
  });
});
