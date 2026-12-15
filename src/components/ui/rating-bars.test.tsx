// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RatingBars } from "./rating-bars";

const FAST = "fast";
const MIDDLING = "middling";
const SLOW = "slow";

function filled(label: string): string[] {
  return [...screen.getByRole("img", { name: label }).children]
    .map((bar) => bar.className)
    .filter((name) => !name.includes("bg-muted-foreground/25"));
}

describe("RatingBars", () => {
  it("colours the filled bars green, amber or red by how high the rating is", () => {
    render(
      <>
        <RatingBars value={5} label={FAST} />
        <RatingBars value={3} label={MIDDLING} />
        <RatingBars value={2} label={SLOW} />
      </>,
    );
    expect(filled(FAST)).toHaveLength(5);
    expect(filled(FAST).every((name) => name.includes("bg-emerald-500"))).toBe(true);
    expect(filled(MIDDLING).every((name) => name.includes("bg-amber-500"))).toBe(true);
    expect(filled(SLOW)).toHaveLength(2);
    expect(filled(SLOW).every((name) => name.includes("bg-rose-500"))).toBe(true);
  });
});
