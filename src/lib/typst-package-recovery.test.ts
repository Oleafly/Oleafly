import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchFailedTypstDownloads } from "@/lib/typst-package-recovery";
import { useCompileStore } from "@/store/compile";
import { useProjectAnalysisStore } from "@/store/project-analysis";

const FAILED = "failed to download package (error sending request for url (https://packages.typst.org/preview/cetz-0.4.2.tar.gz))";
const analysis = useProjectAnalysisStore.getState();
const compile = useCompileStore.getState();
let revision = 0;

function editorSays(...messages: string[]): void {
  const data = messages.map((message) => ({ message, severity: "error" }));
  useProjectAnalysisStore.setState({
    snapshot: { ...analysis.snapshot, diagnosticsByUri: { "file:///main.typ": { data } } },
  } as never);
}

function build(status: "success" | "error"): void {
  revision += 1;
  const lastCompileCheckpoint = { outputRevision: revision } as typeof compile.lastCompileCheckpoint;
  useCompileStore.setState(status === "success" ? { status, lastCompileCheckpoint } : { status });
}

describe("failed Typst package downloads in the editor", () => {
  const restart = vi.fn();
  let stop = () => {};

  beforeEach(() => {
    restart.mockClear();
    stop = watchFailedTypstDownloads(restart);
  });

  afterEach(() => {
    stop();
    useProjectAnalysisStore.setState(analysis);
    useCompileStore.setState(compile);
  });

  it("starts Tinymist again after a build that worked, once for the same errors", () => {
    editorSays(FAILED);
    expect(restart).not.toHaveBeenCalled();
    build("error");
    expect(restart).not.toHaveBeenCalled();
    build("success");
    build("success");
    expect(restart).toHaveBeenCalledTimes(1);
    editorSays(FAILED.replace("cetz", "codly"));
    build("success");
    expect(restart).toHaveBeenCalledTimes(2);
  });

  it("leaves it alone for other errors", () => {
    editorSays("unknown variable: cetz", "file not found (searched at figure.png)");
    build("success");
    expect(restart).not.toHaveBeenCalled();
  });
});
