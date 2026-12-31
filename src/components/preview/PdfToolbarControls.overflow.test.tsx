// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, type RefObject } from "react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import enPreview from "@/i18n/locales/en/preview.json" with { type: "json" };
import { loadNamespace } from "@/i18n";
import { PdfToolbarControls, type PdfToolbarControlsProps } from "./PdfToolbarControls";
import { closePreviewMenus, findPreviewControl, openPreviewMenu, openPreviewSubmenu } from "./test-preview-controls";

const copy = enPreview;
const TOOLS = '[data-tour="project-preview-zoom"]';
const PAGES = "Page 4 of 12";
const TOTAL = "of 12";
const tools = { width: 0 };

beforeAll(() => {
  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.releasePointerCapture = () => {};
    Element.prototype.scrollIntoView = () => {};
  }
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return this.matches(TOOLS) ? tools.width : Reflect.get(Element.prototype, "clientWidth", this);
    },
  });
});

afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
});

beforeEach(() => {
  tools.width = 0;
});

function viewer() {
  const gotoPage = vi.fn();
  const ref = { current: { gotoPage } } as unknown as RefObject<never>;
  return { gotoPage, ref };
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

function onBar(): string[] {
  const controls = [
    [copy.outline.open, screen.queryByRole("button", { name: copy.outline.open })],
    [copy.search.open, screen.queryByRole("button", { name: copy.search.open })],
    [copy.pages.number, screen.queryByRole("textbox", { name: copy.pages.number })],
    [TOTAL, screen.queryByText(TOTAL)],
    [copy.actions.invert, screen.queryByRole("button", { name: copy.actions.invert })],
    [copy.actions.fullscreen, screen.queryByRole("button", { name: copy.actions.fullscreen })],
    [copy.actions.openWindow, screen.queryByRole("button", { name: copy.actions.openWindow })],
    [copy.actions.readerView, screen.queryByRole("button", { name: copy.actions.readerView })],
    [copy.actions.rotate, screen.queryByRole("button", { name: copy.actions.rotate })],
    [copy.pageLayout.single, screen.queryByRole("button", { name: copy.pageLayout.single })],
    [copy.pageLayout.double, screen.queryByRole("button", { name: copy.pageLayout.double })],
    [copy.toolbar.export, screen.queryByRole("button", { name: copy.toolbar.export })],
  ] as const;
  return controls.filter(([, control]) => control !== null).map(([name]) => name);
}

function foldedIntoMore(): string[] {
  if (!screen.queryByRole("button", { name: copy.toolbar.more })) return [];
  const rows = Array.from(openPreviewMenu().querySelectorAll('[role^="menuitem"]'), (row) => row.textContent ?? "");
  closePreviewMenus();
  return rows;
}

function offered(label: string): boolean {
  const found = findPreviewControl(label) !== null;
  closePreviewMenus();
  return found;
}

describe("PDF page number input", () => {
  it("consumes Enter and commits once when the focused input blurs", async () => {
    const jumpToPage = vi.fn();
    const onKeyDown = vi.fn();
    render(
      <div role="toolbar" aria-label={copy.toolbar.more} onKeyDown={onKeyDown}>
        <PdfToolbarControls {...props({ jumpToPage })} />
      </div>,
    );
    const input = screen.getByRole("textbox", { name: copy.pages.number });
    await userEvent.click(input);
    expect(input).toHaveFocus();

    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    fireEvent(input, enter);

    expect(jumpToPage).toHaveBeenCalledTimes(1);
    expect(input).not.toHaveFocus();
    expect(enter.defaultPrevented).toBe(true);
    expect(onKeyDown).not.toHaveBeenCalled();
  });

  it("also commits once when Tab leaves the input, after the focus has moved on", async () => {
    const focused: (Element | null)[] = [];
    render(<PdfToolbarControls {...props({ jumpToPage: () => focused.push(document.activeElement) })} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("textbox", { name: copy.pages.number }));
    await user.tab();
    await waitFor(() => expect(focused).toEqual([screen.getByRole("button", { name: copy.pages.next })]));
  });
});

describe("PdfToolbarControls fitting its tools", () => {
  const outline = copy.outline.open;
  const search = copy.search.open;
  const pages = copy.pages.number;
  const invert = copy.actions.invert;
  const fullscreen = copy.actions.fullscreen;
  const newWindow = copy.actions.openWindow;
  const reader = copy.actions.readerView;
  const rotate = copy.actions.rotate;
  const single = copy.pageLayout.single;
  const double = copy.pageLayout.double;
  const exported = copy.toolbar.export;
  const all = [outline, search, pages, TOTAL, invert, fullscreen, newWindow, reader, rotate, single, double, exported];

  it.each([
    [0, all, []],
    [466, all, []],
    [465, [outline, search, pages, invert, fullscreen, newWindow, reader, rotate, single, double, exported], []],
    [414, [outline, search, pages, invert, fullscreen, newWindow, reader, rotate, single, double, exported], []],
    [413, [outline, search, pages, invert, fullscreen, newWindow, reader, rotate, exported], [single, double]],
    [384, [outline, search, pages, invert, fullscreen, newWindow, reader, rotate, exported], [single, double]],
    [383, [outline, search, pages, invert, fullscreen, newWindow, reader, exported], [rotate, single, double]],
    [354, [outline, search, pages, invert, fullscreen, newWindow, reader, exported], [rotate, single, double]],
    [324, [outline, search, pages, invert, fullscreen, newWindow, exported], [reader, rotate, single, double]],
    [294, [outline, search, pages, invert, fullscreen, exported], [newWindow, reader, rotate, single, double]],
    [264, [outline, search, pages, invert, exported], [fullscreen, newWindow, reader, rotate, single, double]],
    [234, [outline, search, pages, exported], [invert, fullscreen, newWindow, reader, rotate, single, double]],
    [190, [outline, search, pages], [invert, fullscreen, newWindow, reader, rotate, single, double, exported]],
    [160, [search, pages], [outline, invert, fullscreen, newWindow, reader, rotate, single, double, exported]],
    [130, [pages], [outline, search, invert, fullscreen, newWindow, reader, rotate, single, double, exported]],
    [129, [], [outline, search, PAGES, invert, fullscreen, newWindow, reader, rotate, single, double, exported]],
  ])("at %spx keeps %j on the bar and folds %j into the More menu in bar order", (width, shown, folded) => {
    tools.width = width;
    render(<PdfToolbarControls {...props()} />);
    expect(onBar()).toEqual(shown);
    expect(foldedIntoMore()).toEqual(folded);
  });

  it("never spells out Export, showing only its icon and a chevron", () => {
    render(<PdfToolbarControls {...props()} />);
    const button = screen.getByRole("button", { name: copy.toolbar.export });
    expect(button.textContent).toBe("");
    expect(button.querySelectorAll("svg")).toHaveLength(2);
  });
});

describe("PdfToolbarControls folded into the More menu", () => {
  beforeEach(() => {
    tools.width = 1;
  });

  it("turns a whole spread in the two-page view", () => {
    const { gotoPage, ref } = viewer();
    render(<PdfToolbarControls {...props({ pdfRef: ref, layout: "double", shownPages: [3, 4] })} />);

    fireEvent.click(within(openPreviewSubmenu(openPreviewMenu(), PAGES)).getByRole("menuitem", { name: copy.pages.next }));
    expect(gotoPage).toHaveBeenLastCalledWith(5);

    fireEvent.click(within(openPreviewSubmenu(openPreviewMenu(), PAGES)).getByRole("menuitem", { name: copy.pages.previous }));
    expect(gotoPage).toHaveBeenLastCalledWith(2);
  });

  it("turns one page at a time in the single-page view", () => {
    const { gotoPage, ref } = viewer();
    render(<PdfToolbarControls {...props({ pdfRef: ref })} />);

    fireEvent.click(within(openPreviewSubmenu(openPreviewMenu(), PAGES)).getByRole("menuitem", { name: copy.pages.previous }));
    expect(gotoPage).toHaveBeenCalledWith(3);
  });

  it("switches the page layout from the menu", () => {
    const setLayout = vi.fn();
    render(<PdfToolbarControls {...props({ setLayout })} />);

    const menu = openPreviewMenu();
    expect(within(menu).getByRole("menuitemcheckbox", { name: copy.pageLayout.single })).toHaveAttribute("aria-checked", "true");
    const double = within(menu).getByRole("menuitemcheckbox", { name: copy.pageLayout.double });
    expect(double).toHaveAttribute("aria-checked", "false");
    fireEvent.click(double);
    expect(setLayout).toHaveBeenLastCalledWith("double");
  });

  it("goes back to one page from the two-page view", () => {
    const setLayout = vi.fn();
    render(<PdfToolbarControls {...props({ setLayout, layout: "double" })} />);

    const menu = openPreviewMenu();
    expect(within(menu).getByRole("menuitemcheckbox", { name: copy.pageLayout.double })).toHaveAttribute("aria-checked", "true");
    const single = within(menu).getByRole("menuitemcheckbox", { name: copy.pageLayout.single });
    expect(single).toHaveAttribute("aria-checked", "false");
    fireEvent.click(single);
    expect(setLayout).toHaveBeenLastCalledWith("single");
  });

  it.each([
    [false, copy.actions.downloadPdf],
    [true, copy.actions.downloadImage],
  ])("downloads the displayed preview from the Export submenu (image: %s)", (isImage, label) => {
    const exportDisplayedPreview = vi.fn();
    render(<PdfToolbarControls {...props({ isImage, exportDisplayedPreview, downloadActionLabel: undefined })} />);

    const exports = openPreviewSubmenu(openPreviewMenu(), copy.toolbar.export);
    fireEvent.click(within(exports).getByRole("menuitem", { name: label }));
    expect(exportDisplayedPreview).toHaveBeenCalledOnce();
  });
});

describe("PdfToolbarControls search toggle", () => {
  it("clears the search when the search bar closes", async () => {
    let open = true;
    const setSearchOpen = vi.fn((update: (value: boolean) => boolean) => {
      open = update(open);
    });
    const setSearchInput = vi.fn();
    render(<PdfToolbarControls {...props({ searchOpen: true, setSearchOpen: setSearchOpen as never, setSearchInput })} />);
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: copy.search.open }));

    expect(open).toBe(false);
    expect(setSearchInput).toHaveBeenCalledWith("");
  });
});

describe("PDF review controls", () => {
  beforeAll(async () => {
    await loadNamespace("annotations");
  });

  const annotations = () => ({
    count: 4,
    panelOpen: false,
    togglePanel: vi.fn(),
    regionMode: true,
    toggleRegionMode: vi.fn(),
    shown: false,
    toggle: vi.fn(),
  });

  it("puts the annotation tools between search and the page number, with the count on the Annotations button", () => {
    const { rerender } = render(<PdfToolbarControls {...props({ annotations: annotations() })} />);
    const row = Array.from(
      document.querySelectorAll<HTMLElement>(`${TOOLS} button[aria-label], ${TOOLS} input[aria-label]`),
      (control) => control.getAttribute("aria-label"),
    );
    expect(row.slice(0, 5)).toEqual([
      copy.outline.open,
      copy.search.open,
      "Annotate a region",
      "Annotations 4",
      copy.pages.previous,
    ]);
    const counted = screen.getByRole("button", { name: "Annotations 4" });
    expect(counted.querySelector('span[aria-hidden="true"]')).toHaveTextContent("4");
    expect(counted.textContent).toBe("4");
    expect(screen.getByRole("button", { name: "Annotate a region" }).textContent).toBe("");

    rerender(<PdfToolbarControls {...props({ annotations: { ...annotations(), count: 0 } })} />);
    const plain = screen.getByRole("button", { name: "Annotations" });
    expect(plain.textContent).toBe("");
    expect(plain.querySelector('span[aria-hidden="true"]')).toBeNull();
  });

  it("toggles each annotation tool, and presses Annotations while the annotations show", async () => {
    const notes = annotations();
    const { rerender } = render(<PdfToolbarControls {...props({ annotations: notes })} />);
    const user = userEvent.setup();
    const list = () => screen.getByRole("button", { name: "Annotations 4" });
    expect(screen.getByRole("button", { name: "Annotate a region" })).toHaveAttribute("aria-pressed", "true");
    expect(list()).toHaveAttribute("aria-pressed", "false");
    await user.click(list());
    await user.click(screen.getByRole("button", { name: "Annotate a region" }));
    expect(notes.toggle).toHaveBeenCalledOnce();
    expect(notes.toggleRegionMode).toHaveBeenCalledOnce();

    rerender(<PdfToolbarControls {...props({ annotations: { ...notes, shown: true } })} />);
    expect(list()).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps only the review view switch, the file actions and the window tools while the changes cover the page", () => {
    const reviewView = { choice: "diff", fits: true, onChoose: vi.fn() } as const;
    render(
      <PdfToolbarControls {...props({ reviewView, annotations: annotations(), onCopyPath: () => {}, onPresent: vi.fn(), pageHidden: true })} />,
    );
    expect(screen.getByTestId("pdf-review-view")).toHaveAttribute("data-value", "diff");
    for (const name of ["Download", copy.actions.savePdf, copy.actions.copyPath, copy.actions.openWindow]) {
      expect(offered(name)).toBe(true);
    }
    for (const name of [
      copy.outline.open,
      copy.search.open,
      "Annotate a region",
      "Annotations 4",
      copy.actions.fullscreen,
      copy.presentation.present,
      copy.pages.next,
      copy.pageLayout.double,
      copy.actions.invert,
      copy.actions.readerView,
      copy.actions.rotate,
    ]) {
      expect(offered(name)).toBe(false);
    }
    expect(screen.queryByRole("textbox", { name: copy.pages.number })).toBeNull();
  });
});
