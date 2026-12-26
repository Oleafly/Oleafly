// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { createRef } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/components/ui/toolbar-overflow", async (original) => ({
  ...(await original<typeof import("@/components/ui/toolbar-overflow")>()),
  useAvailableWidth: () => ({ containerRef: () => {}, availableWidth: 4000 }),
}));

import enPreview from "@/i18n/locales/en/preview.json" with { type: "json" };
import { PdfToolbarControls, type PdfToolbarControlsProps } from "./PdfToolbarControls";
import { closePreviewMenus, findPreviewControl, openPreviewMenu } from "./test-preview-controls";

const copy = enPreview.presentation;

beforeAll(() => {
  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.releasePointerCapture = () => {};
    Element.prototype.scrollIntoView = () => {};
  }
});

function props(overrides: Partial<PdfToolbarControlsProps> = {}): PdfToolbarControlsProps {
  const noop = () => {};
  return {
    isImage: false,
    hasDocument: true,
    numPages: 12,
    page: 4,
    pageInput: "4",
    setPageInput: noop,
    jumpToPage: noop,
    pdfRef: createRef(),
    layout: "single",
    shownPages: [4],
    setLayout: noop,
    outlineOpen: false,
    setOutlineOpen: noop,
    searchOpen: false,
    setSearchOpen: noop,
    searchInputRef: createRef(),
    setSearchInput: noop,
    exporting: false,
    exportDisplayedPreview: noop,
    downloadActionLabel: () => "Download",
    onSave: noop,
    inverted: false,
    setInverted: noop,
    screenReaderMode: false,
    setScreenReaderMode: noop,
    rotationPending: false,
    onRotate: noop,
    isFs: false,
    setFsToolbarHidden: noop,
    toggleFullscreen: noop,
    onWindow: noop,
    ...overrides,
  };
}

describe("PdfToolbarControls present menu", () => {
  it.each([
    [copy.presentFromStart, "start"],
    [copy.presentFromPage, "page"],
    [copy.presentWithPresenter, "presenter"],
  ])("offers %s from the Present menu on the bar", (label, mode) => {
    const onPresent = vi.fn();
    render(<PdfToolbarControls {...props({ onPresent })} />);
    expect(screen.queryByRole("button", { name: enPreview.toolbar.more })).toBeNull();
    fireEvent.click(within(openPreviewMenu(copy.present)).getByRole("menuitem", { name: label }));
    expect(onPresent).toHaveBeenCalledWith(mode);
  });

  it("is absent for images, empty previews and callers that cannot present", () => {
    const offered = () => {
      const found = findPreviewControl(copy.present) !== null;
      closePreviewMenus();
      return found;
    };
    const { rerender } = render(<PdfToolbarControls {...props({ onPresent: vi.fn() })} />);
    expect(offered()).toBe(true);
    rerender(<PdfToolbarControls {...props()} />);
    expect(offered()).toBe(false);
    rerender(<PdfToolbarControls {...props({ onPresent: vi.fn(), isImage: true })} />);
    expect(offered()).toBe(false);
    rerender(<PdfToolbarControls {...props({ onPresent: vi.fn(), hasDocument: false })} />);
    expect(offered()).toBe(false);
  });
});
