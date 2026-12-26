// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en/editor.json" with { type: "json" };
import type { CompileError, LogDiagnostic } from "@oleafly/backend-port";

vi.mock("@/features/synctex", () => ({ openFileAndGotoLine: vi.fn() }));

import { LogPane } from "./LogPane";
import { renderInPreviewWindow } from "@/components/preview/preview-test-host";
import type { PreviewWorkspace } from "@/store/preview-workspace";

const log = en.log;

function error(overrides: Partial<CompileError>): CompileError {
  return { line: null, file: null, message: "Problem", kind: "error", explanation: null, ...overrides };
}

function pane(
  overrides: Partial<{ log: string; errors: CompileError[]; diagnostics: LogDiagnostic[] | null; status: string; mainDoc: string }>,
  onOpenLocation = vi.fn(),
) {
  const view = renderInPreviewWindow(<LogPane />, { status: "error", mainDoc: "main.tex", ...overrides } as Partial<PreviewWorkspace>);
  view.host.send.mockImplementation((command: { action: string; file?: string | null; line?: number; column?: number }) => {
    if (command.action !== "source-location") return;
    if (command.column === undefined) onOpenLocation(command.file, command.line);
    else onOpenLocation(command.file, command.line, command.column);
  });
  return onOpenLocation;
}

let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  writeText = vi.fn(async (_text: string) => {});
  Object.assign(navigator, { clipboard: { writeText } });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("error card locations", () => {
  it.each([
    [{ file: "chapters/a.tex" }, "chapters/a.tex"],
    [{ line: 7 }, log.locationLine.replace("{{line}}", "7")],
    [{ line: 7, column: 3 }, log.locationLineColumn.replace("{{line}}", "7").replace("{{column}}", "3")],
  ])("describes %o", async (where, expected) => {
    pane({ errors: [error(where)] });
    expect(await screen.findByText(expected)).toBeInTheDocument();
  });

  it("shows no location line when the error has none", () => {
    pane({ errors: [error({ message: "Somewhere" })] });
    const title = screen.getByText("Somewhere");
    expect(title.nextElementSibling).toBeNull();
    expect(screen.queryByRole("button", { name: log.goToLocation })).not.toBeInTheDocument();
  });

  it("opens the exact column when the error has one", () => {
    const open = pane({ errors: [error({ file: "main.tex", line: 4, column: 9 })] });
    fireEvent.click(screen.getByRole("button", { name: log.goToLocation }));
    expect(open).toHaveBeenCalledWith("main.tex", 4, 9);
  });
});

describe("error excerpts", () => {
  const MISSING = "Missing character: There is no λ (U+03BB) in font [lmmono8-regular]:.";
  const UNDEFINED = "Undefined control sequence.";
  const missingEntry = (line: number) =>
    [`! ${MISSING}`, "\\leavevmode ->\\unhbox ", "                  \\voidb@x ", `l.${line} \\end{verbatim}`].join("\n");
  const excerptAt = (line: number, column: number) =>
    screen
      .getByText(
        log.locationFileLineColumn
          .replace("{{file}}", "main.tex")
          .replace("{{line}}", String(line))
          .replace("{{column}}", String(column)),
      )
      .closest(".rounded-lg")
      ?.querySelector("pre")?.textContent;

  it("quotes each card's own log entry when two errors share a message", () => {
    pane({
      log: ["(./main.tex", missingEntry(63), "", missingEntry(101), ")"].join("\n"),
      errors: [63, 101].map((line) =>
        error({ message: MISSING, file: "main.tex", line, column: 14, log_excerpt: missingEntry(line) }),
      ),
    });
    expect(excerptAt(63, 14)).toContain("l.63");
    expect(excerptAt(63, 14)).not.toContain("l.101");
    expect(excerptAt(101, 14)).toContain("l.101");
    expect(excerptAt(101, 14)).not.toContain("l.63");
  });

  it("counts one error per log entry and hides the rows its cards already show", async () => {
    const entries = [
      [15, 107, "\\qty"],
      [15, 118, "\\metre"],
      [15, 124, "\\per"],
      [15, 128, "\\second"],
      [17, 19, "\\textti"],
      [21, 1, "\\staion"],
      [21, 46, "\\foot"],
      [37, 1, "\\pdftexbanner"],
    ] as const;
    const readPoint = (line: number, command: string) => `l.${line} ...${command}`;
    pane({
      errors: entries.map(([line, column, command]) =>
        error({ message: UNDEFINED, file: "main.tex", line, column, log_excerpt: `! ${UNDEFINED}\n${readPoint(line, command)}` }),
      ),
      diagnostics: entries.map(
        ([line, , command]): LogDiagnostic => ({
          severity: "error",
          category: "error",
          file: "main.tex",
          line,
          message: UNDEFINED,
          errorContext: readPoint(line, command),
        }),
      ),
    });
    expect(await screen.findByTestId("compile-log-summary")).toHaveTextContent(
      log.summaryErrors_other.replace("{{count}}", "8"),
    );
    expect(screen.getAllByText(UNDEFINED)).toHaveLength(entries.length);
    for (const [line, column, command] of entries) expect(excerptAt(line, column)).toContain(readPoint(line, command));
  });

  it("quotes nothing for a card without its own excerpt, even when the log has its message", () => {
    pane({
      log: ["(./main.tex", `! ${UNDEFINED}`, "l.12 \\foo", ")"].join("\n"),
      errors: [error({ message: UNDEFINED })],
    });
    const title = screen.getByText(UNDEFINED);
    expect(title.closest(".rounded-lg")?.querySelector("pre")).toBeNull();
    expect(screen.queryByRole("button", { name: /Undefined control sequence/u, expanded: true })).toBeNull();
  });

  it("folds a card's excerpt away on request", () => {
    pane({ errors: [error({ message: UNDEFINED, log_excerpt: `! ${UNDEFINED}\nl.12 \\foo` })] });
    const toggle = screen.getByRole("button", { name: /Undefined control sequence/u, expanded: true });
    expect(toggle.closest(".rounded-lg")?.querySelector("pre")?.textContent).toContain("l.12 \\foo");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle.closest(".rounded-lg")?.querySelector("pre")).toBeNull();
  });

  it("copies the error with its source details and hints", async () => {
    pane({
      errors: [
        error({
          message: "Unknown variable",
          file: "main.typ",
          line: 3,
          source_line: "#let x = y",
          column: 9,
          hints: ["Define y first"],
        }),
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: log.copyError }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const copied = writeText.mock.calls[0][0] as string;
    expect(copied).toContain("Unknown variable");
    expect(copied).toContain(`${log.hint}: Define y first`);
  });
});

describe("a message over several lines", () => {
  const panic = error({
    file: "main.typ",
    line: 48,
    column: 5,
    message: 'panicked with: reading is not a number, (\n  site: "Ridge Lane",\n  reading: "7,4",\n)',
    trace: [{ label: "while calling `map`", file: "main.typ", line: 95, column: 15 }],
  });
  const at = (line: number, column: number) =>
    log.locationFileLineColumn.replace("{{file}}", "main.typ").replace("{{line}}", String(line)).replace("{{column}}", String(column));

  it("titles the card with the first line, shows the rest and links each call", () => {
    const open = pane({ errors: [panic] });
    expect(screen.getByText("panicked with: reading is not a number, (")).toBeInTheDocument();
    expect(screen.getByText(/site: "Ridge Lane"/u)).toBeInTheDocument();
    expect(screen.getByText(at(48, 5))).toBeInTheDocument();
    expect(screen.getByText("while calling `map`")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: at(95, 15) }));
    expect(open).toHaveBeenCalledWith("main.typ", 95, 15);
  });

  it("copies every line of the message and the call", async () => {
    pane({ errors: [panic] });
    fireEvent.click(screen.getByRole("button", { name: log.copyError }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const copied = writeText.mock.calls[0][0] as string;
    expect(copied).toContain('reading: "7,4",\n)');
    expect(copied).toContain(`while calling \`map\` ${at(95, 15)}`);
  });

  it("folds a long message until the card is opened", () => {
    const fields = Array.from({ length: 12 }, (_, index) => `  field-${index}: ${index},`);
    pane({ errors: [error({ message: ["panicked with: (", ...fields, ")"].join("\n") })] });
    const toggle = screen.getByRole("button", { name: /panicked with: \(/u, expanded: false });
    expect(screen.queryByText(/field-3/u)).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.getByText(/field-3/u)).toBeInTheDocument();
  });
});

describe("raw log colouring", () => {
  it("marks registers, runaway warnings, files, commands and braces", () => {
    pane({
      log: ["(./main.tex", "\\count@=\\count266", "Runaway argument?", "\\begin {document} (./intro.tex)", ")"].join("\n"),
    });
    const raw = screen.getByText(log.rawLogs).closest(".rounded-lg") as HTMLElement;
    expect(raw.querySelector(".text-muted-foreground\\/40")?.textContent).toBe("\\count@=\\count266");
    expect(raw.querySelector(".text-red-400")?.textContent).toBe("Runaway argument?");
    expect([...raw.querySelectorAll(".text-primary")].map((node) => node.textContent)).toContain("(./intro.tex)");
    expect([...raw.querySelectorAll(".text-fuchsia-500")].map((node) => node.textContent)).toEqual(["{", "}"]);
  });
});

describe("structured diagnostics", () => {
  const diagnostic = (overrides: Partial<LogDiagnostic>): LogDiagnostic => ({
    severity: "warning",
    category: "package-warning",
    file: null,
    line: null,
    message: "Something to note",
    ...overrides,
  });

  it("links a located diagnostic and labels partial locations", () => {
    const open = pane({
      diagnostics: [
        diagnostic({ message: "With both", file: "a.tex", line: 2 }),
        diagnostic({ message: "File only", file: "b.tex" }),
        diagnostic({ message: "Line only", line: 8 }),
        diagnostic({ message: "Nowhere" }),
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "a.tex:2" }));
    expect(open).toHaveBeenCalledWith("a.tex", 2);
    expect(screen.getByText("b.tex")).toBeInTheDocument();
    expect(screen.getByText(log.locationLine.replace("{{line}}", "8"))).toBeInTheDocument();
    expect(screen.getByText("Nowhere").nextElementSibling).toBeNull();
  });

  it("folds typesetting and info notes into groups that open on click", () => {
    pane({
      diagnostics: [
        diagnostic({ severity: "typesetting", category: "overfull-box", message: "Overfull box" }),
        diagnostic({ severity: "info", category: "info", message: "Font note" }),
      ],
    });
    expect(screen.queryByText("Overfull box")).not.toBeInTheDocument();
    const group = screen.getByRole("button", { name: new RegExp(log.typesetting, "u") });
    fireEvent.click(group);
    expect(group).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Overfull box")).toBeInTheDocument();
    fireEvent.click(group);
    expect(screen.queryByText("Overfull box")).not.toBeInTheDocument();
  });

  it("copies a typesetting card like an error card", async () => {
    pane({
      diagnostics: [
        diagnostic({
          severity: "typesetting",
          category: "overfull-box",
          message: "Overfull \\hbox (12.3pt too wide) in paragraph",
          file: "main.tex",
          line: 42,
          errorContext: "[]\\OT1/cmr/m/n/10 A long line",
        }),
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: new RegExp(log.typesetting, "u") }));
    fireEvent.click(screen.getByRole("button", { name: log.copyError }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(writeText.mock.calls[0][0]).toBe(
      "Overfull \\hbox (12.3pt too wide) in paragraph\nmain.tex:42\n[]\\OT1/cmr/m/n/10 A long line",
    );
  });

  it("hides diagnostics that repeat an error card, after normalising the message", () => {
    pane({
      errors: [
        error({ message: "Package foo Error: Bad option.", line: 3 }),
        error({ message: "Undefined reference x", kind: "warning", line: null }),
      ],
      diagnostics: [
        diagnostic({ severity: "error", category: "error", message: "Package foo: Bad option", line: 3 }),
        diagnostic({ category: "undefined-reference", message: "Undefined reference x", line: 9 }),
        diagnostic({ message: "LaTeX Error: Separate.", line: 1 }),
      ],
    });
    expect(screen.getAllByText(/Bad option/u)).toHaveLength(1);
    expect(screen.getAllByText("Undefined reference x")).toHaveLength(1);
    expect(screen.getByText("LaTeX Error: Separate.")).toBeInTheDocument();
  });

  it("folds Tectonic's doubled error marker and LaTeX warnings into their cards", () => {
    pane({
      errors: [
        error({ message: "! LaTeX Error: File `nosuch.sty' not found..", line: 2 }),
        error({ message: "LaTeX Warning: `h' float specifier changed to `ht'.", kind: "warning", line: 7 }),
        error({ message: "LaTeX Warning: Float too large for page by 325.69266pt on input line 13.", kind: "warning", line: 10 }),
      ],
      diagnostics: [
        diagnostic({ severity: "error", category: "error", message: "! LaTeX: File `nosuch.sty' not found..\n\\@missingfileerror", line: 2 }),
        diagnostic({ message: "LaTeX: `h' float specifier changed to `ht'.", line: 7 }),
        diagnostic({ message: "LaTeX: Float too large for page by 325.69266pt.", line: 10 }),
        diagnostic({ message: "LaTeX: `h' float specifier changed to `ht'.", line: 22 }),
      ],
    });
    expect(screen.getAllByText(/nosuch\.sty/u)).toHaveLength(1);
    expect(screen.getAllByText(/Float too large/u)).toHaveLength(1);
    expect(screen.getAllByText(/float specifier changed/u)).toHaveLength(2);
  });

  it("does not parse a Typst log or a log that is still being written", () => {
    pane({ log: "! Undefined control sequence.\nl.1 \\x", mainDoc: "main.typ" });
    expect(screen.queryByText(/^Undefined control sequence/u)).not.toBeInTheDocument();
  });
});

describe("empty and compiling states", () => {
  it("explains where the output will appear", () => {
    pane({ status: "idle" });
    expect(screen.getByText(log.empty)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: log.scrollToTop })).not.toBeInTheDocument();
  });

  it("says a clean compile with an empty log finished, with its time", () => {
    renderInPreviewWindow(<LogPane />, { status: "success", mainDoc: "main.md", compileTimeMs: 1730 });
    expect(screen.getByText(log.compiledIn.replace("{{seconds}}", "1.7"))).toBeInTheDocument();
    expect(screen.queryByText(log.empty)).not.toBeInTheDocument();
  });

  it("leaves the time out when the compile did not report one", () => {
    pane({ status: "success" });
    expect(screen.getByText(log.compiledClean)).toBeInTheDocument();
  });

  it("keeps the cleared text after the log was cleared", () => {
    renderInPreviewWindow(<LogPane />, { status: "success", mainDoc: "main.md", compileTimeMs: 1730, logCleared: true });
    expect(screen.getByText(log.clearedTitle)).toBeInTheDocument();
    expect(screen.queryByText(/Compiled/u)).not.toBeInTheDocument();
  });

  it("holds the summary back while compiling", () => {
    pane({ status: "compiling", log: "! Bad.\nl.1 x", errors: [error({ message: "Bad." })] });
    expect(screen.getByText("Bad.")).toBeInTheDocument();
    expect(screen.queryByText(/1 error/u)).not.toBeInTheDocument();
  });
});

describe("scrolling the log", () => {
  it("animates to the top and back to the bottom", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    pane({ log: "line\n".repeat(50) });
    const box = screen.getByTestId("compile-log-scroll");
    Object.defineProperty(box, "scrollHeight", { configurable: true, value: 1000 });
    Object.defineProperty(box, "clientHeight", { configurable: true, value: 200 });
    box.scrollTop = 800;

    const runFrames = (time: number) => {
      now = time;
      for (const frame of frames.splice(0)) frame(time);
    };
    runFrames(0);

    fireEvent.click(screen.getByRole("button", { name: log.scrollToTop }));
    runFrames(350);
    expect(box.scrollTop).toBeGreaterThan(0);
    expect(box.scrollTop).toBeLessThan(800);
    runFrames(700);
    expect(box.scrollTop).toBe(0);

    fireEvent.click(screen.getByRole("button", { name: log.scrollToBottom }));
    runFrames(1400);
    expect(box.scrollTop).toBe(800);
    vi.restoreAllMocks();
  });

  it("stops following the tail once the reader scrolls up", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    const { update } = renderInPreviewWindow(<LogPane />, { log: "a", status: "compiling", mainDoc: "main.tex" });
    const box = screen.getByTestId("compile-log-scroll");
    Object.defineProperty(box, "scrollHeight", { configurable: true, value: 1000 });
    Object.defineProperty(box, "clientHeight", { configurable: true, value: 200 });
    act(() => {
      for (const frame of frames.splice(0)) frame(0);
    });
    expect(box.scrollTop).toBe(800);

    box.scrollTop = 100;
    fireEvent.scroll(box);
    update({ log: "a\nb" });
    act(() => {
      for (const frame of frames.splice(0)) frame(0);
    });
    expect(box.scrollTop).toBe(100);
    vi.restoreAllMocks();
  });
});
