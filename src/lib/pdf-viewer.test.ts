// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { useToastStore } from "@/store/toast";
import { externalViewerChosen, externalViewerName, goToPdfUsesExternalViewer, openPdfElsewhere } from "./pdf-viewer";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", async (original) => ({ ...(await original<object>()), invoke }));

beforeEach(() => {
  invoke.mockReset().mockResolvedValue(undefined);
  useToastStore.getState().reset();
  useFilesStore.setState({ projectId: "p" });
  useSettingsStore.setState({ pdfViewer: "none", pdfViewerCommand: "", pdfViewerForGoToPdf: false });
});

describe("another PDF viewer", () => {
  it("takes over Go to PDF only when a viewer is chosen and the user asked for it", () => {
    expect(goToPdfUsesExternalViewer()).toBe(false);
    useSettingsStore.setState({ pdfViewerForGoToPdf: true });
    expect(goToPdfUsesExternalViewer()).toBe(false);
    useSettingsStore.setState({ pdfViewer: "okular" });
    expect(goToPdfUsesExternalViewer()).toBe(true);
  });

  it("opens the chosen viewer at the line, or the default app when none is chosen", async () => {
    const place = { file: "main.tex", line: 4 };
    await openPdfElsewhere("main.tex", place);
    expect(invoke.mock.lastCall?.[1]).toMatchObject({ viewer: { kind: "system" }, place });
    useSettingsStore.setState({ pdfViewer: "custom", pdfViewerCommand: "view %PDF%" });
    await openPdfElsewhere("main.tex", null);
    expect(invoke).toHaveBeenLastCalledWith("open_in_pdf_viewer", {
      projectId: "p",
      mainDoc: "main.tex",
      viewer: { kind: "custom", command: "view %PDF%" },
      place: null,
    });
  });

  it("says why the viewer did not open", async () => {
    invoke.mockRejectedValue('@oleafly/error:{"code":"pdf_viewer.missing","params":{"viewer":"Okular"},"detail":null}');
    await openPdfElsewhere("main.tex", null);
    expect(JSON.stringify(useToastStore.getState())).toContain("can't find Okular");
  });

  it("has a name for every viewer", () => {
    expect(externalViewerChosen()).toBe(false);
    useSettingsStore.setState({ pdfViewer: "skim" });
    expect(externalViewerChosen()).toBe(true);
    expect(externalViewerName("skim")).toBe("Skim");
    expect(externalViewerName("custom")).toBe("another viewer");
  });

  it("says so when the viewer can't be opened, and does nothing without a project", async () => {
    invoke.mockRejectedValueOnce(new Error("no viewer"));
    await openPdfElsewhere("main.tex", null);
    expect(useToastStore.getState().toasts[0].message).toBe("Could not open the PDF in the other viewer.");
    invoke.mockClear();
    useFilesStore.setState({ projectId: null });
    await openPdfElsewhere("main.tex", null);
    expect(invoke).not.toHaveBeenCalledWith("open_in_pdf_viewer", expect.anything());
  });
});
