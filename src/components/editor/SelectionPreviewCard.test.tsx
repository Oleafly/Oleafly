// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSelectionPreview } from "@/features/selection-preview";
import { SelectionPreviewCard } from "./SelectionPreviewCard";

vi.mock("@/components/editor/cm/controller", () => ({ getEditorView: () => null }));

const EDITOR = "editor";

function show() {
  render(
    <>
      <button type="button">{EDITOR}</button>
      <SelectionPreviewCard />
    </>,
  );
  act(() => useSelectionPreview.setState({ preview: { status: "failed", range: { from: 0, to: 1 }, problem: { message: "No.", line: null } } }));
}

afterEach(() => {
  cleanup();
  useSelectionPreview.setState({ preview: { status: "idle" } });
});

describe("SelectionPreviewCard", () => {
  it("stays when a closing menu gives the focus back to the editor", async () => {
    show();
    expect(await screen.findByTestId("selection-preview")).toBeInTheDocument();
    act(() => screen.getByText(EDITOR).focus());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByTestId("selection-preview")).toBeInTheDocument();
  });

  it("closes with Escape", async () => {
    show();
    await screen.findByTestId("selection-preview");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("selection-preview")).toBeNull());
  });
});
