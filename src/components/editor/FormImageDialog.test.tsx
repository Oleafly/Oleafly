// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en/editor.json" with { type: "json" };

const mocks = vi.hoisted(() => ({ pickOpenPath: vi.fn() }));

vi.mock("@/lib/native-file-dialog", () => ({ pickOpenPath: mocks.pickOpenPath }));
vi.mock("@/components/editor/wysiwyg/asset-url", () => ({ resolveVisualAssetUrl: async (path: string) => `data:${path}` }));
vi.mock("@/lib/toast", () => ({ notifyError: vi.fn(), toast: { error: vi.fn() } }));
vi.mock("@/lib/log", () => ({ logError: vi.fn() }));

import { useFilesStore } from "@/store/files";
import { useFormImagePickerStore } from "@/store/form-image-picker";
import { FormImageDialog } from "./FormImageDialog";

beforeEach(() => {
  useFilesStore.setState({
    projectId: "p1",
    mainDoc: "main.typ",
    activePath: "main.typ",
    tree: [
      { path: "photos", is_dir: true },
      { path: "photos/gate.jpg", is_dir: false },
      { path: "photos/roof.jpg", is_dir: false },
      { path: "main.typ", is_dir: false },
    ],
  } as never);
});

afterEach(() => act(() => useFormImagePickerStore.getState().finish([])));

function ask(limit: number | null) {
  render(<FormImageDialog />);
  let answer: Promise<readonly string[]> = Promise.resolve([]);
  act(() => {
    answer = useFormImagePickerStore.getState().pick({ limit });
  });
  return answer;
}

const image = (name: string) => screen.findByRole("button", { name: new RegExp(name) });
const use = () => screen.getByTestId("form-image-dialog-use");

describe("FormImageDialog", () => {
  it("hands back one image, the last one clicked", async () => {
    const answer = ask(1);
    expect(await screen.findByText(en.formImages.chooseTitle)).toBeInTheDocument();
    expect(use()).toBeDisabled();
    fireEvent.click(await image("gate.jpg"));
    fireEvent.click(await image("roof.jpg"));
    fireEvent.click(use());
    expect(await answer).toEqual(["photos/roof.jpg"]);
  });

  it("hands back several images in the order they were clicked", async () => {
    const answer = ask(null);
    fireEvent.click(await image("roof.jpg"));
    fireEvent.click(await image("gate.jpg"));
    fireEvent.click(use());
    expect(await answer).toEqual(["photos/roof.jpg", "photos/gate.jpg"]);
  });

  it("stops at the most images there is room for", async () => {
    useFilesStore.setState({
      tree: ["a.jpg", "b.jpg", "c.jpg"].map((path) => ({ path, is_dir: false })),
    } as never);
    const answer = ask(2);
    for (const name of ["a.jpg", "b.jpg", "c.jpg"]) fireEvent.click(await image(name));
    expect(screen.getByText("2 of 2")).toBeInTheDocument();
    fireEvent.click(use());
    expect(await answer).toEqual(["a.jpg", "b.jpg"]);
  });

  it("hands back none when it is cancelled", async () => {
    const answer = ask(null);
    fireEvent.click(await image("roof.jpg"));
    fireEvent.click(screen.getByRole("button", { name: en.figureDialog.cancel }));
    expect(await answer).toEqual([]);
    await waitFor(() => expect(screen.queryByTestId("form-image-dialog")).toBeNull());
  });
});
