// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSettingsStore } from "@/store/settings";
import { PdfViewerSettings } from "./PdfViewerSettings";

const RETURN = '"C:/Oleafly/oleafly.exe" --goto "%f:%l"';
const viewers = vi.hoisted(() => vi.fn());
vi.mock("@/lib/pdf-viewer", async (original) => ({ ...(await original<object>()), pdfViewers: viewers }));

beforeEach(() => {
  viewers.mockResolvedValue({ viewers: [{ kind: "sumatra", installed: false }], return_command: RETURN });
  useSettingsStore.setState({ pdfViewer: "none", pdfViewerCommand: "", pdfViewerForGoToPdf: false });
});

describe("PdfViewerSettings", () => {
  it("stays small until a viewer is chosen", async () => {
    render(<PdfViewerSettings />);
    await vi.waitFor(() => expect(viewers).toHaveBeenCalled());
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByText(RETURN)).toBeNull();
  });

  it("warns when the chosen viewer isn't installed, and sets SumatraPDF up by itself", async () => {
    useSettingsStore.setState({ pdfViewer: "sumatra" });
    render(<PdfViewerSettings />);
    expect(await screen.findByRole("alert")).toHaveTextContent("can't find SumatraPDF");
    expect(screen.queryByText(RETURN)).toBeNull();
    fireEvent.click(screen.getByRole("switch"));
    expect(useSettingsStore.getState().pdfViewerForGoToPdf).toBe(true);
  });

  it("takes a command of the user's own and shows the way back", async () => {
    useSettingsStore.setState({ pdfViewer: "custom" });
    render(<PdfViewerSettings />);
    fireEvent.change(screen.getByLabelText("Command"), { target: { value: "sioyek %PDF%" } });
    expect(useSettingsStore.getState().pdfViewerCommand).toBe("sioyek %PDF%");
    expect(await screen.findByText(RETURN)).toBeInTheDocument();
  });

  it("saves the viewer that is picked and explains the default app", async () => {
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.scrollIntoView = vi.fn();
    render(<PdfViewerSettings />);
    await userEvent.click(screen.getByRole("combobox"));
    await userEvent.click(await screen.findByRole("option", { name: "The default PDF app" }));
    expect(useSettingsStore.getState().pdfViewer).toBe("system");
    expect(screen.getByText("The default app opens the PDF without going to the line.")).toBeInTheDocument();
  });

  it("copies the command for the way back", async () => {
    const user = userEvent.setup();
    useSettingsStore.setState({ pdfViewer: "okular" });
    render(<PdfViewerSettings />);
    await screen.findByText(RETURN);
    await user.click(screen.getByRole("button", { name: "Copy" }));
    await expect(navigator.clipboard.readText()).resolves.toBe(RETURN);
  });

  it("still works when the viewers can't be listed", async () => {
    viewers.mockRejectedValue(new Error("no list"));
    useSettingsStore.setState({ pdfViewer: "custom" });
    render(<PdfViewerSettings />);
    await vi.waitFor(() => expect(viewers).toHaveBeenCalled());
    expect(screen.getByLabelText("Command")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
