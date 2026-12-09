// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/agent-turns", async (original) => ({
  ...(await original<typeof import("@/lib/agent-turns")>()),
  agentTurnStatus: vi.fn(async () => ({ expired: false, files: [] })),
}));

import { i18n } from "@/i18n";
import type { TurnChanges } from "@/lib/agent-turns";
import { LazyTurnChangesCard } from "./LazyTurnChangesCard";

afterEach(cleanup);

const CHANGES: TurnChanges = {
  snapshotId: "snap-1",
  files: [
    { index: 0, path: "main.tex", change: "modified", beforeSize: 1, afterSize: 2, added: 1, removed: 1, alsoEditedHere: false, build: false },
    { index: 1, path: "refs.bib", change: "added", beforeSize: null, afterSize: 2, added: 2, removed: 0, alsoEditedHere: false, build: false },
  ],
  moreFiles: 0,
  skipped: [],
  overlapped: false,
  unavailable: null,
};

describe("LazyTurnChangesCard", () => {
  it("loads the card's strings together with its code", { timeout: 20_000 }, async () => {
    expect(i18n.hasResourceBundle("en", "annotations")).toBe(false);
    render(<LazyTurnChangesCard projectId="paper" changes={CHANGES} />);
    const card = await screen.findByRole("group", { name: "Files changed in this turn" }, { timeout: 15_000 });
    expect(card).toHaveTextContent("2 changed files");
    expect(i18n.hasResourceBundle("en", "annotations")).toBe(true);
  });
});
