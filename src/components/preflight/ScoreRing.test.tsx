// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import en from "@/i18n/locales/en/preflight.json";
import { ScoreRing } from "./ScoreRing";

const BUILD = "Build";

function ring(name: string) {
  return screen.getByRole("img", { name }).parentElement as HTMLElement;
}

describe("ScoreRing", () => {
  it("keeps the words for a missing score out of the ring, under the label", () => {
    render(<ScoreRing label={BUILD} score={null} />);
    const unscored = ring(en.score.notEvaluated.replace("{{label}}", BUILD));
    expect(unscored.textContent).toBe("");
    expect(unscored.querySelectorAll("circle")).toHaveLength(1);
    expect(screen.getByText(en.score.notScored)).toBeInTheDocument();
  });

  it("shows the number in the ring when there is one, zero included", () => {
    render(<ScoreRing label={BUILD} score={0} />);
    const scored = ring(en.score.readiness.replace("{{label}}", BUILD).replace("{{score}}", "0"));
    expect(scored.textContent).toBe("0");
    expect(scored.querySelectorAll("circle")).toHaveLength(2);
    expect(screen.queryByText(en.score.notScored)).toBeNull();
  });
});
