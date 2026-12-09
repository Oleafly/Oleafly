// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { type PathResolver, PathResolverProvider, usePathResolver } from "./path-resolver";

function Probe() {
  const resolver = usePathResolver();
  const target = resolver?.resolve("main.tex") ?? null;
  return <output data-testid="probe">{target ? `${target.kind}:${target.path}` : "none"}</output>;
}

function resolverFor(paths: Record<string, "file" | "folder">): PathResolver {
  return {
    resolve: (text) => (paths[text] ? { path: text, kind: paths[text] } : null),
    open: vi.fn(),
  };
}

describe("PathResolverProvider", () => {
  it("gives no resolver outside a provider or under a null one", () => {
    const view = render(<Probe />);
    expect(screen.getByTestId("probe")).toHaveTextContent("none");

    view.rerender(
      <PathResolverProvider resolver={null}>
        <Probe />
      </PathResolverProvider>,
    );
    expect(screen.getByTestId("probe")).toHaveTextContent("none");
  });

  it("hands its resolver to everything below it, the nearest provider winning", () => {
    render(
      <PathResolverProvider resolver={resolverFor({ "main.tex": "file" })}>
        <Probe />
        <PathResolverProvider resolver={null}>
          <Probe />
        </PathResolverProvider>
      </PathResolverProvider>,
    );

    expect(screen.getAllByTestId("probe").map((probe) => probe.textContent)).toEqual(["file:main.tex", "none"]);
  });
});
