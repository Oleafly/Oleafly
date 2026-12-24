// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { createRef } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import enPreview from "@/i18n/locales/en/preview.json" with { type: "json" };
import { loadNamespace } from "@/i18n";
import { PdfToolbarControls, type PdfToolbarControlsProps } from "./PdfToolbarControls";
import type { PdfSyncToggle } from "./use-pdf-sync";
import { closePreviewMenus, findPreviewControl, openPreviewMenu } from "./test-preview-controls";

const copy = enPreview;

beforeAll(async () => {
  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.releasePointerCapture = () => {};
    Element.prototype.scrollIntoView = () => {};
  }
  await loadNamespace("annotations");
});

function toggle(overrides: Partial<PdfSyncToggle> = {}): PdfSyncToggle {
  return {
    enabled: false,
    busy: false,
    path: null,
    note: null,
    refresh: vi.fn(),
    setEnabled: vi.fn(),
    ...overrides,
  };
}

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

function offered(label: string): boolean {
  const found = findPreviewControl(label) !== null;
  closePreviewMenus();
  return found;
}

describe("the PDF save control", () => {
  it("opens the Export menu with the save action above the one-line sync toggle", () => {
    const onSave = vi.fn();
    const pdfSync = toggle();
    render(<PdfToolbarControls {...props({ onSave, pdfSync })} />);

    const menu = openPreviewMenu(copy.toolbar.export);
    expect(onSave).not.toHaveBeenCalled();
    expect(pdfSync.refresh).toHaveBeenCalledOnce();

    const save = within(menu).getByRole("menuitem", { name: copy.actions.savePdf });
    const sync = within(menu).getByRole("menuitemcheckbox", { name: copy.sync.toggle });
    expect(sync).toHaveAttribute("aria-checked", "false");
    expect(sync.textContent).toBe(copy.sync.toggle);
    expect(save.compareDocumentPosition(sync) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledOnce();
  });

  it("saves and syncs a web page as HTML and copies its output path", () => {
    const onSave = vi.fn();
    const onCopyPath = vi.fn();
    const pdfSync = toggle();
    render(<PdfToolbarControls {...props({ onSave, onCopyPath, pdfSync, webPage: true, numPages: 0 })} />);

    fireEvent.click(within(openPreviewMenu(copy.toolbar.export)).getByRole("menuitem", { name: copy.actions.copyPath }));
    expect(onCopyPath).toHaveBeenCalledOnce();
    const menu = openPreviewMenu(copy.toolbar.export);
    expect(within(menu).getByRole("menuitemcheckbox", { name: copy.sync.toggleHtml })).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole("menuitem", { name: copy.actions.saveHtml }));
    expect(onSave).toHaveBeenCalledOnce();
  });

  it("keeps the PDF-only controls off a web page", () => {
    render(<PdfToolbarControls {...props({ webPage: true, onPresent: vi.fn() })} />);
    for (const name of [copy.actions.rotate, copy.actions.readerView, copy.search.open, copy.presentation.present]) {
      expect(offered(name)).toBe(false);
    }
    expect(screen.getByRole("button", { name: copy.actions.invertPage })).toBeEnabled();
    expect(screen.getByRole("button", { name: copy.actions.fullscreen })).toBeEnabled();
  });

  it("keeps the menu open when the toggle flips", () => {
    const pdfSync = toggle({ enabled: true, path: "Thesis.pdf" });
    render(<PdfToolbarControls {...props({ pdfSync })} />);

    const sync = within(openPreviewMenu(copy.toolbar.export)).getByRole("menuitemcheckbox", { name: copy.sync.toggle });
    expect(sync).toHaveAttribute("aria-checked", "true");
    expect(sync).toHaveAttribute("title", "Thesis.pdf");

    fireEvent.click(sync);
    expect(pdfSync.setEnabled).toHaveBeenCalledWith(false);
    expect(screen.getByRole("menuitemcheckbox", { name: copy.sync.toggle })).toBeInTheDocument();
  });

  it("explains a problem below the toggle", () => {
    const note = "Couldn't update Thesis.pdf.";
    render(<PdfToolbarControls {...props({ pdfSync: toggle({ enabled: true, note }) })} />);

    expect(within(openPreviewMenu(copy.toolbar.export)).getByText(note)).toBeInTheDocument();
  });

  it("lets the toggle be set before the first PDF exists", () => {
    render(<PdfToolbarControls {...props({ hasDocument: false, pdfSync: toggle() })} />);

    const menu = openPreviewMenu(copy.toolbar.export);
    expect(within(menu).getByRole("menuitem", { name: copy.actions.savePdf })).toHaveAttribute("aria-disabled", "true");
    expect(within(menu).getByRole("menuitemcheckbox", { name: copy.sync.toggle })).not.toHaveAttribute("aria-disabled");
  });

  it("shows the same two rows in the Export menu while the review changes cover the page", () => {
    const onSave = vi.fn();
    const pdfSync = toggle();
    const reviewView = { choice: "diff", fits: true, onChoose: vi.fn() } as const;
    render(<PdfToolbarControls {...props({ reviewView, pageHidden: true, onSave, pdfSync })} />);

    const exports = openPreviewMenu(copy.toolbar.export);
    expect(pdfSync.refresh).toHaveBeenCalledOnce();
    fireEvent.click(within(exports).getByRole("menuitemcheckbox", { name: copy.sync.toggle }));
    expect(pdfSync.setEnabled).toHaveBeenCalledWith(true);
    fireEvent.click(within(exports).getByRole("menuitem", { name: copy.actions.savePdf }));
    expect(onSave).toHaveBeenCalledOnce();
  });

  it("has no sync toggle for images or when sync isn't available", () => {
    const onSave = vi.fn();
    const { rerender } = render(<PdfToolbarControls {...props({ onSave, pdfSync: null })} />);

    let menu = openPreviewMenu(copy.toolbar.export);
    expect(within(menu).queryByRole("menuitemcheckbox")).toBeNull();
    fireEvent.click(within(menu).getByRole("menuitem", { name: copy.actions.savePdf }));
    expect(onSave).toHaveBeenCalledTimes(1);

    rerender(<PdfToolbarControls {...props({ onSave, isImage: true, pdfSync: toggle() })} />);
    menu = openPreviewMenu(copy.toolbar.export);
    expect(within(menu).queryByRole("menuitemcheckbox")).toBeNull();
    fireEvent.click(within(menu).getByRole("menuitem", { name: copy.actions.saveImage }));
    expect(onSave).toHaveBeenCalledTimes(2);
  });
});
