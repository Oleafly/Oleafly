// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import enResearchTools from "@/i18n/locales/en/researchTools.json" with { type: "json" };
import type { LinkedTab } from "@/store/linked-tabs";
import { LinkedFileView } from "./LinkedFileView";
import { useLinkedRootsStore } from "./linked-roots-store";

const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));
vi.mock("@/components/editor/cm/ReadOnlyLatex", () => ({
  ReadOnlyLatex: ({ source, testId }: { source: string; testId?: string }) => <pre data-testid={testId}>{source}</pre>,
}));

const linked = enResearchTools.linked;

function tab(relativePath: string): LinkedTab {
  return { id: `data-root/${relativePath}`, projectId: "paper", rootId: "data-root", relativePath, order: 1 };
}

function reads(answer: (relativePath: string) => unknown) {
  native.invoke.mockImplementation((command: string, args: { relativePath: string }) => {
    if (command !== "read_research_root_file") return Promise.reject(new Error(`Unexpected command: ${command}`));
    try {
      return Promise.resolve(answer(args.relativePath));
    } catch (error) {
      return Promise.reject(error);
    }
  });
}

beforeAll(async () => {
  const { initTestI18n } = await import("@/components/ai/acp/tests/ui-fixtures");
  await initTestI18n();
});

beforeEach(() => {
  native.invoke.mockReset();
  useLinkedRootsStore.setState({
    roots: [
      { id: "data-root", canonicalPath: "/study/data", identity: "i", label: "Study data", role: "data", access: "read_only", createdAtMs: 1 },
    ],
  });
});

afterEach(() => {
  useLinkedRootsStore.setState({ roots: [] });
});

describe("LinkedFileView", () => {
  it("shows a text file read only, with where it comes from", async () => {
    reads((relativePath) => ({ rootId: "data-root", relativePath, content: "linked source text", bytesRead: 18, truncated: false, isBinary: false }));
    render(<LinkedFileView tab={tab("notes/readme.md")} />);
    expect(await screen.findByTestId("linked-file-source")).toHaveTextContent("linked source text");
    expect(screen.getByTestId("linked-file-view")).toHaveTextContent(linked.previewDescription.replace("{{label}}", "Study data"));
    expect(native.invoke).toHaveBeenCalledWith("read_research_root_file", expect.objectContaining({ projectId: "paper", rootId: "data-root", relativePath: "notes/readme.md" }));
    expect(screen.queryByText(linked.previewTruncated)).toBeNull();
  });

  it("explains a binary file and copies its full path", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    reads((relativePath) => ({ rootId: "data-root", relativePath, content: "", bytesRead: 4, truncated: false, isBinary: true }));
    render(<LinkedFileView tab={tab("scan.pdf")} />);
    expect(await screen.findByText(linked.binary)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: linked.copyPath }));
    expect(await screen.findByRole("button", { name: linked.pathCopied })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith("/study/data/scan.pdf");
  });

  it("says when a long file was cut short", async () => {
    reads((relativePath) => ({ rootId: "data-root", relativePath, content: "first lines", bytesRead: 262144, truncated: true, isBinary: false }));
    render(<LinkedFileView tab={tab("big.log")} />);
    expect(await screen.findByText("first lines")).toBeInTheDocument();
    expect(screen.getByText(linked.previewTruncated)).toBeInTheDocument();
  });

  it("shows why a file could not be read, and reads the next tab it is given", async () => {
    reads((relativePath) => {
      if (relativePath === "locked.csv") throw new Error("permission denied");
      if (relativePath === "busy.csv") throw "busy";
      return { rootId: "data-root", relativePath, content: "ok", bytesRead: 2, truncated: false, isBinary: false };
    });
    const { rerender } = render(<LinkedFileView tab={tab("locked.csv")} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("permission denied");
    rerender(<LinkedFileView tab={tab("busy.csv")} />);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("busy"));
    rerender(<LinkedFileView tab={tab("fine.csv")} />);
    expect(await screen.findByTestId("linked-file-source")).toHaveTextContent("ok");
  });
});
