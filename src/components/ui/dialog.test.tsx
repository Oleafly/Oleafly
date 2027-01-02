// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { cancelWord } from "@/lib/test-utils";
import { ConfirmationDialog } from "./confirmation-dialog";
import { InfoHint } from "./info-hint";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./dialog";
import { ModalShell } from "./modal-shell";
import { SearchField } from "./search-field";

function Nested({ onCloseOuter }: Readonly<{ onCloseOuter: () => void }>) {
  const [nested, setNested] = useState(false);
  const [confirming, setConfirming] = useState(false);
  return (
    <ModalShell open onClose={onCloseOuter} closeLabel={"Close settings"} label={"Settings"}>
      <button type="button" onClick={() => setNested(true)}>
        {"Create skill"}
      </button>
      <Dialog open={nested} onOpenChange={setNested}>
        <DialogContent>
          <DialogTitle>{"New skill"}</DialogTitle>
          <DialogDescription>{"Name the skill"}</DialogDescription>
          <input aria-label={"Skill name"} />
          <button type="button" onClick={() => setConfirming(true)}>
            {"Discard"}
          </button>
          <ConfirmationDialog
            open={confirming}
            title={"Discard the skill?"}
            description={"The draft is lost."}
            confirmLabel={"Discard"}
            onConfirm={() => setConfirming(false)}
            onCancel={() => setConfirming(false)}
          />
        </DialogContent>
      </Dialog>
    </ModalShell>
  );
}

function Searching({ onClose }: Readonly<{ onClose: () => void }>) {
  const [query, setQuery] = useState("plot");
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <DialogTitle>{"Insert figure"}</DialogTitle>
        <DialogDescription>{"Pick an image"}</DialogDescription>
        <SearchField value={query} onChange={setQuery} label={"Search images"} clearOnEscape />
      </DialogContent>
    </Dialog>
  );
}

describe("Dialog focus on open", () => {
  it("focuses the dialog, not its info button, when nothing asks for the focus", async () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>{"Versioning"}</DialogTitle>
          <InfoHint label={"About Versioning"}>{"One version per compile"}</InfoHint>
          <DialogDescription>{"Saved versions"}</DialogDescription>
          <button type="button">{"Restore"}</button>
        </DialogContent>
      </Dialog>,
    );
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveFocus());
    expect(screen.getByRole("button", { name: "About Versioning" })).not.toHaveFocus();
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("keeps every child inside the card, however long a line of it is", () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>{"Save as snippet"}</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    expect(screen.getByRole("dialog")).toHaveClass("grid", "grid-cols-[minmax(0,1fr)]");
  });

  it("focuses the first text field when there is one", async () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>{"Rename"}</DialogTitle>
          <DialogDescription>{"Pick a name"}</DialogDescription>
          <button type="button">{"Help"}</button>
          <input aria-label={"Name"} />
        </DialogContent>
      </Dialog>,
    );
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Name" })).toHaveFocus());
  });
});

describe("Dialog with a search field", () => {
  it("lets Escape empty the field first and closes on the next Escape", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Searching onClose={onClose} />);
    const field = screen.getByRole("searchbox", { name: "Search images" });
    field.focus();
    await user.keyboard("{Escape}");
    expect(field).toHaveValue("");
    expect(onClose).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("Dialog inside another modal", () => {
  it("closes only the topmost dialog on each Escape", async () => {
    const user = userEvent.setup();
    const closeOuter = vi.fn();
    render(<Nested onCloseOuter={closeOuter} />);
    await user.click(screen.getByRole("button", { name: "Create skill" }));
    const inner = await screen.findByRole("dialog", { name: "New skill" });
    cancelWord(screen.getByRole("textbox", { name: "Skill name" }));
    expect(inner).toBeInTheDocument();

    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New skill" })).toBeNull());
    expect(closeOuter).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(closeOuter).toHaveBeenCalledTimes(1);
  });

  it("stacks above the modal it opens from, and at the normal level elsewhere", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Nested onCloseOuter={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Create skill" }));
    const nested = await screen.findByRole("dialog", { name: "New skill" });
    expect(nested).toHaveClass("z-[120]");
    expect(nested.previousElementSibling).toHaveClass("z-[120]");
    unmount();

    render(
      <Dialog open onOpenChange={vi.fn()}>
        <DialogContent>
          <DialogTitle>{"Alone"}</DialogTitle>
          <DialogDescription>{"Not inside another modal"}</DialogDescription>
        </DialogContent>
      </Dialog>,
    );
    const alone = await screen.findByRole("dialog", { name: "Alone" });
    expect(alone).toHaveClass("z-50");
    expect(alone).not.toHaveClass("z-[120]");
    expect(alone.previousElementSibling).toHaveClass("z-50");
  });

  it("marks every kit modal with the shared modal surface", async () => {
    const user = userEvent.setup();
    render(<Nested onCloseOuter={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Create skill" }));
    await screen.findByRole("dialog", { name: "New skill" });
    await user.click(screen.getByRole("button", { name: "Discard" }));
    const modals = [
      screen.getByRole("dialog", { name: "Settings", hidden: true }),
      screen.getByRole("dialog", { name: "New skill", hidden: true }),
      await screen.findByRole("alertdialog", { name: "Discard the skill?", hidden: true }),
    ];
    for (const modal of modals) expect(modal).toHaveAttribute("data-modal-surface");
  });

  it("puts focus back on the control that opened it", async () => {
    const user = userEvent.setup();
    render(<Nested onCloseOuter={vi.fn()} />);
    const opener = screen.getByRole("button", { name: "Create skill" });
    await user.click(opener);
    await screen.findByRole("dialog", { name: "New skill" });

    await user.keyboard("{Escape}");

    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("lets the dialog's action move focus once it has closed", async () => {
    const user = userEvent.setup();
    function Moves() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            {"Open"}
          </button>
          <textarea aria-label={"Editor"} />
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent>
              <DialogTitle>{"Insert figure"}</DialogTitle>
              <DialogDescription>{"Pick an image"}</DialogDescription>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  requestAnimationFrame(() => screen.getByLabelText("Editor").focus());
                }}
              >
                {"Insert"}
              </button>
            </DialogContent>
          </Dialog>
        </>
      );
    }
    render(<Moves />);
    await user.click(screen.getByRole("button", { name: "Open" }));
    await user.click(await screen.findByRole("button", { name: "Insert" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Editor" })).toHaveFocus());
  });

  it("keeps Tab inside the dialog on top", async () => {
    const user = userEvent.setup();
    render(<Nested onCloseOuter={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Create skill" }));
    const dialog = await screen.findByRole("dialog", { name: "New skill" });

    for (let step = 0; step < 4; step += 1) {
      await user.tab();
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    }
  });

  it("leaves the dialog open while a confirmation above it takes Escape and clicks", async () => {
    const user = userEvent.setup();
    const closeOuter = vi.fn();
    render(<Nested onCloseOuter={closeOuter} />);
    await user.click(screen.getByRole("button", { name: "Create skill" }));
    await screen.findByRole("dialog", { name: "New skill" });
    await user.click(screen.getByRole("button", { name: "Discard" }));
    const confirmation = await screen.findByRole("alertdialog", { name: "Discard the skill?" });

    await user.click(confirmation);
    expect(screen.getByRole("dialog", { name: "New skill" })).toBeInTheDocument();

    await user.keyboard("{Escape}");

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByRole("dialog", { name: "New skill" })).toBeInTheDocument();
    expect(closeOuter).not.toHaveBeenCalled();
  });
});
