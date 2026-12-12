// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("./App", () => ({ default: () => null }));
vi.mock("@/components/preview/PreviewWindow", () => ({ PreviewWindow: () => <p data-testid="detached-pdf" /> }));

import { askInApp } from "@/store/confirm-dialog";
import { useSettingsStore } from "@/store/settings";
import { WindowContent } from "./WindowContent";

describe("the detached PDF window", () => {
  it("asks its own confirm questions and follows the comment colour the main window picks", async () => {
    render(<WindowContent view="preview" />);
    expect(await screen.findByTestId("detached-pdf")).toBeInTheDocument();

    let answer: Promise<boolean> = Promise.resolve(false);
    act(() => {
      answer = askInApp({ message: "Delete all annotations in this project?", confirmLabel: "Delete all", destructive: true });
    });
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Delete all annotations in this project?");
    act(() => screen.getByRole("button", { name: "Delete all" }).click());
    await expect(answer).resolves.toBe(true);

    act(() => useSettingsStore.setState({ commentColor: "leaf" }));
    expect(document.documentElement.dataset.commentColor).toBe("leaf");
  });
});
