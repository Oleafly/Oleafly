// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en/ai.json" with { type: "json" };
import { ComposerAttachButton } from "./ComposerAttachButton";

describe("ComposerAttachButton", () => {
  it("is a small round paperclip named Attach files that carries its tour marker", () => {
    const onClick = vi.fn();
    render(<ComposerAttachButton onClick={onClick} tour="ai-attachments" />);
    const button = screen.getByRole("button", { name: en.acp.attachFile });
    expect(button).toHaveAttribute("data-testid", "composer-attach");
    expect(button).toHaveAttribute("data-tour", "ai-attachments");
    expect(button).toHaveClass("size-7", "rounded-full");
    expect(button.querySelector("svg.lucide-paperclip")).not.toBeNull();
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("does nothing while disabled", () => {
    const onClick = vi.fn();
    render(<ComposerAttachButton onClick={onClick} disabled />);
    fireEvent.click(screen.getByRole("button", { name: en.acp.attachFile }));
    expect(onClick).not.toHaveBeenCalled();
  });
});
