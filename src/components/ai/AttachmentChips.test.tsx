// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en/ai.json" with { type: "json" };
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import type { ComposerAttachment } from "@/components/ai/composer/types";

const mocks = vi.hoisted(() => ({ attachmentObjectUrl: vi.fn(), release: vi.fn() }));
vi.mock("@/lib/attachments", () => ({
  attachmentObjectUrl: mocks.attachmentObjectUrl,
  holdAttachmentObjectUrl: () => mocks.release,
}));

import { AttachmentChips } from "./AttachmentChips";

function item(patch: Partial<ComposerAttachment>): ComposerAttachment {
  return { id: "a", name: "plot.png", mime: "image/png", size: 2048, status: "ready", ...patch };
}

describe("AttachmentChips", () => {
  it("renders nothing without attachments", () => {
    const { container } = render(<AttachmentChips items={[]} onRemove={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows images as tiles that preview on click and other files as pills with their size and pages", async () => {
    const { container } = render(
      <AttachmentChips
        items={[
          item({ thumbnailUrl: "data:image/jpeg;base64,AA" }),
          item({ id: "b", name: "notes.txt", mime: "text/plain", size: 10 }),
          item({ id: "c", name: "paper.pdf", mime: "application/pdf", pages: 240, size: 4096 }),
        ]}
      />,
    );
    expect(container.querySelector("img")).toHaveAttribute("src", "data:image/jpeg;base64,AA");
    expect(screen.getByText("notes.txt")).toBeInTheDocument();
    expect(screen.getByText("4 KB · 240 pages")).toBeInTheDocument();
    expect(
      screen.getByText(
        en.attachments.pagesLimited.replace("{{limit}}", "100").replace("{{count}}", "240"),
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Remove/ })).not.toBeInTheDocument();

    const tile = screen.getByRole("button", { name: en.attachments.preview.replace("{{name}}", "plot.png") });
    expect(tile).toHaveClass("cursor-zoom-in", "rounded-lg", "border-border/80");
    expect(tile.parentElement).toHaveClass("size-16");
    fireEvent.click(tile);
    expect(await screen.findByTestId("attachment-preview")).toBeInTheDocument();
  });

  it("closes the preview and leaves the tile in place", async () => {
    render(<AttachmentChips items={[item({ thumbnailUrl: "data:image/jpeg;base64,AA" })]} />);
    fireEvent.click(screen.getByRole("button", { name: en.attachments.preview.replace("{{name}}", "plot.png") }));
    const preview = await screen.findByTestId("attachment-preview");

    fireEvent.click(within(preview).getByRole("button", { name: enCommon.actions.close }));

    expect(screen.queryByTestId("attachment-preview")).toBeNull();
    expect(screen.getByRole("button", { name: en.attachments.preview.replace("{{name}}", "plot.png") })).toBeInTheDocument();
  });

  it("steps through every image tile from the open preview and stops at the ends", async () => {
    render(
      <AttachmentChips
        items={[
          item({ thumbnailUrl: "data:image/png;base64,AA" }),
          item({ id: "b", name: "notes.txt", mime: "text/plain", size: 10 }),
          item({ id: "c", name: "chart.png", thumbnailUrl: "data:image/png;base64,BB" }),
          item({ id: "d", name: "photo.png", thumbnailUrl: "data:image/png;base64,CC" }),
        ]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: en.attachments.preview.replace("{{name}}", "chart.png") }));
    const preview = await screen.findByTestId("attachment-preview");
    const shown = () => within(preview).getByRole("img").getAttribute("alt");
    expect(shown()).toBe("chart.png");
    expect(within(preview).getByTestId("attachment-preview-position")).toHaveTextContent("2 of 3");

    fireEvent.click(within(preview).getByRole("button", { name: en.attachments.nextImage }));
    expect(shown()).toBe("photo.png");
    expect(within(preview).queryByRole("button", { name: en.attachments.nextImage })).toBeNull();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(shown()).toBe("photo.png");
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(shown()).toBe("plot.png");
    expect(within(preview).queryByRole("button", { name: en.attachments.previousImage })).toBeNull();
    expect(within(preview).getByTestId("attachment-preview-position")).toHaveTextContent("1 of 3");
  });

  it("gives a PDF without a page count only its size", () => {
    render(<AttachmentChips items={[item({ id: "s", name: "scan.pdf", mime: "application/pdf", size: 4096 })]} />);

    expect(screen.getByText("4 KB")).toBeInTheDocument();
    expect(screen.queryByText(/pages?/)).toBeNull();
  });

  it("shows a file being prepared with a spinner and no size, and a failed one in red with its message", async () => {
    render(
      <AttachmentChips
        items={[
          item({ id: "n", name: "notes.txt", mime: "text/plain", size: 10, status: "processing" }),
          item({ id: "d", name: "data.csv", mime: "text/csv", size: 10, status: "error", error: "Cannot read it." }),
        ]}
      />,
    );
    const [preparing, failed] = screen.getAllByTestId("composer-attachment");

    expect(preparing).toHaveAttribute("aria-busy", "true");
    expect(preparing).toHaveTextContent(en.attachments.processing.replace("{{name}}", "notes.txt"));
    expect(preparing).not.toHaveTextContent("10 B");
    expect(failed).toHaveClass("text-destructive");
    expect(failed).toHaveTextContent("10 B");
    await userEvent.setup().hover(failed);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Cannot read it.");
  });

  it("cuts a long file name in the middle and keeps its end", () => {
    const name = "results-for-every-condition-and-every-participant-final.csv";
    render(<AttachmentChips items={[item({ id: "f", name, mime: "text/csv" })]} />);
    const shown = screen.getByText(/…/);
    expect([...(shown.textContent ?? "")]).toHaveLength(36);
    expect(shown.textContent?.endsWith(name.slice(-14))).toBe(true);
  });

  it("shows a stored image without a thumbnail from the store, for as long as it is shown", async () => {
    mocks.attachmentObjectUrl.mockResolvedValue("blob:plot");
    const stored = { ...item({}), kind: "image" as const, sha256: "sha-plot", scope: "p1" };
    const { container, unmount } = render(<AttachmentChips items={[stored]} />);
    await waitFor(() => expect(container.querySelector("img")).toHaveAttribute("src", "blob:plot"));
    expect(mocks.attachmentObjectUrl).toHaveBeenCalledWith("p1", "sha-plot", "image/png");
    unmount();
    expect(mocks.release).toHaveBeenCalled();
  });

  it("marks a preparing attachment busy and an errored one with its message", async () => {
    render(
      <AttachmentChips
        items={[
          item({ status: "processing" }),
          item({ id: "b", name: "photo.heic", status: "error", error: "Cannot read it." }),
        ]}
        onRemove={vi.fn()}
      />,
    );
    const chips = screen.getAllByTestId("composer-attachment");
    expect(chips[0]).toHaveAttribute("data-status", "processing");
    expect(chips[0]).toHaveAttribute("aria-busy", "true");
    expect(chips[0]).toHaveTextContent(en.attachments.processing.replace("{{name}}", "plot.png"));
    expect(chips[1]).toHaveAttribute("data-status", "error");
    const broken = screen.getByRole("button", { name: en.attachments.preview.replace("{{name}}", "photo.heic") });
    expect(broken).toHaveClass("border-destructive/50");
    await userEvent.setup().hover(broken);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Cannot read it.");
  });

  it("removes the one clicked", () => {
    const onRemove = vi.fn();
    render(
      <AttachmentChips
        items={[item({}), item({ id: "b", name: "notes.txt", mime: "text/plain" })]}
        onRemove={onRemove}
      />,
    );
    fireEvent.click(screen.getByText("notes.txt"));
    expect(onRemove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove notes.txt" }));
    expect(onRemove).toHaveBeenCalledWith("b");
  });

  it("makes the remove control at least 24px, with a focus style that is not an outline", () => {
    render(<AttachmentChips items={[item({})]} onRemove={vi.fn()} />);
    const button = screen.getByRole("button", { name: "Remove plot.png" });
    expect(button.className).toContain("size-6");
    expect(button.className).toContain("focus-visible:bg-focus");
    expect(button.className).not.toMatch(/outline|ring/);
    expect(button).toHaveClass("absolute", "right-1", "top-1", "rounded-full", "bg-black/65", "text-white");
  });
});
