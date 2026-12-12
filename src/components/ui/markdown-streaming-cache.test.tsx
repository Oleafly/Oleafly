// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import MarkdownRenderer, {
  clearMarkdownDocumentCache,
  isMarkdownDocumentCached,
  renderMarkdownDocument,
} from "./markdown-renderer";
import { type PathResolver, PathResolverProvider } from "./path-resolver";

vi.mock("mermaid", () => ({ default: { initialize: vi.fn(), render: vi.fn() } }));

afterEach(() => clearMarkdownDocumentCache());

describe("streaming markdown and the document cache", () => {
  it("keeps the live tail out of the document cache until the message settles", () => {
    const settled = "First paragraph.\n\n";
    const deltas = ["Second par", "Second paragraph gro", "Second paragraph grows here."];
    const view = render(<MarkdownRenderer streaming>{settled + deltas[0]}</MarkdownRenderer>);
    for (const delta of deltas.slice(1)) {
      view.rerender(<MarkdownRenderer streaming>{settled + delta}</MarkdownRenderer>);
    }
    for (const delta of deltas) {
      expect(isMarkdownDocumentCached(delta)).toBe(false);
      expect(isMarkdownDocumentCached(settled + delta)).toBe(false);
    }
    view.unmount();

    const full = settled + deltas[2];
    render(<MarkdownRenderer>{full}</MarkdownRenderer>);
    expect(isMarkdownDocumentCached(full)).toBe(true);
  });

  it("shares one cached document between replies with and without paths, chips in the settled blocks", () => {
    const resolver: PathResolver = {
      resolve: (text) => (text === "main.tex" ? { path: "main.tex", kind: "file" } : null),
      open: vi.fn(),
    };
    const settled = "Open `main.tex` first.\n\n";
    const view = render(
      <PathResolverProvider resolver={resolver}>
        <MarkdownRenderer streaming paths>
          {`${settled}Then wa`}
        </MarkdownRenderer>
      </PathResolverProvider>,
    );
    expect(screen.getByRole("button", { name: "main.tex" })).toBeInTheDocument();

    const full = `${settled}Then wait for the build.`;
    view.rerender(
      <PathResolverProvider resolver={resolver}>
        <MarkdownRenderer paths>{full}</MarkdownRenderer>
      </PathResolverProvider>,
    );
    expect(screen.getByRole("button", { name: "main.tex" })).toBeInTheDocument();
    expect(isMarkdownDocumentCached(full)).toBe(true);
    const cached = renderMarkdownDocument(full);

    view.rerender(
      <PathResolverProvider resolver={resolver}>
        <MarkdownRenderer>{full}</MarkdownRenderer>
      </PathResolverProvider>,
    );
    expect(screen.queryByRole("button", { name: "main.tex" })).toBeNull();
    expect(renderMarkdownDocument(full)).toBe(cached);
  });
});
