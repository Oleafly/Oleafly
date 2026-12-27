// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import enEditor from "@/i18n/locales/en/editor.json";
import { useSelectionPreview } from "@/features/selection-preview";
import { SelectionPreviewCard } from "./SelectionPreviewCard";

vi.mock("@/components/editor/cm/controller", () => ({ getEditorView: () => null }));

const EDITOR = "editor";
const copy = enEditor.selectionPreview;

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

  it("shows the picture, says when there are more pages, and names the line of a mistake", async () => {
    show();
    act(() =>
      useSelectionPreview.setState({
        preview: { status: "ready", range: { from: 0, to: 1 }, image: "data:image/png;base64,x", more: true, problem: { message: "Overfull.", line: 7 } },
      }),
    );
    const card = await screen.findByTestId("selection-preview");
    expect(card.querySelector("img")).toHaveAttribute("src", "data:image/png;base64,x");
    expect(card).toHaveTextContent(copy.firstPage);
    expect(screen.getByRole("alert")).toHaveTextContent("7");
    expect(screen.getByRole("alert")).toHaveTextContent("Overfull.");
  });

  it("can be asked again and closed with its buttons, but not while it compiles", async () => {
    show();
    act(() => useSelectionPreview.setState({ preview: { status: "compiling", range: { from: 0, to: 1 } } }));
    expect(await screen.findByText(copy.compiling)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: copy.again })).toBeDisabled();
    act(() => useSelectionPreview.setState({ preview: { status: "failed", range: { from: 0, to: 1 }, problem: { message: "No.", line: null } } }));
    fireEvent.click(screen.getByRole("button", { name: copy.again }));
    fireEvent.click(screen.getByRole("button", { name: copy.close }));
    await waitFor(() => expect(screen.queryByTestId("selection-preview")).toBeNull());
  });
});
