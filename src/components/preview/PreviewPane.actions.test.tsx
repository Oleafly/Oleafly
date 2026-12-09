// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { useProjectAnalysisStore } from "@/store/project-analysis";
import { useSettingsStore } from "@/store/settings";
import { useTourStore } from "@/store/tours";
import enPreview from "@/i18n/locales/en/preview.json" with { type: "json" };

vi.mock("@/components/pdf/PdfViewer", async () => {
  const react = await import("react");
  const PdfViewer = react.forwardRef<unknown, { documentIdentity: string; onLoadStateChange?: (state: Record<string, unknown>) => void }>(
    (props, ref) => {
      react.useImperativeHandle(ref, () => ({ getFitScale: () => 1.5, gotoPage: vi.fn() }), []);
      const latest = react.useRef(props);
      latest.current = props;
      react.useEffect(() => {
        latest.current.onLoadStateChange?.({ status: "ready", documentIdentity: props.documentIdentity });
      }, [props.documentIdentity]);
      return <div data-testid="mock-pdf-viewer" />;
    },
  );
  return { PdfViewer };
});
vi.mock("@/components/editor/LogPane", () => ({ LogPane: () => <div data-testid="mock-log-pane" /> }));
vi.mock("@/components/ui/toolbar-overflow", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAvailableWidth: () => ({ containerRef: () => {}, availableWidth: Number.POSITIVE_INFINITY }),
}));

import { COMPILE_CHECKPOINT_VERSION, fingerprintCompileOutput } from "@/lib/compile-checkpoint";
import { PreviewPane } from "./PreviewPane";

const PROJECT = "pane-host-fixture";

beforeEach(() => {
  useProjectAnalysisStore.getState().activateProject({ projectId: PROJECT, projectRevision: 2, languageServiceGeneration: 0 });
  useFilesStore.setState({ projectId: PROJECT, projectName: "Pane", projectKind: "", mainDoc: "main.tex", engineLoaded: true } as never);
  const bytes = new Uint8Array([1, 2, 3]);
  useCompileStore.setState({
    status: "success",
    errors: [],
    pdfBytes: bytes,
    lastCompileCheckpoint: {
      version: COMPILE_CHECKPOINT_VERSION,
      projectId: PROJECT,
      mainDocument: "main.tex",
      projectRevision: 2,
      requestGeneration: 1,
      outputKind: "standard",
      producerId: "test",
      outputRevision: 1,
      outputId: fingerprintCompileOutput(bytes),
      completedAt: 1,
    },
  } as never);
  useTourStore.setState({ activeTourId: null });
  useSettingsStore.setState({ viewMode: "split" });
});

describe("PreviewPane host", () => {
  it("shows the PDF during the workspace tour and returns to the logs afterwards", async () => {
    render(<PreviewPane />);
    await screen.findByTestId("mock-pdf-viewer");
    fireEvent.click(screen.getByRole("button", { name: enPreview.toolbar.showLogs }));
    expect(await screen.findByTestId("mock-log-pane")).toBeInTheDocument();

    act(() => useTourStore.setState({ activeTourId: "workspace" }));
    expect(screen.queryByTestId("mock-log-pane")).toBeNull();

    act(() => useTourStore.setState({ activeTourId: null }));
    expect(screen.getByTestId("mock-log-pane")).toBeInTheDocument();
  });
});
