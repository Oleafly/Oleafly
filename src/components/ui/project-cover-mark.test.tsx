// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ProjectCoverMark } from "./project-cover-mark";

describe("ProjectCoverMark", () => {
  it("paints a small round dot in the project's colour that screen readers skip", () => {
    const { container } = render(<ProjectCoverMark color="#cfbaf0" />);
    const cover = container.firstElementChild as HTMLElement;
    expect(cover).toHaveAttribute("aria-hidden", "true");
    expect(cover).toHaveStyle({ backgroundColor: "#cfbaf0" });
    expect(cover).toHaveClass("size-3", "rounded-full", "border-black/10");
  });

  it("holds a thumbnail at the Library row size", () => {
    const { container } = render(
      <ProjectCoverMark color="#1982c4" size="lg" className="shadow-sm">
        <img src="data:image/png;base64," alt="" />
      </ProjectCoverMark>,
    );
    const cover = container.firstElementChild as HTMLElement;
    expect(cover).toHaveClass("h-12", "w-9", "overflow-hidden", "shadow-sm");
    expect(cover.querySelector("img")).not.toBeNull();
  });
});
