// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/tauri", () => ({ cancelCopyIntoLibrary: vi.fn(async () => {}) }));

import { cancelCopyIntoLibrary } from "@/lib/tauri";
import { useLibraryExportStore } from "@/store/library-export";
import { LibraryExportDialog } from "./LibraryExportDialog";

const running = (progress: { done: number; total: number } | null) =>
  useLibraryExportStore.setState({ name: "PhD", operationId: "run", progress, stopping: false, error: null });

beforeEach(() => {
  vi.clearAllMocks();
  useLibraryExportStore.setState({ name: "", operationId: null, progress: null, stopping: false, error: null });
});

describe("LibraryExportDialog", () => {
  it("stays away until there is something to say", () => {
    running(null);
    render(<LibraryExportDialog />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows how far the export is and stops it once", () => {
    running({ done: 1_200, total: 4_800 });
    render(<LibraryExportDialog />);
    expect(screen.getByRole("dialog")).toHaveTextContent("PhD");
    expect(screen.getByRole("dialog")).toHaveTextContent("1,200");
    expect(screen.getByRole("progressbar")).toHaveAttribute("value", "25");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    useLibraryExportStore.getState().stop();
    expect(vi.mocked(cancelCopyIntoLibrary).mock.calls).toEqual([["run"]]);
  });

  it("gives no share while it still counts", () => {
    running({ done: 0, total: 0 });
    render(<LibraryExportDialog />);
    expect(screen.getByRole("progressbar")).not.toHaveAttribute("value");
  });

  it("says why an export failed before it began, until it is closed", () => {
    useLibraryExportStore.setState({ name: "PhD", error: "The disk is full" });
    render(<LibraryExportDialog />);
    expect(screen.getByRole("dialog")).toHaveTextContent("The disk is full");
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
