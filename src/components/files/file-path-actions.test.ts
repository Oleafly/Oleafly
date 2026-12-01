// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  copyFileReference: vi.fn(async () => true),
  revealProject: vi.fn(async () => {}),
  notifyError: vi.fn(),
}));

vi.mock("@/features/file-links", () => ({ copyFileReference: mocks.copyFileReference }));
vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  revealProject: mocks.revealProject,
}));
vi.mock("@/lib/toast", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  notifyError: mocks.notifyError,
}));

import { useFilesStore } from "@/store/files";
import { runFilePathShortcut } from "./file-path-actions";

const press = (init: KeyboardEventInit) => new KeyboardEvent("keydown", { cancelable: true, ...init });

describe("file path shortcuts", () => {
  beforeEach(() => {
    mocks.copyFileReference.mockReset().mockResolvedValue(true);
    mocks.revealProject.mockClear();
    mocks.notifyError.mockClear();
    useFilesStore.setState({ projectId: "project" });
  });

  it("reports a copy that failed to load, and shows nothing without an open project", async () => {
    const failure = new Error("chunk failed");
    mocks.copyFileReference.mockRejectedValueOnce(failure);
    expect(runFilePathShortcut(press({ key: "c", ctrlKey: true, altKey: true }), "main.tex")).toBe(true);
    await vi.waitFor(() => expect(mocks.notifyError).toHaveBeenCalledWith("copy file reference", failure));

    useFilesStore.setState({ projectId: null });
    expect(runFilePathShortcut(press({ key: "r", ctrlKey: true, altKey: true }), "main.tex")).toBe(true);
    expect(mocks.revealProject).not.toHaveBeenCalled();
  });

  it("copies the file's paths and shows it in the file manager when a key matches", async () => {
    const copy = press({ key: "c", ctrlKey: true, altKey: true });
    expect(runFilePathShortcut(copy, "chapters/intro.tex")).toBe(true);
    expect(copy.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(mocks.copyFileReference).toHaveBeenLastCalledWith("chapters/intro.tex", "path"));

    expect(runFilePathShortcut(press({ key: "C", ctrlKey: true, shiftKey: true, altKey: true }), "main.tex")).toBe(true);
    await vi.waitFor(() => expect(mocks.copyFileReference).toHaveBeenLastCalledWith("main.tex", "relativePath"));

    expect(runFilePathShortcut(press({ key: "r", ctrlKey: true, altKey: true }), "main.tex")).toBe(true);
    expect(mocks.revealProject).toHaveBeenCalledWith("project", "main.tex");
  });

  it("leaves a key the editor already handled, a key it doesn't bind, and a missing file alone", () => {
    const handled = press({ key: "c", ctrlKey: true, altKey: true });
    handled.preventDefault();
    expect(runFilePathShortcut(handled, "main.tex")).toBe(false);

    const other = press({ key: "x", ctrlKey: true, altKey: true });
    expect(runFilePathShortcut(other, "main.tex")).toBe(false);
    expect(other.defaultPrevented).toBe(false);

    const nothingOpen = press({ key: "c", ctrlKey: true, altKey: true });
    expect(runFilePathShortcut(nothingOpen, null)).toBe(false);
    expect(nothingOpen.defaultPrevented).toBe(false);

    const terminal = document.createElement("div");
    terminal.className = "xterm";
    const input = terminal.appendChild(document.createElement("textarea"));
    document.body.append(terminal);
    const inTerminal = press({ key: "c", ctrlKey: true, altKey: true, bubbles: true });
    let ran: boolean | null = null;
    input.addEventListener("keydown", (event) => {
      ran = runFilePathShortcut(event, "main.tex");
    });
    input.dispatchEvent(inTerminal);
    terminal.remove();
    expect(ran).toBe(false);
    expect(inTerminal.defaultPrevented).toBe(false);
    expect(mocks.copyFileReference).not.toHaveBeenCalled();
    expect(mocks.revealProject).not.toHaveBeenCalled();
  });
});
