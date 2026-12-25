// @vitest-environment jsdom
import { useRef, useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { PdfRotation } from "@/components/pdf/PdfViewer";
import { usePdfKeyboardShortcuts } from "./use-pdf-keyboard-shortcuts";

const ROOT = "pdf-root";
const SEARCH_LABEL = "Search the PDF";
const PAGE_LABEL = "Page";
const STATE = "pdf-state";
const PAGE = "pdf-page";

interface Snapshot {
  searchOpen: boolean;
  searchInput: string;
  outlineOpen: boolean;
  rotation: PdfRotation;
}

function Harness({
  enabled = true,
  pageHidden = false,
  showPage,
  initialSearchOpen = false,
  initialOutlineOpen = false,
}: Readonly<{
  enabled?: boolean;
  pageHidden?: boolean;
  showPage?: () => void;
  initialSearchOpen?: boolean;
  initialOutlineOpen?: boolean;
}>) {
  const rootRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [searchOpen, setSearchOpen] = useState(initialSearchOpen);
  const [searchInput, setSearchInput] = useState(initialSearchOpen ? "query" : "");
  const [outlineOpen, setOutlineOpen] = useState(initialOutlineOpen);
  const [rotation, setRotation] = useState<PdfRotation>(0);
  usePdfKeyboardShortcuts({
    rootRef,
    enabled,
    pageHidden,
    showPage,
    searchOpen,
    outlineOpen,
    searchInputRef,
    setSearchOpen,
    setSearchInput,
    setOutlineOpen,
    setRotation,
  });
  const snapshot: Snapshot = { searchOpen, searchInput, outlineOpen, rotation };
  return (
    <div ref={rootRef} tabIndex={-1} data-testid={ROOT}>
      <input ref={searchInputRef} aria-label={SEARCH_LABEL} />
      <input aria-label={PAGE_LABEL} />
      <div data-testid={PAGE} />
      <output data-testid={STATE}>{JSON.stringify(snapshot)}</output>
    </div>
  );
}

function snapshot(): Snapshot {
  return JSON.parse(screen.getByTestId(STATE).textContent ?? "{}") as Snapshot;
}

function press(key: string, init: Partial<KeyboardEventInit> = {}, target?: HTMLElement) {
  return fireEvent.keyDown(target ?? screen.getByTestId(ROOT), { key, ...init });
}

describe("usePdfKeyboardShortcuts", () => {
  it("leaves a hidden page alone, except Find, which shows the page first when it can", () => {
    const showPage = vi.fn();
    const { unmount } = render(<Harness pageHidden showPage={showPage} initialSearchOpen initialOutlineOpen />);
    press("Escape");
    expect(press("r", { ctrlKey: true, shiftKey: true })).toBe(true);
    expect(snapshot()).toMatchObject({ searchOpen: true, outlineOpen: true, rotation: 0 });
    expect(press("f", { ctrlKey: true })).toBe(false);
    expect(showPage).toHaveBeenCalledOnce();
    unmount();
    render(<Harness pageHidden />);
    expect(press("f", { ctrlKey: true })).toBe(true);
    expect(snapshot().searchOpen).toBe(false);
  });

  it("opens search on Mod+F and focuses its field", async () => {
    render(<Harness />);
    const event = press("f", { ctrlKey: true });
    expect(event).toBe(false);
    expect(snapshot().searchOpen).toBe(true);
    await waitFor(() => expect(screen.getByLabelText(SEARCH_LABEL)).toHaveFocus());
  });

  it("leaves Mod+Shift+F and Mod+Alt+F to the app's own search", () => {
    render(<Harness />);
    expect(press("f", { ctrlKey: true, shiftKey: true })).toBe(true);
    expect(press("f", { metaKey: true, altKey: true })).toBe(true);
    expect(snapshot().searchOpen).toBe(false);
  });

  it("closes search first and the outline second on Escape", () => {
    render(<Harness initialSearchOpen initialOutlineOpen />);
    press("Escape");
    expect(snapshot()).toMatchObject({ searchOpen: false, searchInput: "", outlineOpen: true });
    press("Escape");
    expect(snapshot().outlineOpen).toBe(false);
  });

  it("rotates with Mod+Shift+R and leaves the zoom keys to the app", () => {
    render(<Harness />);
    expect(press("=", { metaKey: true })).toBe(true);
    expect(press("-", { ctrlKey: true })).toBe(true);
    expect(press("0", { metaKey: true })).toBe(true);

    press("R", { metaKey: true, shiftKey: true });
    press("r", { ctrlKey: true, shiftKey: true });
    expect(snapshot().rotation).toBe(180);
    for (let turn = 0; turn < 2; turn += 1) press("r", { ctrlKey: true, shiftKey: true });
    expect(snapshot().rotation).toBe(0);
  });

  it("answers the same keys on a keyboard layout of another script", () => {
    render(<Harness />);
    press("ق", { code: "KeyR", ctrlKey: true, shiftKey: true });
    expect(snapshot().rotation).toBe(90);
    expect(press("ب", { code: "KeyF", ctrlKey: true })).toBe(false);
    expect(snapshot().searchOpen).toBe(true);
  });

  it("ignores rotation typed into a field", () => {
    render(<Harness />);
    const field = screen.getByLabelText(PAGE_LABEL);
    press("r", { metaKey: true, shiftKey: true }, field);
    expect(snapshot().rotation).toBe(0);

    press("Escape", {}, field);
    press("f", { metaKey: true }, field);
    expect(snapshot().searchOpen).toBe(true);
  });

  it("leaves search open when something inside the preview already handled Escape", () => {
    render(<Harness initialSearchOpen />);
    const box = document.createElement("textarea");
    box.addEventListener("keydown", (event) => event.preventDefault());
    screen.getByTestId(PAGE).append(box);
    press("Escape", {}, box);
    expect(snapshot()).toMatchObject({ searchOpen: true, searchInput: "query" });
  });

  it("leaves Mod+F typed in a comment box to the box", () => {
    render(<Harness />);
    const box = document.createElement("textarea");
    screen.getByTestId(PAGE).append(box);
    expect(press("f", { metaKey: true }, box)).toBe(true);
    expect(snapshot().searchOpen).toBe(false);
  });

  it("keeps keyboard focus in the preview when a re-render removes the focused page text", async () => {
    render(<Harness />);
    const text = document.createElement("div");
    text.tabIndex = -1;
    screen.getByTestId(PAGE).append(text);
    act(() => text.focus());
    expect(text).toHaveFocus();

    act(() => text.remove());
    await waitFor(() => expect(screen.getByTestId(ROOT)).toHaveFocus());
  });

  it("lets focus leave for good once the user clicks outside the preview", async () => {
    render(<Harness />);
    const outside = document.createElement("button");
    document.body.append(outside);
    const text = document.createElement("div");
    text.tabIndex = -1;
    screen.getByTestId(PAGE).append(text);
    act(() => text.focus());

    fireEvent.pointerDown(outside);
    act(() => {
      text.blur();
      text.remove();
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByTestId(ROOT)).not.toHaveFocus();
    outside.remove();
  });

  it("does nothing while disabled and resumes once enabled", () => {
    const { rerender } = render(<Harness enabled={false} />);
    press("f", { ctrlKey: true });
    expect(snapshot().searchOpen).toBe(false);

    rerender(<Harness enabled />);
    act(() => {
      press("f", { ctrlKey: true });
    });
    expect(snapshot().searchOpen).toBe(true);
  });
});
