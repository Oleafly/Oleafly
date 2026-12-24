// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { AnnotationCommentKit } from "@/components/preview/annotation-comment-kit";
import { loadNamespace } from "@/i18n";
import { CommentComposer } from "./comment-composer";

const TEXT = { label: "Replacement text", save: "Save", host: "Host action" };

beforeAll(async () => {
  await Promise.all([loadNamespace("annotations"), loadNamespace("editor")]);
});

function compose(props: Partial<Parameters<typeof CommentComposer>[0]> = {}) {
  render(
    <AnnotationCommentKit>
      <CommentComposer label={TEXT.label} submitLabel={TEXT.save} onSubmit={vi.fn(async () => {})} {...props} />
    </AnnotationCommentKit>,
  );
  return screen.getByRole("textbox", { name: "Replacement text" });
}

describe("CommentComposer", () => {
  it("keeps literal text exactly as typed: no spell check that would curl quotes, and no Markdown buttons", async () => {
    const field = compose({ literal: true });
    expect(field).toHaveAttribute("spellcheck", "false");
    expect(screen.queryByRole("button", { name: "Bold" })).toBeNull();
    await userEvent.type(field, 'a "quoted" -- dash');
    expect(field).toHaveValue('a "quoted" -- dash');
  });

  it("checks spelling and offers formatting for ordinary comments", () => {
    const field = compose();
    expect(field).not.toHaveAttribute("spellcheck");
    expect(screen.getByRole("button", { name: "Bold" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
  });

  it.each([
    ["an English", "b", "i"],
    ["a Persian", "ذ", "ه"],
  ])("formats with Ctrl+B and Ctrl+I on %s keyboard", (_layout, bold, italic) => {
    const field = compose({ initial: "note" }) as HTMLTextAreaElement;
    field.setSelectionRange(0, 4);
    fireEvent.keyDown(field, { key: bold, code: "KeyB", ctrlKey: true });
    expect(field).toHaveValue("**note**");
    fireEvent.keyDown(field, { key: italic, code: "KeyI", ctrlKey: true });
    expect(field).not.toHaveValue("**note**");
  });

  it("lets the host put its own buttons in the row, or take the row away", () => {
    compose({ actions: <button type="button">{TEXT.host}</button> });
    expect(screen.getByRole("button", { name: "Host action" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("drops the row when a literal field's host keeps its buttons elsewhere", () => {
    const field = compose({ literal: true, actions: null });
    expect(field.parentElement?.querySelectorAll("button")).toHaveLength(0);
  });
});
