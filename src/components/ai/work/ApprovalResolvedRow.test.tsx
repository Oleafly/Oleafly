// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import enWorklog from "@/i18n/locales/en/worklog.json" with { type: "json" };
import { ApprovalResolvedRow } from "./ApprovalResolvedRow";

describe("ApprovalResolvedRow", () => {
  it("reads Approval resolved with the gavel and then the decision", () => {
    const { container } = render(<ApprovalResolvedRow outcome="approvedProject" />);
    const row = screen.getByTestId("approval-resolved");
    expect(row).toHaveTextContent(`${enWorklog.approval.resolved}${enWorklog.approval.outcome.approvedProject}`);
    expect(container.querySelector(".lucide-gavel")).toHaveClass("opacity-70");
    expect(container.querySelector(".lucide-gavel")).not.toHaveClass("text-destructive");
  });

  it.each([
    ["approved", enWorklog.approval.outcome.approved],
    ["approvedAlways", enWorklog.approval.outcome.approvedAlways],
    ["dismissed", enWorklog.approval.outcome.dismissed],
  ] as const)("names the %s decision without the failure tint", (outcome, word) => {
    const { container } = render(<ApprovalResolvedRow outcome={outcome} />);
    expect(screen.getByText(word)).toBeInTheDocument();
    expect(container.querySelector(".text-destructive")).toBeNull();
  });

  it.each(["declined", "declinedAlways"] as const)("tints the gavel when %s", (outcome) => {
    const { container } = render(<ApprovalResolvedRow outcome={outcome} />);
    expect(container.querySelector(".lucide-gavel")).toHaveClass("text-destructive");
  });

  it("is plain text, not a control", () => {
    render(<ApprovalResolvedRow outcome="approved" />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
