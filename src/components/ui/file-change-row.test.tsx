// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileChangeName, FileChangeRow } from "./file-change-row";

afterEach(cleanup);

const TAG = "Reverted";
const STAT = "+3 -1";
const ACTION = "Reapply";
const STATUS = "Modified";
const LABEL = "Changed main.tex";

describe("FileChangeRow", () => {
  it("opens the file from a button named by its full path, without moving focus elsewhere", () => {
    const open = vi.fn();
    const { container } = render(
      <FileChangeRow
        path="sections/intro.tex"
        openLabel="Open diff"
        onOpen={open}
        tag={<span>{TAG}</span>}
        stat={<span>{STAT}</span>}
        action={<button type="button">{ACTION}</button>}
        status={<span role="img" aria-label={STATUS} />}
      />,
    );
    const button = screen.getByRole("button", { name: "sections/intro.tex" });
    expect(button).toHaveAttribute("data-tooltip", "Open diff");
    expect(button).not.toHaveAttribute("aria-expanded");
    expect(button).toHaveTextContent("intro.tex");
    expect(button).toHaveTextContent("sections");
    button.focus();
    fireEvent.click(button);
    expect(open).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(button);
    const row = container.firstElementChild as HTMLElement;
    expect(row).toHaveClass("h-7", "hover:bg-accent/60", "focus-within:bg-accent/60");
    expect(row).toHaveTextContent(`${TAG}${STAT}${ACTION}`);
    expect(screen.getByRole("img", { name: STATUS })).toBeInTheDocument();
  });

  it("shows the name as plain text without a hover tint when there is nothing to open or do", () => {
    const { container } = render(<FileChangeRow path="main.tex" />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("main.tex")).toBeInTheDocument();
    expect(container.firstElementChild).not.toHaveClass("hover:bg-accent/60");
  });

  it("gives no hover tint to a row whose host passes an empty action", () => {
    const { container } = render(<FileChangeRow path="main.tex" action={null} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.firstElementChild).not.toHaveClass("hover:bg-accent/60");
  });

  it("passes the host's row attributes through and points the open button at a description", () => {
    const { container } = render(
      <>
        <span id="status-1">{STATUS}</span>
        <FileChangeRow
          path="paper/main.tex"
          density="comfortable"
          onOpen={() => {}}
          describedBy="status-1"
          openTestId="git-change-paper/main.tex"
          data-hot-row="change:paper/main.tex"
          className="pl-4"
        />
      </>,
    );
    const button = screen.getByTestId("git-change-paper/main.tex");
    expect(button).toHaveAccessibleName("paper/main.tex");
    expect(button).toHaveAccessibleDescription("Modified");
    const row = container.querySelector("[data-file-change]");
    expect(row).toHaveAttribute("data-hot-row", "change:paper/main.tex");
    expect(row).toHaveClass("pl-4", "h-9");
  });

  it("works as a disclosure for an inline diff", () => {
    const toggle = vi.fn();
    const { rerender } = render(
      <FileChangeRow path="refs.bib" onOpen={toggle} expanded={false} controls="diff-1" />,
    );
    const button = screen.getByRole("button", { name: "refs.bib" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button).toHaveAttribute("aria-controls", "diff-1");
    fireEvent.click(button);
    expect(toggle).toHaveBeenCalledOnce();
    rerender(<FileChangeRow path="refs.bib" onOpen={toggle} expanded controls="diff-1" />);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(button.querySelector(".rotate-90")).not.toBeNull();
  });

  it("puts the folder under the name in the comfortable density", () => {
    const { container } = render(<FileChangeRow path="figures/plot.png" density="comfortable" />);
    expect(container.firstElementChild).toHaveClass("h-9");
    const folder = screen.getByText("figures");
    expect(folder).toHaveClass("block");
    expect(screen.getByText("plot.png")).toHaveClass("block");
  });
});

describe("FileChangeName", () => {
  it("lets the folder give way before the name and accepts a label in place of the name", () => {
    render(<FileChangeName path="a/b/main.tex" label={LABEL} />);
    expect(screen.getByText(LABEL)).toHaveClass("truncate");
    expect(screen.getByText("a/b")).toHaveClass("flex-1", "truncate");
  });

  it("leaves the folder out for a file at the project root", () => {
    const { container } = render(<FileChangeName path="main.tex" />);
    expect(container).toHaveTextContent(/^main\.tex$/);
  });
});
