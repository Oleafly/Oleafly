// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import {
  ImportItems,
  importOutcome,
  runSummary,
  SelectAllToggle,
  type ImportItem,
  type ImportItemProps,
  type ImportRowProgress,
} from "./ImportItems";

const PAPER: ImportItem = { id: "a/1", name: "Paper", details: "main.tex", importedAs: null };
const DONE: ImportRowProgress = { phase: "done", projectId: "paper-1" };
const FAILED: ImportRowProgress = { phase: "failed", error: "No space left" };

function show(layout: "grid" | "list", over: Partial<Omit<ImportItemProps, "item">> = {}, item = PAPER) {
  const onOpen = vi.fn();
  const onToggle = vi.fn();
  render(
    <ImportItems
      layout={layout}
      items={[item]}
      itemProps={() => ({
        testIdPrefix: "import",
        mode: "run",
        checked: false,
        named: false,
        progress: undefined,
        busy: false,
        onOpen,
        onToggle,
        ...over,
      })}
    />,
  );
  return { onOpen, onToggle };
}

const status = () => screen.getByTestId("import-status-a/1");

describe("what an import says about each project", () => {
  it.each([
    ["queued", { phase: "queued" }, "Waiting"],
    ["importing", { phase: "importing" }, "Setting up"],
    ["opening", { phase: "opening" }, "Opening"],
    ["a download with a size", { phase: "downloading", received: 30, total: 120 }, "25%"],
    ["a download that sends more than it said", { phase: "downloading", received: 300, total: 120 }, "100%"],
    ["a download without a size", { phase: "downloading", received: 30, total: null }, "Downloading"],
  ])("shows %s", (_name, progress, text) => {
    show("list", { progress: progress as ImportRowProgress });
    expect(status()).toHaveTextContent(text);
  });

  it("opens a project that came in now or earlier", () => {
    const { onOpen } = show("list", { progress: DONE });
    fireEvent.click(screen.getByRole("button", { name: "Open Paper" }));
    expect(onOpen).toHaveBeenLastCalledWith("paper-1");
  });

  it("tries a failed import again, and an open that failed", () => {
    const onRetry = vi.fn();
    const onOpenLive = vi.fn();
    show("list", { progress: FAILED, onRetry, onOpenLive });
    expect(status()).toHaveTextContent("No space left");
    fireEvent.click(screen.getByRole("button", { name: "Try again Paper" }));
    expect([onRetry.mock.calls, onOpenLive.mock.calls]).toEqual([[["a/1"]], []]);
  });

  it("opens live again after an open that failed", () => {
    const onRetry = vi.fn();
    const onOpenLive = vi.fn();
    show("list", { progress: { ...FAILED, opening: true }, onRetry, onOpenLive });
    fireEvent.click(screen.getByRole("button", { name: "Try again Paper" }));
    expect([onRetry.mock.calls, onOpenLive.mock.calls]).toEqual([[], [["a/1"]]]);
  });

  it("offers to open live only where that works", () => {
    const onOpenLive = vi.fn();
    show("list", { onOpenLive });
    fireEvent.click(screen.getByTestId("import-open-live-a/1"));
    expect(onOpenLive).toHaveBeenCalledWith("a/1");
  });
});

describe("choosing projects as books", () => {
  it("chooses with a click", () => {
    const { onToggle } = show("grid", { mode: "pick", checked: true });
    fireEvent.click(screen.getByRole("button", { name: "Select Paper" }));
    expect(onToggle).toHaveBeenCalledWith("a/1");
  });

  it("takes no click while an import runs", () => {
    const { onToggle } = show("grid", { mode: "pick", busy: true });
    fireEvent.click(screen.getByRole("button", { name: "Select Paper" }));
    expect(onToggle).not.toHaveBeenCalled();
  });

  it("opens the book of a project that is already in Oleafly", () => {
    const { onOpen } = show("grid", { named: true }, { ...PAPER, importedAs: "paper-0" });
    fireEvent.click(screen.getAllByRole("button", { name: "Open Paper" })[0]);
    expect(onOpen).toHaveBeenCalledWith("paper-0");
  });

  it("draws a book even for a project without an id", () => {
    show("grid", {}, { ...PAPER, id: "", name: "Untitled" });
    expect(screen.getByTestId("import-project-")).toHaveTextContent("Untitled");
  });
});

describe("SelectAllToggle", () => {
  it("adds what is not chosen yet, and takes only its own projects away", () => {
    const onChange = vi.fn();
    const props = { ids: ["a", "b"], disabled: false, testId: "all", onChange };
    const view = render(<SelectAllToggle {...props} selected={["b", "z"]} />);
    fireEvent.click(screen.getByTestId("all"));
    expect(onChange).toHaveBeenLastCalledWith(["b", "z", "a"]);
    view.rerender(<SelectAllToggle {...props} selected={["a", "b", "z"]} />);
    fireEvent.click(screen.getByTestId("all"));
    expect(onChange).toHaveBeenLastCalledWith(["z"]);
    view.rerender(<SelectAllToggle {...props} ids={[]} selected={[]} />);
    expect(screen.getByTestId("all")).toBeDisabled();
  });
});

describe("the summary of an import", () => {
  const t = i18n.getFixedT(null, ["library"]) as Parameters<typeof importOutcome>[0];

  it("counts what came in and what did not", () => {
    expect(importOutcome(t, [undefined, FAILED])).toHaveLength(1);
    expect(importOutcome(t, [DONE, DONE, FAILED])).toHaveLength(2);
    expect(importOutcome(t, [])).toEqual([]);
    expect(runSummary(t, false, [])).toContain("0");
    expect(runSummary(t, true, [DONE])).not.toContain("1");
  });
});
