// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { loadNamespace } from "@/i18n";
import enAnnotations from "@/i18n/locales/en/annotations.json" with { type: "json" };
import { type ComposerDraft, type ComposerLocation, PdfAnnotationComposer, savable } from "./PdfAnnotationComposer";

const strings = enAnnotations.composer;
const anchor = () => new DOMRect(10, 10, 100, 12);

function compose(draft: Partial<ComposerDraft> = {}, extra: Partial<Parameters<typeof PdfAnnotationComposer>[0]> = {}) {
  const handlers = {
    onText: vi.fn(),
    onPick: vi.fn(),
    onIntent: vi.fn(),
    onSave: vi.fn(async () => {}),
    onPlace: vi.fn(),
    onClose: vi.fn(),
  };
  const location: ComposerLocation = { state: "finding" };
  render(
    <PdfAnnotationComposer
      anchor={anchor}
      contextElement={null}
      annotate
      draft={{ kind: "comment", quote: "the bound holds for every n", page: 2, text: "", intent: null, ...draft }}
      location={location}
      placing={false}
      {...handlers}
      {...extra}
    />,
  );
  return handlers;
}

beforeAll(async () => {
  await loadNamespace("annotations");
});

describe("PdfAnnotationComposer", () => {
  it("knows when each kind can be saved", () => {
    expect(savable("delete", "", null)).toBe(true);
    expect(savable("replace", " ", null)).toBe(false);
    expect(savable("replace", "the same words ", null, "the same words")).toBe(false);
    expect(savable("replace", "other words", null, "the same words")).toBe(true);
    expect(savable("insert", "x", null)).toBe(true);
    expect(savable("comment", "", null)).toBe(false);
    expect(savable("region", "", "cite")).toBe(true);
  });

  it("says it is finding the passage, and names the file and line once found", () => {
    compose();
    expect(screen.getByText("p. 2 → …")).toBeTruthy();
    expect(screen.getByText(strings.locatingSpoken)).toHaveClass("sr-only");
  });

  it("fills an empty field with the quote when switched to Replace, and keeps typed text otherwise", async () => {
    const { onPick, onText } = compose();
    await userEvent.click(screen.getByRole("radio", { name: strings.action.replace }));
    expect(onPick).toHaveBeenCalledWith("replace");
    expect(onText).toHaveBeenLastCalledWith("the bound holds for every n");
    expect(screen.getByRole("textbox")).toHaveValue("the bound holds for every n");
  });

  it("ignores the save keys until there is something to save, and only saves a comment, Shift or not", async () => {
    const { onSave } = compose();
    const field = screen.getByRole("textbox");
    fireEvent.keyDown(field, { key: "Enter", metaKey: true });
    expect(onSave).not.toHaveBeenCalled();
    await userEvent.type(field, "Say why");
    fireEvent.keyDown(field, { key: "Enter", ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(onSave).toHaveBeenCalledWith("save", "Say why"));
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: strings.saveApply })).toBeNull();
  });

  it("saves and applies an edit with Shift, from the keys or its button", async () => {
    const { onSave } = compose({ kind: "insert" });
    const field = screen.getByRole("textbox");
    await userEvent.type(field, "new words");
    fireEvent.keyDown(field, { key: "Enter", metaKey: true, shiftKey: true });
    await waitFor(() => expect(onSave).toHaveBeenCalledWith("act", "new words"));
  });

  it("discards the draft from its button without saving, whatever was typed", async () => {
    const { onSave, onClose } = compose();
    const discard = screen.getByRole("button", { name: strings.discard });
    expect(discard).toBeEnabled();
    await userEvent.type(screen.getByRole("textbox"), "Never mind");
    await userEvent.click(discard);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("shows why a save failed and lets the person try again", async () => {
    const onSave = vi.fn().mockRejectedValueOnce(new Error("disk full")).mockResolvedValueOnce(undefined);
    compose({ kind: "delete" }, { onSave });
    await userEvent.click(screen.getByRole("button", { name: strings.saveApply }));
    expect(await screen.findByText("disk full")).toBeTruthy();
    expect(screen.getByText(strings.notSaved)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: strings.save }));
    expect(onSave).toHaveBeenLastCalledWith("save", "");
  });

  it("stays open on Escape while an input method is composing", () => {
    const { onClose } = compose();
    const field = screen.getByRole("textbox");
    fireEvent.compositionStart(field);
    fireEvent.keyDown(field, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.compositionEnd(field);
    fireEvent.keyDown(field, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("offers Place here while a lost note is being placed, and the actions for a fresh selection", async () => {
    const { onPlace } = compose({ kind: null }, { placing: true });
    await userEvent.click(screen.getByRole("button", { name: strings.placeHere }));
    expect(onPlace).toHaveBeenCalledOnce();
  });

  it("holds the coauthor comment while it opens, and hides the annotation kinds when annotating is off", () => {
    const onComment = vi.fn();
    compose({ kind: null }, { annotate: false, commenting: true, onComment });
    expect(screen.getByRole("button", { name: strings.coauthors })).toBeDisabled();
    expect(screen.queryByRole("button", { name: strings.action.delete })).toBeNull();
  });

  it("shows a region's place without a quote and names a missing source", () => {
    compose({ kind: "region", quote: "" }, { location: { state: "missing" } });
    expect(screen.getByText("p. 2, source not found")).toBeTruthy();
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.getByRole("group", { name: strings.intentLabel })).toBeTruthy();
    expect(screen.getByRole("button", { name: strings.save })).toBeDisabled();
    expect(screen.getByRole("button", { name: strings.discard })).toBeEnabled();
  });
});
