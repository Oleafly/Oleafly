// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resetDisplayHomes, setDisplayHomes } from "@/lib/display-path";
import { PathChip, PathTooltipLabel } from "./path-chip";
import { type PathResolver, PathResolverProvider, type PathTarget } from "./path-resolver";

afterEach(() => resetDisplayHomes());

function renderChip(target: PathTarget, label?: string) {
  const resolver: PathResolver = { resolve: () => null, open: vi.fn() };
  render(
    <PathResolverProvider resolver={resolver}>
      <p>
        {"See "}
        <PathChip target={target} label={label} />
        {"."}
      </p>
    </PathResolverProvider>,
  );
  return resolver;
}

function segments(element: Element): string[] {
  return Array.from(element.querySelectorAll('[dir="ltr"] > span'), (segment) => segment.textContent ?? "");
}

describe("PathChip", () => {
  it("is a button named by the file name, with the file's own icon, that opens the file", () => {
    const target: PathTarget = { path: "chapters/intro.tex", kind: "file" };
    const resolver = renderChip(target);

    const chip = screen.getByRole("button", { name: "intro.tex" });
    expect(chip.querySelector('svg[data-file-kind="tex"]')).not.toBeNull();
    expect(chip).toHaveClass("bg-teal-500/15", "border-teal-500/40", "font-medium", "mx-0");

    fireEvent.click(chip);
    expect(resolver.open).toHaveBeenCalledExactlyOnceWith(target);
  });

  it("names a folder by its last segment, trailing separator or not, and draws the folder icon", () => {
    renderChip({ path: "src\\figures\\", kind: "folder" });

    const chip = screen.getByRole("button", { name: "figures" });
    expect(chip.querySelector("svg.lucide-folder")).not.toBeNull();
    expect(chip.querySelector("[data-file-kind]")).toBeNull();
  });

  it("can carry its own label", () => {
    renderChip({ path: "docs/guide.md", kind: "file" }, "the setup guide");

    expect(screen.getByRole("button", { name: "the setup guide" })).toBeInTheDocument();
  });

  it("shows the full path in a selectable monospace tooltip, home as ~, split after each separator", async () => {
    setDisplayHomes(["/Users/ana"]);
    renderChip({ path: "thesis/main.tex", kind: "file", absolutePath: "/Users/ana/thesis/main.tex" });
    const chip = screen.getByRole("button", { name: "main.tex" });

    fireEvent.mouseEnter(chip.parentElement as HTMLElement);
    const tip = await screen.findByRole("tooltip");

    expect(tip).toHaveTextContent("~/thesis/main.tex");
    expect(segments(tip)).toEqual(["~/", "thesis/", "main.tex"]);
    expect(tip).toHaveClass("font-mono", "select-text", "text-[0.6875rem]", "max-w-[min(30rem,calc(100vw-1rem))]");
    expect(tip).not.toHaveClass("max-w-[260px]", "font-medium");
    expect(chip).toHaveAccessibleDescription("~/thesis/main.tex");
  });

  it("falls back to the project path when no absolute path is known", async () => {
    renderChip({ path: "figures/plot.png", kind: "file" });
    const chip = screen.getByRole("button", { name: "plot.png" });

    fireEvent.mouseEnter(chip.parentElement as HTMLElement);

    expect(await screen.findByRole("tooltip")).toHaveTextContent("figures/plot.png");
  });

  it("keeps the pill at normal line height so a line with a chip is no taller than its neighbours", () => {
    renderChip({ path: "main.tex", kind: "file" });

    const chip = screen.getByRole("button", { name: "main.tex" });
    expect(chip).toHaveClass("leading-[normal]", "py-0.5", "border");
    expect(chip.className).not.toMatch(/(?:^|\s)leading-(?!\[normal\])/u);
  });

  it("names a folder at the root by the root itself", () => {
    renderChip({ path: "/", kind: "folder" });

    expect(screen.getByRole("button", { name: "/" })).toBeInTheDocument();
  });

  it("shows focus with a fill and never a ring or an outline", () => {
    renderChip({ path: "main.tex", kind: "file" });

    const chip = screen.getByRole("button", { name: "main.tex" });
    expect(chip).toHaveClass("focus-visible:bg-focus", "dark:focus-visible:bg-focus");
    expect(chip.className).not.toMatch(/(?:^|[\s:])(?:ring|outline)(?:-|\s|$)/u);
  });
});

describe("PathTooltipLabel", () => {
  it("keeps each segment whole and reads left to right, whatever the separators", () => {
    const { container } = render(<PathTooltipLabel path={"C:\\Users\\ana\\paper\\a b.tex"} />);

    expect(segments(container)).toEqual(["C:\\", "Users\\", "ana\\", "paper\\", "a b.tex"]);
    expect(container.firstElementChild).toHaveAttribute("dir", "ltr");
    expect(container).toHaveTextContent("C:\\Users\\ana\\paper\\a b.tex");
  });

  it("splits a root path and repeated names into their own segments", () => {
    const { container } = render(<PathTooltipLabel path="/srv/a/a/" />);

    expect(segments(container)).toEqual(["/", "srv/", "a/", "a/"]);
  });
});
