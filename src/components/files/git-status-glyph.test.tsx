// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import shell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { GitStatusGlyph } from "./git-status-glyph";

describe("GitStatusGlyph", () => {
  it.each([
    ["added", shell.sourceControl.status.added, "text-emerald-600"],
    ["deleted", shell.sourceControl.status.deleted, "text-destructive"],
    ["modified", shell.sourceControl.status.modified, "text-amber-600"],
  ] as const)("names a %s file and paints it in the explorer's status colour", (change, name, colour) => {
    render(<GitStatusGlyph change={change} />);
    const glyph = screen.getByRole("img", { name });
    expect(glyph).toHaveClass(colour);
    expect(glyph).toHaveAttribute("data-git-status", change);
  });
});
