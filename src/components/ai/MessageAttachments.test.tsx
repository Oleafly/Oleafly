// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en/ai.json" with { type: "json" };

const mocks = vi.hoisted(() => ({
  attachmentObjectUrl: vi.fn(),
  attachmentRead: vi.fn(),
  pickSavePath: vi.fn(),
  writeBytesFile: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@/lib/attachments", () => ({
  attachmentObjectUrl: mocks.attachmentObjectUrl,
  attachmentRead: mocks.attachmentRead,
  holdAttachmentObjectUrl: () => () => {},
}));
vi.mock("@/lib/native-file-dialog", () => ({ pickSavePath: mocks.pickSavePath }));
vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri")>()),
  writeBytesFile: mocks.writeBytesFile,
}));
vi.mock("@/lib/toast", () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock("@/lib/log", () => ({ logError: vi.fn() }));

import { useFilesStore } from "@/store/files";
import MessageAttachments from "./MessageAttachments";
import { AttachmentGalleryContext, galleryImages } from "./attachment-gallery";

beforeAll(async () => {
  const { initTestI18n } = await import("@/components/ai/acp/tests/ui-fixtures");
  await initTestI18n();
});

beforeEach(() => {
  vi.clearAllMocks();
  useFilesStore.setState({ projectId: "p1" });
});

describe("MessageAttachments", () => {
  it("shows image thumbnails from the attachment store and opens a preview", async () => {
    mocks.attachmentObjectUrl.mockResolvedValue("blob:plot");
    render(<MessageAttachments attachments={[{ name: "plot.png", mediaType: "image/png", sha256: "s", kind: "image" }]} />);
    const open = screen.getByRole("button", { name: en.attachments.open.replace("{{name}}", "plot.png") });
    await waitFor(() => expect(open).not.toBeDisabled());
    fireEvent.click(open);
    expect(await screen.findByTestId("attachment-preview")).toBeInTheDocument();
  });

  it("shows page counts for PDFs", () => {
    render(
      <MessageAttachments
        attachments={[{ name: "paper.pdf", mediaType: "application/pdf", sha256: "p", kind: "pdf", pages: 12, size: 2048 }]}
      />,
    );
    expect(screen.getByTestId("message-attachment")).toHaveTextContent("12 pages");
  });

  it("saves a copy of a PDF through the save dialog", async () => {
    mocks.pickSavePath.mockResolvedValue("/tmp/paper.pdf");
    mocks.attachmentRead.mockResolvedValue(new Uint8Array([1, 2, 3]).buffer);
    render(<MessageAttachments attachments={[{ name: "paper.pdf", mediaType: "application/pdf", sha256: "p", kind: "pdf" }]} />);
    fireEvent.click(screen.getByRole("button", { name: en.attachments.saveCopy.replace("{{name}}", "paper.pdf") }));
    await waitFor(() => expect(mocks.writeBytesFile).toHaveBeenCalledWith("/tmp/paper.pdf", "AQID"));
    expect(mocks.success).toHaveBeenCalled();
  });

  it("dims an attachment that is no longer available", async () => {
    mocks.attachmentObjectUrl.mockRejectedValue(new Error("gone"));
    render(<MessageAttachments attachments={[{ name: "plot.png", mediaType: "image/png", sha256: "s", kind: "image" }]} />);
    await waitFor(() => expect(screen.getByTestId("message-attachment")).toHaveAttribute("data-state", "missing"));
  });

  it("steps through every image in the conversation from the preview and stops at both ends", async () => {
    mocks.attachmentObjectUrl.mockImplementation(async (_scope: string, sha: string) => `blob:${sha}`);
    const first = [{ name: "one.png", mediaType: "image/png", sha256: "a", kind: "image" as const }];
    const second = [
      { name: "two.png", mediaType: "image/png", sha256: "b", kind: "image" as const },
      { name: "notes.txt", mediaType: "text/plain", sha256: "t", kind: "text" as const },
      { name: "three.png", mediaType: "image/png", sha256: "c", kind: "image" as const },
    ];
    render(
      <AttachmentGalleryContext.Provider value={galleryImages([first, second])}>
        <MessageAttachments attachments={first} />
        <MessageAttachments attachments={second} />
      </AttachmentGalleryContext.Provider>,
    );
    const open = screen.getByRole("button", { name: en.attachments.open.replace("{{name}}", "two.png") });
    await waitFor(() => expect(open).toBeEnabled());
    fireEvent.click(open);
    const dialog = await screen.findByTestId("attachment-preview");
    const position = () => screen.getByTestId("attachment-preview-position").textContent;
    expect(position()).toBe("2 of 3");
    await waitFor(() => expect(screen.getByRole("img", { name: "two.png" })).toHaveAttribute("src", "blob:b"));
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(position()).toBe("3 of 3");
    await waitFor(() => expect(screen.getByRole("img", { name: "three.png" })).toHaveAttribute("src", "blob:c"));
    expect(screen.queryByRole("button", { name: en.attachments.nextImage })).toBeNull();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(position()).toBe("3 of 3");
    fireEvent.click(screen.getByRole("button", { name: en.attachments.previousImage }));
    fireEvent.click(screen.getByRole("button", { name: en.attachments.previousImage }));
    expect(position()).toBe("1 of 3");
    expect(screen.queryByRole("button", { name: en.attachments.previousImage })).toBeNull();
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(position()).toBe("1 of 3");
    fireEvent.click(screen.getByRole("button", { name: en.attachments.nextImage }));
    expect(position()).toBe("2 of 3");
    expect(dialog).toBeInTheDocument();
  });

  it("shows no stepping controls for a single image", async () => {
    mocks.attachmentObjectUrl.mockResolvedValue("blob:solo");
    render(<MessageAttachments attachments={[{ name: "solo.png", mediaType: "image/png", sha256: "s", kind: "image" }]} />);
    const open = screen.getByRole("button", { name: en.attachments.open.replace("{{name}}", "solo.png") });
    await waitFor(() => expect(open).toBeEnabled());
    fireEvent.click(open);
    await screen.findByTestId("attachment-preview");
    expect(screen.queryByTestId("attachment-preview-next")).toBeNull();
    expect(screen.queryByTestId("attachment-preview-position")).toBeNull();
  });
});
