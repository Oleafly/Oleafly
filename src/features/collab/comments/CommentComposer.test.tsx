// @vitest-environment jsdom

import { act, fireEvent, render as renderPlain, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { CommentComposer } from "@/components/ui/comments/comment-composer";
import enCollab from "@/i18n/locales/en/collab.json" with { type: "json" };
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import { loadNamespace } from "@/i18n";
import type { CollabCommentMember } from "@/lib/tauri";
import { useCollabLiveStore } from "../live/live-store";
import { peerHue } from "../live/peer-hue";
import { DesktopCommentKit } from "./desktop-comment-kit";

const copy = enCollab.comments;
const MEMBERS: CollabCommentMember[] = [
  { accountId: "alice", displayName: "Alice Chen", login: "alice-chen" },
  { accountId: "bob", displayName: "Bob Smith", login: "bobsmith" },
  { accountId: "dana", displayName: "Dana Ito", login: null },
];

function render(node: ReactNode) {
  return renderPlain(
    <DesktopCommentKit now={0} self="alice" members={MEMBERS} people={new Map()} reactions={false}>
      {node}
    </DesktopCommentKit>,
  );
}

function compose(onSubmit: (body: string) => Promise<void> = vi.fn(async () => undefined)) {
  render(<CommentComposer label={copy.replyLabel} submitLabel={copy.reply} onSubmit={onSubmit} />);
  return screen.getByRole("textbox", { name: copy.replyLabel });
}

function options() {
  return within(screen.getByRole("listbox", { name: copy.mentionList })).getAllByRole("option");
}

beforeAll(async () => {
  await loadNamespace("collab");
});

afterEach(() => {
  useCollabLiveStore.setState({ backend: null });
});

describe("comment composer", () => {
  it("paints the people it offers in the colours of the project's backend", async () => {
    const user = userEvent.setup();
    const avatar = (option: HTMLElement) => option.querySelector('[data-slot="avatar"]');
    const view = renderPlain(
      <DesktopCommentKit now={0} self="alice" members={MEMBERS} people={new Map()} reactions={false}>
        <CommentComposer label={copy.replyLabel} submitLabel={copy.reply} onSubmit={vi.fn(async () => undefined)} />
      </DesktopCommentKit>,
    );
    await user.type(screen.getByRole("textbox", { name: copy.replyLabel }), "@");
    expect(avatar(options()[0])).toHaveStyle({ backgroundColor: `hsl(${peerHue("bob", "alice", "server")} 55% 45%)` });
    view.unmount();
    act(() => useCollabLiveStore.setState({ backend: "overleaf" }));
    const coauthor = "5f9a1b2c3d4e5f6a7b8c9d0e";
    const self = "65a0c3e1f2b4d5c6a7b8c9d0";
    renderPlain(
      <DesktopCommentKit
        now={0}
        self={self}
        members={[
          { accountId: self, displayName: "Alice Chen", login: null },
          { accountId: coauthor, displayName: "Bob Smith", login: null },
        ]}
        people={new Map()}
        reactions={false}
      >
        <CommentComposer label={copy.replyLabel} submitLabel={copy.reply} onSubmit={vi.fn(async () => undefined)} />
      </DesktopCommentKit>,
    );
    await user.type(screen.getByRole("textbox", { name: copy.replyLabel }), "@");
    expect(avatar(options()[0])).toHaveStyle({ backgroundColor: "hsl(89 55% 45%)" });
  });

  it("draws a field by default and the message box look when asked", () => {
    const field = compose();
    expect(field.closest("[data-composer-state]")).toHaveClass("rounded-lg", "bg-background");
    const view = render(
      <CommentComposer label={copy.editLabel} submitLabel={copy.reply} look="message" onSubmit={vi.fn(async () => undefined)} />,
    );
    const message = within(view.container).getByRole("textbox", { name: copy.editLabel }).closest("[data-composer-state]");
    expect(message).toHaveClass("rounded-composer", "bg-surface-raised", "border");
    expect(message).not.toHaveClass("rounded-lg");
  });

  it("keeps typed text on Escape and leaves discarding it to Cancel", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(
      <CommentComposer
        label={copy.newLabel}
        submitLabel={copy.send}
        autoFocus
        onSubmit={vi.fn(async () => undefined)}
        onCancel={onCancel}
      />,
    );
    const field = screen.getByRole("textbox", { name: copy.newLabel });
    await user.type(field, "A long thought about this paragraph");
    const outside = vi.fn();
    window.addEventListener("keydown", outside);
    await user.keyboard("{Escape}");
    window.removeEventListener("keydown", outside);
    expect(onCancel).not.toHaveBeenCalled();
    expect(outside).not.toHaveBeenCalled();
    expect(field).toHaveValue("A long thought about this paragraph");
    expect(field).not.toHaveFocus();
    await user.click(screen.getByRole("button", { name: enCommon.actions.cancel }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("closes an edit on Escape when nothing was changed", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(
      <CommentComposer
        label={copy.editLabel}
        submitLabel={enCommon.actions.save}
        initial="Checked twice"
        autoFocus
        onSubmit={vi.fn(async () => undefined)}
        onCancel={onCancel}
      />,
    );
    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
    onCancel.mockClear();
    await user.type(screen.getByRole("textbox", { name: copy.editLabel }), " and again");
    await user.keyboard("{Escape}");
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: copy.editLabel })).toHaveValue("Checked twice and again");
  });

  it("shows a login next to a name only for members who have one", async () => {
    const user = userEvent.setup();
    const field = compose();
    await user.type(field, "@");
    const [bob, dana] = options();
    expect(within(bob).getByText("bobsmith")).toBeInTheDocument();
    expect(within(dana).getByText("Dana Ito").nextElementSibling).toBeNull();
    expect(options()).toHaveLength(2);
  });

  it("wraps from the first person to the last with the up arrow and picks by pointer", async () => {
    const user = userEvent.setup();
    const field = compose();
    await user.type(field, "Ask @");
    await user.keyboard("{ArrowUp}");
    expect(options()[1]).toHaveAttribute("aria-selected", "true");
    await user.hover(options()[0]);
    expect(options()[0]).toHaveAttribute("aria-selected", "true");
    await user.click(options()[1]);
    expect(field).toHaveValue("Ask @Dana Ito ");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("leaves Enter to the input method while a character is being composed", async () => {
    const user = userEvent.setup();
    const field = compose();
    await user.type(field, "@d");
    fireEvent.keyDown(field, { key: "Enter", isComposing: true });
    expect(field).toHaveValue("@d");
    expect(screen.getByRole("listbox", { name: copy.mentionList })).toBeInTheDocument();
  });

  it("sends nothing for a blank comment from the keyboard shortcut", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => undefined);
    const field = compose(onSubmit);
    await user.type(field, "   ");
    fireEvent.keyDown(field, { key: "Enter", metaKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: copy.reply })).toHaveAttribute("aria-disabled", "true");
  });

  it("keeps the shortcut out of the toolbar and shows it on the send button's tooltip, even while the box is empty", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => undefined);
    compose(onSubmit);
    const send = screen.getByRole("button", { name: copy.reply });
    expect(send).toHaveAttribute("aria-disabled", "true");
    expect(send).not.toHaveAttribute("disabled");
    expect(send.getAttribute("aria-keyshortcuts")).toMatch(/^(?:Meta|Control)\+Enter$/u);
    expect(document.querySelector('[data-slot="kbd-group"]')).toBeNull();
    await user.hover(send);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Enter");
    await user.click(send);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("says it is sending while the comment is on its way", async () => {
    const user = userEvent.setup();
    let finish: () => void = () => undefined;
    const field = compose(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    await user.type(field, "Soon");
    await user.click(screen.getByRole("button", { name: copy.reply }));
    expect(screen.getByRole("status")).toHaveTextContent(copy.sending);
    expect(screen.getByRole("button", { name: copy.reply })).toHaveAttribute("aria-disabled", "true");
    await act(async () => finish());
    expect(screen.queryByRole("status")).toBeNull();
    expect(field).toHaveValue("");
  });

  it("keeps the text and explains a refusal, then clears the box once the comment is sent", async () => {
    const user = userEvent.setup();
    const onSubmit = vi
      .fn<(body: string) => Promise<void>>()
      .mockRejectedValueOnce({ code: "comment_too_long", message: "" })
      .mockResolvedValue(undefined);
    const field = compose(onSubmit);
    await user.type(field, "  A long note  ");
    await user.click(screen.getByRole("button", { name: copy.reply }));
    expect(onSubmit).toHaveBeenCalledWith("A long note");
    expect(await screen.findByRole("alert")).toHaveTextContent(copy.refusals.tooLong);
    expect(field).toHaveValue("  A long note  ");
    await user.click(screen.getByRole("button", { name: copy.reply }));
    expect(field).toHaveValue("");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
