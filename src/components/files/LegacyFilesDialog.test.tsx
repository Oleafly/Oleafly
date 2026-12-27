// @vitest-environment jsdom
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import shell from "@/i18n/locales/en/shell.json";

const mocks = vi.hoisted(() => ({ scan: vi.fn(), preview: vi.fn(), convert: vi.fn() }));
vi.mock("@/lib/legacy-files", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/legacy-files")>()),
  scanLegacyFiles: mocks.scan,
  previewLegacyFile: mocks.preview,
  convertLegacyFiles: mocks.convert,
}));

import { useFilesStore } from "@/store/files";
import { useLegacyFilesStore } from "@/store/legacy-files";
import { useToastStore } from "@/store/toast";
import { LegacyFilesDialog } from "./LegacyFilesDialog";

const text = shell.legacyFiles;
const CHOICES = ["windows-1252", "macintosh", "ISO-8859-2"];
const FILES = [
  { path: "kapitel.tex", encoding: "windows-1252", sample: ["Straße"] },
  { path: "main.tex", encoding: "windows-1252", sample: ["Größe"] },
  { path: "polski.tex", encoding: "ISO-8859-2", sample: ["Łódź"] },
];
const openFile = vi.fn(async () => undefined);

function show() {
  useLegacyFilesStore.getState().open({ projectId: "p", path: "kapitel.tex" });
  render(<LegacyFilesDialog />);
}

async function pick(group: HTMLElement, name: string) {
  await userEvent.click(within(group).getByRole("combobox", { name: text.encoding }));
  await userEvent.click(await screen.findByRole("option", { name }));
}

beforeEach(() => {
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.scrollIntoView = vi.fn();
  useLegacyFilesStore.getState().close();
  useToastStore.setState({ toasts: [] });
  useFilesStore.setState({ projectId: "p", openFile } as never);
  openFile.mockClear();
  mocks.scan.mockReset().mockResolvedValue({ files: FILES, choices: CHOICES });
  mocks.preview.mockReset().mockResolvedValue(["Straﬂe"]);
  mocks.convert.mockReset().mockResolvedValue({ converted: ["kapitel.tex", "main.tex", "polski.tex"], declared: [], failed: [], originals: "x" });
});

describe("LegacyFilesDialog", () => {
  it("shows nothing until a file needs it", () => {
    render(<LegacyFilesDialog />);
    expect(screen.queryByTestId("legacy-files-dialog")).toBeNull();
  });

  it("groups files by encoding, converts them all and opens the file", async () => {
    show();
    const groups = await screen.findAllByTestId("legacy-group");
    expect(groups).toHaveLength(2);
    expect(groups[0]).toHaveTextContent("kapitel.tex, main.tex");
    expect(groups[0]).toHaveTextContent("Straße");
    expect(groups[1]).toHaveTextContent("Łódź");
    await userEvent.click(screen.getByTestId("legacy-convert"));
    expect(mocks.convert).toHaveBeenCalledWith("p", [
      { path: "kapitel.tex", encoding: "windows-1252" },
      { path: "main.tex", encoding: "windows-1252" },
      { path: "polski.tex", encoding: "ISO-8859-2" },
    ]);
    await waitFor(() => expect(openFile).toHaveBeenCalledWith("kapitel.tex"));
    expect(screen.queryByTestId("legacy-files-dialog")).toBeNull();
    expect(useToastStore.getState().toasts[0]?.message).toBe("Converted 3 files to UTF-8");
  });

  it("previews another encoding and uses it", async () => {
    show();
    const [group] = await screen.findAllByTestId("legacy-group");
    await pick(group, text.names.mac);
    expect(mocks.preview).toHaveBeenCalledWith("p", "kapitel.tex", "macintosh");
    expect(await within(group).findByText("Straﬂe")).toBeInTheDocument();
    await userEvent.click(screen.getByTestId("legacy-convert"));
    expect(mocks.convert.mock.calls[0][1][0]).toEqual({ path: "kapitel.tex", encoding: "macintosh" });
  });

  it("doesn't convert with an encoding that can't read the file", async () => {
    mocks.preview.mockResolvedValue(null);
    show();
    const [group] = await screen.findAllByTestId("legacy-group");
    await pick(group, text.names.mac);
    expect(await screen.findByText(text.doesNotFit)).toBeInTheDocument();
    expect(screen.getByTestId("legacy-convert")).toBeDisabled();
  });

  it("stays open and says which file failed", async () => {
    mocks.convert.mockResolvedValue({
      converted: ["main.tex"],
      declared: [],
      failed: [{ path: "kapitel.tex", message: "disk is full" }],
      originals: null,
    });
    show();
    await userEvent.click(await screen.findByTestId("legacy-convert"));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("kapitel.tex"));
    expect(openFile).not.toHaveBeenCalled();
    expect(mocks.scan).toHaveBeenCalledTimes(2);
  });

  it("says when the file isn't text and when it can't be read", async () => {
    mocks.scan.mockResolvedValueOnce({ files: [], choices: CHOICES });
    show();
    expect(await screen.findByText(text.notText)).toBeInTheDocument();
    expect(screen.getByTestId("legacy-convert")).toBeDisabled();
  });

  it("says when the project can't be searched or the files can't be converted", async () => {
    mocks.scan.mockRejectedValueOnce(new Error("no access"));
    const view = render(<LegacyFilesDialog />);
    act(() => useLegacyFilesStore.getState().open({ projectId: "p", path: "kapitel.tex" }));
    expect(await screen.findByText(/no access/u)).toBeInTheDocument();
    view.unmount();
    mocks.convert.mockRejectedValueOnce(new Error("disk full"));
    show();
    await screen.findAllByTestId("legacy-group");
    await userEvent.click(screen.getByRole("button", { name: /^Convert/u }));
    expect(await screen.findByText(/disk full/u)).toBeInTheDocument();
    expect(openFile).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /^Convert/u })).toBeEnabled();
  });

  it("names a few files of a large group and counts the rest", async () => {
    const files = Array.from({ length: 20 }, (_, index) => ({ path: `part${index}.tex`, encoding: "windows-1252", sample: [] }));
    mocks.scan.mockResolvedValue({ files, choices: CHOICES });
    show();
    const group = await screen.findByTestId("legacy-group");
    expect(group).toHaveTextContent("part0.tex");
    expect(group).not.toHaveTextContent("part19.tex");
    expect(group).toHaveTextContent(/\d+ more/u);
  });
});
