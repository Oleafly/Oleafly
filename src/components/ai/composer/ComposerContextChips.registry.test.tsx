// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FileDiff } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { annotationContextItems } from "@/features/pdf-annotations/context";
import { type ComposerContextItem, registerComposerContextKind } from "@/lib/composer-context";
import type { PdfAnnotation } from "@/lib/tauri";
import { ComposerContextChips, contextPreview } from "./ComposerContextChips";

const unregister: Array<() => void> = [];

function register(kind: string, extra: Omit<Parameters<typeof registerComposerContextKind>[1], "expand">) {
  unregister.push(registerComposerContextKind(kind, { expand: async () => [], ...extra }));
}

function item(kind: string, label = `${kind} item`): ComposerContextItem {
  return { id: `${kind}:1`, kind, refId: "1", label };
}

function chip(): HTMLElement {
  return screen.getByTestId("composer-context-chip");
}

afterEach(() => {
  for (const stop of unregister.splice(0)) stop();
});

describe("ComposerContextChips with the context registry", () => {
  it("shows the icon the kind registers, the quote icon by default and a text quote for editor selections", () => {
    register("review", { icon: FileDiff });
    const { rerender } = render(<ComposerContextChips items={[item("review")]} />);
    expect(chip().querySelector("svg.lucide-file-diff")).not.toBeNull();

    rerender(<ComposerContextChips items={[item("unknown")]} />);
    expect(chip().querySelector("svg.lucide-quote")).not.toBeNull();

    rerender(<ComposerContextChips items={[item("selection")]} />);
    expect(chip().querySelector("svg.lucide-text-quote")).toHaveClass("text-[#06b6d4]");
  });

  it("draws the chip as a filled pill", () => {
    render(<ComposerContextChips items={[item("unknown")]} onRemove={vi.fn()} />);
    expect(chip()).toHaveClass("rounded-md", "bg-surface-sunken", "px-1.5", "text-xs");
  });

  it("removes a chip from its × only, never from a click on the chip itself", async () => {
    const onRemove = vi.fn();
    render(<ComposerContextChips items={[item("unknown")]} onRemove={onRemove} />);
    const user = userEvent.setup();
    await user.click(screen.getByText("unknown item"));
    await user.click(chip());
    expect(onRemove).not.toHaveBeenCalled();
    expect(screen.getByRole("button")).toHaveClass("rounded-full");
    await user.click(screen.getByRole("button"));
    expect(onRemove).toHaveBeenCalledExactlyOnceWith("unknown:1");
  });

  it("gives PDF annotations the annotation icon", () => {
    const annotation = { id: "a", number: 1, comment: "Fix", kind: "comment" } as unknown as PdfAnnotation;
    render(<ComposerContextChips items={annotationContextItems([annotation])} />);
    expect(chip().querySelector("svg.lucide-pencil-line")).not.toBeNull();
  });

  it("previews what the kind offers in the code font, cut per line and overall", async () => {
    const long = `${"x".repeat(400)}\n${Array.from({ length: 20 }, (_, index) => `line ${index}`).join("\n")}`;
    register("log", { preview: (refId) => (refId === "1" ? long : null) });
    render(<ComposerContextChips items={[item("log")]} />);

    await userEvent.setup().hover(chip());
    const shown = (await screen.findByRole("tooltip")).querySelector(".font-mono")?.textContent ?? "";
    expect(shown).toBe(contextPreview(long));
    const lines = shown.split("\n");
    expect(lines).toHaveLength(8);
    expect(lines[0]).toHaveLength(160);
    expect(lines[0].endsWith("…")).toBe(true);
  });

  it("caps a preview of a few huge lines at about a thousand characters", () => {
    const preview = contextPreview(Array.from({ length: 8 }, () => "y".repeat(150)).join("\n"));
    expect(preview).toHaveLength(1_000);
    expect(preview.endsWith("…")).toBe(true);
  });

  it("keeps the same chip, and its focus, when the kind registers after the chip shows", () => {
    render(<ComposerContextChips items={[item("late")]} onRemove={vi.fn()} />);
    const before = chip();
    const remove = screen.getByRole("button");
    remove.focus();
    expect(before.querySelector("svg.lucide-quote")).not.toBeNull();

    act(() => register("late", { icon: FileDiff, preview: () => "now ready" }));

    expect(chip()).toBe(before);
    expect(remove).toHaveFocus();
    expect(before.querySelector("svg.lucide-file-diff")).not.toBeNull();
  });
});
