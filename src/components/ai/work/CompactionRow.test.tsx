// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import enWorklog from "@/i18n/locales/en/worklog.json" with { type: "json" };
import { clearExpansionState } from "@/components/ai/activity/expansion-state";
import { CompactionRow } from "./CompactionRow";

afterEach(clearExpansionState);

describe("CompactionRow", () => {
  it("sweeps while the agent summarizes and opens to the summary once done", () => {
    const { container, rerender } = render(
      <CompactionRow live entry={{ id: "compaction:1", name: "Compacting", kind: "compaction", status: "running" }} />,
    );
    expect(screen.getByTestId("compaction-row")).toHaveAttribute("data-compaction-status", "running");
    expect(screen.getByTestId("compaction-row")).toHaveTextContent(enWorklog.compaction.running);
    expect(container.querySelector(".lucide-shrink")).not.toBeNull();

    rerender(
      <CompactionRow live={false} entry={{ id: "compaction:1", name: "Compacted", kind: "compaction", status: "done", output: "Kept the plan." }} />,
    );
    const button = screen.getByRole("button", { name: enWorklog.compaction.done });
    fireEvent.click(button);
    expect(screen.getByText("Kept the plan.")).toBeInTheDocument();
  });

  it("says in the warning colour when it could not summarize", () => {
    const { container } = render(
      <CompactionRow live={false} entry={{ id: "compaction:2", name: "Failed", kind: "compaction", status: "error" }} />,
    );
    expect(screen.getByText(enWorklog.compaction.failed)).toHaveClass("text-amber-700");
    expect(container.querySelector(".lucide-circle-alert")).not.toBeNull();
    expect(screen.getByRole("button")).not.toHaveAttribute("aria-expanded");
  });
});
