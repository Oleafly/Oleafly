// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { initTestI18n } from "@/components/ai/acp/tests/ui-fixtures";
import { loadNamespace } from "@/i18n";
import { LATEST } from "./changes-session";
import type { ConversationTurn } from "./conversation-turns";
import { TurnPicker } from "./TurnPicker";

function turn(snapshotId: string, number: number): ConversationTurn {
  return { snapshotId, number, createdAt: null, files: [], moreFiles: 0, skipped: [], unavailable: null, overlapped: false, committed: {} };
}

const TURNS = [turn("s3", 3), turn("s1", 1)];

beforeAll(async () => {
  await initTestI18n();
  await loadNamespace("annotations");
});

describe("TurnPicker", () => {
  it("shows only the chosen label, ticks the choice and reports a pick", async () => {
    const onSelect = vi.fn();
    const { rerender } = render(<TurnPicker turns={TURNS} turn={TURNS[0]} selection={LATEST} onSelect={onSelect} />);
    const trigger = screen.getByRole("button", { name: "Turn shown: Latest turn" });
    expect(trigger).toHaveTextContent(/^Latest turn$/);
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitemcheckbox", { name: "Latest turn" })).toHaveAttribute("aria-checked", "true");
    expect(within(menu).getByText("Turns")).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: "Turn 1" }));
    expect(onSelect).toHaveBeenCalledWith({ mode: "pinned", snapshotId: "s1" });
    rerender(<TurnPicker turns={TURNS} turn={TURNS[1]} selection={{ mode: "pinned", snapshotId: "s1" }} onSelect={onSelect} />);
    expect(screen.getByRole("button", { name: "Turn shown: Turn 1" })).toBeInTheDocument();
  });

  it("goes back to following the latest turn", async () => {
    const onSelect = vi.fn();
    render(<TurnPicker turns={TURNS} turn={TURNS[1]} selection={{ mode: "pinned", snapshotId: "s1" }} onSelect={onSelect} />);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Turn shown: Turn 1" }), { button: 0, ctrlKey: false });
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitemcheckbox", { name: "Turn 1" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: "Latest turn" }));
    expect(onSelect).toHaveBeenCalledWith(LATEST);
  });
});
