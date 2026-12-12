// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { resetDisplayHomes, setDisplayHomes } from "@/lib/display-path";

vi.mock("@/components/editor/diff/InlineDiffPreview", () => ({
  InlineDiffPreview: ({ path, oldText, newText, ariaLabel }: { path: string; oldText: string; newText: string; ariaLabel?: string }) => (
    <section data-testid="inline-diff" data-path={path} aria-label={ariaLabel}>{`${oldText} -> ${newText}`}</section>
  ),
}));

import { initTestI18n } from "./tests/ui-fixtures";
import { ChangeList } from "./ChangeList";

beforeAll(async () => {
  await initTestI18n();
});
afterEach(() => {
  cleanup();
  resetDisplayHomes();
});

describe("ChangeList", () => {
  it("opens one proposed change at a time from its file row", async () => {
    render(
      <ChangeList
        testId="changes"
        changes={[
          { path: "sections/intro.tex", oldText: "old intro", newText: "new intro" },
          { path: "refs.bib", oldText: null, newText: "@article{a}" },
        ]}
      />,
    );
    const intro = screen.getByRole("button", { name: "sections/intro.tex" });
    const refs = screen.getByRole("button", { name: "refs.bib" });
    expect(intro).toHaveAttribute("aria-expanded", "false");
    expect(intro).toHaveTextContent("intro.tex");
    expect(intro).toHaveTextContent("sections");
    expect(screen.queryByTestId("inline-diff")).toBeNull();
    expect(screen.queryByRole("button", { name: /Show change|Hide change/ })).toBeNull();

    fireEvent.click(intro);

    expect(intro).toHaveAttribute("aria-expanded", "true");
    const diff = await screen.findByTestId("inline-diff");
    expect(diff).toHaveTextContent("old intro -> new intro");
    expect(diff).toHaveAttribute("aria-label", "Proposed change to sections/intro.tex");
    expect(diff.closest(`#${CSS.escape(intro.getAttribute("aria-controls") ?? "")}`)).not.toBeNull();

    fireEvent.click(refs);

    expect(intro).toHaveAttribute("aria-expanded", "false");
    expect(refs).toHaveAttribute("aria-expanded", "true");
    expect(await screen.findByTestId("inline-diff")).toHaveTextContent("-> @article{a}");
    expect(screen.getAllByTestId("inline-diff")).toHaveLength(1);

    fireEvent.click(refs);
    expect(screen.queryByTestId("inline-diff")).toBeNull();
  });

  it("lists a change too large to show and the other touched files without opening them", () => {
    setDisplayHomes(["/Users/ada"]);
    render(
      <ChangeList
        testId="changes"
        changes={[{ path: "thesis.tex", oldText: null, newText: null, truncated: true }]}
        paths={["thesis.tex", "/Users/ada/notes/todo.md"]}
      />,
    );
    const list = screen.getByTestId("changes");
    expect(within(list).getByText("Large change to thesis.tex. Review it after the turn.")).toBeInTheDocument();
    expect(within(list).getByText("todo.md")).toBeInTheDocument();
    expect(within(list).getByText("~/notes")).toBeInTheDocument();
    expect(within(list).queryByRole("button")).toBeNull();
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
  });

  it("keeps two changes to one file apart, and shows a deleted file's text going away", async () => {
    render(
      <ChangeList
        testId="changes"
        changes={[
          { path: "main.tex", oldText: "first draft", newText: "second draft" },
          { path: "main.tex", oldText: "second draft", newText: null },
        ]}
      />,
    );
    const [edit, removal] = screen.getAllByRole("button", { name: "main.tex" });
    expect(screen.getAllByRole("button", { name: "main.tex" })).toHaveLength(2);

    fireEvent.click(removal);
    expect(edit).toHaveAttribute("aria-expanded", "false");
    expect(removal).toHaveAttribute("aria-expanded", "true");
    expect(await screen.findByTestId("inline-diff")).toHaveTextContent(/^second draft ->$/);

    fireEvent.click(edit);
    expect(await screen.findByTestId("inline-diff")).toHaveTextContent("first draft -> second draft");
    expect(removal).toHaveAttribute("aria-expanded", "false");
  });

  it("renders nothing without changes or paths", () => {
    const { container } = render(<ChangeList changes={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
