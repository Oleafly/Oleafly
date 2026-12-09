// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { loadNamespace } from "@/i18n";
import enAnnotations from "@/i18n/locales/en/annotations.json" with { type: "json" };
import { TurnOutcomeMessages } from "./turn-outcome";
import type { TurnOutcome } from "./turn-review-store";

const turn = enAnnotations.turn;

beforeAll(() => loadNamespace("annotations"));

function outcome(overrides: Partial<TurnOutcome> = {}): TurnOutcome {
  return {
    action: "undo",
    scope: "files",
    origin: "card",
    done: 2,
    edited: false,
    failedWrites: false,
    failed: false,
    ...overrides,
  };
}

function announced(): string {
  return screen.getByRole("status").textContent ?? "";
}

describe("TurnOutcomeMessages", () => {
  it.each([
    [{ action: "undo", scope: "files", done: 2 }, turn.done.reverted_other.replace("{{count}}", "2")],
    [{ action: "redo", scope: "files", done: 1 }, turn.done.reapplied_one.replace("{{count}}", "1")],
    [{ action: "undo", scope: "changes", done: 3 }, turn.done.revertedChanges_other.replace("{{count}}", "3")],
    [{ action: "redo", scope: "changes", done: 1 }, turn.done.reappliedChanges_one.replace("{{count}}", "1")],
  ] as const)("announces what %j did", (overrides, text) => {
    render(<TurnOutcomeMessages outcome={outcome(overrides)} origin="card" />);

    expect(announced()).toBe(text);
    expect(screen.queryByText(text, { selector: "p" })).toBeNull();
  });

  it("stays silent about an outcome that started elsewhere or changed nothing", () => {
    const { container, rerender } = render(<TurnOutcomeMessages outcome={outcome({ origin: "diff" })} origin="card" />);
    expect(announced()).toBe("");
    expect(container.querySelectorAll("p")).toHaveLength(0);

    rerender(<TurnOutcomeMessages outcome={outcome({ done: 0 })} origin="card" />);
    expect(announced()).toBe("");

    rerender(<TurnOutcomeMessages outcome={null} origin="card" />);
    expect(announced()).toBe("");
    expect(container.querySelectorAll("p")).toHaveLength(0);
  });

  it("warns about files it left alone, in the words of the view it came from", () => {
    const { rerender } = render(
      <TurnOutcomeMessages outcome={outcome({ edited: true, failedWrites: true })} origin="card" className="mt-2" />,
    );
    const warning = screen.getByText(`${turn.skippedEdited} ${turn.skippedFailed}`);
    expect(warning).toHaveClass("mt-2");

    rerender(<TurnOutcomeMessages outcome={outcome({ scope: "changes", origin: "diff", edited: true })} origin="diff" />);
    expect(screen.getByText(enAnnotations.review.editedSince)).toBeInTheDocument();

    rerender(<TurnOutcomeMessages outcome={outcome({ failedWrites: true })} origin="card" />);
    expect(screen.getByText(turn.skippedFailed)).toBeInTheDocument();
  });

  it("says a revert or a reapply failed instead of what it did", () => {
    const failed = outcome({ failed: true, edited: true, failedWrites: true });
    const { rerender } = render(<TurnOutcomeMessages outcome={failed} origin="card" className="mt-1" />);
    expect(screen.getByText(turn.revertFailed)).toHaveClass("mt-1");
    expect(announced()).toBe("");
    expect(screen.queryByText(turn.skippedEdited, { exact: false })).toBeNull();

    rerender(<TurnOutcomeMessages outcome={{ ...failed, action: "redo" }} origin="card" />);
    expect(screen.getByText(turn.reapplyFailed)).toBeInTheDocument();
  });

  it("alerts only about an outcome that arrives while it shows", () => {
    const first = outcome({ failed: true });
    const { rerender } = render(<TurnOutcomeMessages outcome={first} origin="card" />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(turn.revertFailed)).toBeInTheDocument();

    rerender(<TurnOutcomeMessages outcome={outcome({ failed: true, action: "redo" })} origin="card" />);
    expect(screen.getByRole("alert")).toHaveTextContent(turn.reapplyFailed);
  });
});
