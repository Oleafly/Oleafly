// @vitest-environment jsdom
import type { ComponentProps } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import enPreview from "@/i18n/locales/en/preview.json" with { type: "json" };
import { lazy } from "@/lib/preloadable";
import type { CompileState } from "@/store/compile";
import { COMPILE_LOG_INTENT, PreviewModes } from "./PreviewModes";

const copy = enPreview.toolbar;
const modes = enPreview.modes;

type Errors = CompileState["errors"];
type Props = ComponentProps<typeof PreviewModes>;

function issue(kind: "error" | "warning"): Errors[number] {
  return { kind, message: `${kind} text`, file: "main.tex", line: 3 } as Errors[number];
}

function timed(result: string): string {
  return copy.resultIn.replace("{{result}}", result).replace("{{time}}", "1.2 seconds");
}

async function explained(status: HTMLElement): Promise<string | null> {
  fireEvent.mouseEnter(status.parentElement as HTMLElement);
  return (await screen.findByRole("tooltip")).textContent;
}

function renderModes(overrides: Partial<Props> = {}) {
  const props: Props = {
    mode: "pdf",
    onModeChange: vi.fn(),
    compact: false,
    status: "success",
    errors: [],
    compileTimeMs: 1234,
    ...overrides,
  };
  const view = render(<PreviewModes {...props} />);
  return { props, view, onModeChange: props.onModeChange };
}

function testIds(): (string | null)[] {
  return within(screen.getByRole("radiogroup", { name: modes.label }))
    .getAllByRole("radio")
    .map((radio) => radio.getAttribute("data-testid"));
}

describe("PreviewModes", () => {
  it("offers the live pages only where the document has them", () => {
    const { onModeChange, view } = renderModes({ live: "TeXyoN" });
    expect(testIds()).toEqual(["preview-mode-logs", "preview-mode-pdf", "preview-mode-live"]);
    fireEvent.click(screen.getByTestId("preview-mode-live"));
    expect(onModeChange).toHaveBeenCalledExactlyOnceWith("live");
    view.unmount();
    renderModes();
    expect(testIds()).toEqual(["preview-mode-logs", "preview-mode-pdf"]);
  });

  it("reports a clean build with its duration inside the Logs tab, says the time in its tooltip, and opens the logs", async () => {
    const { onModeChange } = renderModes();

    const status = screen.getByTestId("compile-status");
    expect(screen.getByTestId("preview-mode-logs")).toContainElement(status);
    expect(status).toHaveAttribute("data-severity", "ok");
    expect(status).not.toHaveAttribute("title");
    expect(await explained(status)).toBe(timed(copy.compiledSuccessfully));
    expect(status).toHaveTextContent("1.2s");
    fireEvent.click(screen.getByRole("radio", { name: `${copy.logs}, ${copy.compiledSuccessfully}` }));
    expect(onModeChange).toHaveBeenCalledExactlyOnceWith("logs");
  });

  it("starts loading the log as soon as the pointer reaches the mode switch or it takes focus", () => {
    const pointed = vi.fn(() => new Promise<{ default: () => null }>(() => {}));
    lazy(pointed, { intent: COMPILE_LOG_INTENT });
    renderModes();

    fireEvent.pointerEnter(screen.getByTestId("preview-mode-pdf"));
    expect(pointed).toHaveBeenCalledOnce();

    const focused = vi.fn(() => new Promise<{ default: () => null }>(() => {}));
    lazy(focused, { intent: COMPILE_LOG_INTENT });
    fireEvent.focus(screen.getByTestId("preview-mode-logs"));
    expect(focused).toHaveBeenCalledOnce();
  });

  it("names warnings in the Logs tab instead of counting them", async () => {
    renderModes({ errors: [issue("warning"), issue("warning")] });

    const status = screen.getByTestId("compile-status");
    expect(status).toHaveAttribute("data-severity", "warning");
    expect(await explained(status)).toBe(timed(copy.compiledWithWarnings));
    const logs = screen.getByRole("radio", { name: `${copy.logs}, ${copy.compiledWithWarnings}` });
    expect(logs.textContent).toBe(`${copy.logs}1.2s`);
  });

  it("reports errors as a failure even with a duration", async () => {
    renderModes({ errors: [issue("warning"), issue("error")] });

    const status = screen.getByTestId("compile-status");
    expect(status).toHaveAttribute("data-severity", "error");
    expect(await explained(status)).toBe(timed(copy.compiledWithErrors));
    expect(status).toHaveTextContent(copy.failed);
    expect(screen.getByRole("radio", { name: `${copy.logs}, ${copy.compiledWithErrors}` })).toContainElement(status);
  });

  it.each([
    ["clean", [], "ok", copy.compiledSuccessfully],
    ["warning", [issue("warning")], "warning", copy.compiledWithWarnings],
  ] as const)("reports a %s build with no recorded time as compiled, not failed, with the plain result as its tooltip", async (_, errors, severity, label) => {
    renderModes({ errors: [...errors], compileTimeMs: null });

    const status = screen.getByTestId("compile-status");
    expect(status).toHaveAttribute("data-severity", severity);
    expect(status.textContent).toBe("");
    expect(status.querySelector("svg")).not.toBeNull();
    expect(screen.getByRole("radio", { name: `${copy.logs}, ${label}` })).toContainElement(status);
    expect(await explained(status)).toBe(label);
  });

  it("treats an unavailable engine as an error", () => {
    renderModes({ status: "unavailable", compileTimeMs: null });
    expect(screen.getByTestId("compile-status")).toHaveAttribute("data-severity", "error");
  });

  it("holds the place of the last result with a spinner while compiling, and shows no result before the first build", () => {
    const { view } = renderModes({ status: "compiling" });
    expect(screen.queryByTestId("compile-status")).toBeNull();
    const logs = screen.getByRole("radio", { name: copy.logs });
    const placeholder = logs.querySelector(".animate-spin")?.parentElement;
    expect(placeholder).toHaveAttribute("aria-hidden", "true");
    expect(placeholder).toHaveTextContent("1.2s");
    view.unmount();

    renderModes({ status: "idle" });
    expect(screen.queryByTestId("compile-status")).toBeNull();
    expect(screen.getByRole("radio", { name: copy.logs }).textContent).toBe(copy.logs);
  });

  it("offers only Logs and PDF, in that order, and switches to the PDF from the logs", () => {
    const { props, view, onModeChange } = renderModes();
    expect(testIds()).toEqual(["preview-mode-logs", "preview-mode-pdf"]);
    expect(screen.getByRole("radio", { name: modes.pdf })).toHaveAttribute("aria-checked", "true");

    view.rerender(<PreviewModes {...props} mode="logs" />);
    expect(testIds()).toEqual(["preview-mode-logs", "preview-mode-pdf"]);
    expect(screen.getByRole("radio", { name: modes.pdf })).toHaveAttribute("aria-checked", "false");
    fireEvent.click(screen.getByRole("radio", { name: modes.pdf }));
    expect(onModeChange).toHaveBeenLastCalledWith("pdf");
  });

  it("goes back to the PDF when the checked Logs tab is clicked again", () => {
    const { onModeChange } = renderModes({ mode: "logs" });
    const logs = screen.getByTestId("preview-mode-logs");
    expect(logs).toHaveAttribute("aria-checked", "true");

    fireEvent.click(logs);
    expect(onModeChange).toHaveBeenCalledExactlyOnceWith("pdf");
  });

  it("keeps the word PDF in a compact bar, and shows Logs as an icon that is named and explained, with the result in it", async () => {
    const { props, view } = renderModes({ compact: true, errors: [issue("warning")] });

    expect(screen.getByRole("radio", { name: `${copy.logs}, ${copy.compiledWithWarnings}` }).textContent).toBe("1.2s");
    const pdf = screen.getByRole("radio", { name: modes.pdf });
    expect(pdf).not.toHaveAttribute("aria-label");
    expect(pdf.textContent).toBe(modes.pdf);
    expect(pdf.querySelector("svg")).not.toBeNull();
    expect(pdf).not.toHaveClass("w-6");

    view.rerender(<PreviewModes {...props} status="idle" errors={[]} />);
    const logs = screen.getByRole("radio", { name: copy.logs });
    expect(logs).toHaveAttribute("aria-label", copy.logs);
    expect(logs.textContent).toBe("");
    expect(logs.querySelector("svg")).not.toBeNull();
    fireEvent.mouseEnter(logs.parentElement as HTMLElement);
    await waitFor(() => expect(screen.getByRole("tooltip").textContent).toBe(copy.logs));
  });

  it("keeps the width of its widest result while a compile runs, so the toolbar beside it does not reshuffle", () => {
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      get(this: HTMLElement) {
        return (this.textContent ?? "").length * 7;
      },
    });
    try {
      const { props, view } = renderModes({ errors: [issue("warning"), issue("warning")], compileTimeMs: 12_345 });
      const frame = () => screen.getByRole("radiogroup", { name: modes.label }).parentElement as HTMLElement;
      const settled = frame().textContent?.length ?? 0;
      expect(frame().style.minWidth).toBe(`${settled * 7}px`);

      view.rerender(<PreviewModes {...props} status="compiling" errors={[]} />);
      expect(screen.queryByTestId("compile-status")).toBeNull();
      expect(frame().style.minWidth).toBe(`${settled * 7}px`);

      view.rerender(<PreviewModes {...props} status="success" errors={[]} compileTimeMs={900} />);
      expect(screen.getByTestId("compile-status")).toHaveTextContent("0.9");
      expect(frame().style.minWidth).toBe(`${settled * 7}px`);
    } finally {
      if (width) Object.defineProperty(HTMLElement.prototype, "offsetWidth", width);
    }
  });
});
