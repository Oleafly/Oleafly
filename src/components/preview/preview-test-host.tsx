import { act, render } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { vi } from "vitest";
import { LATEX_ENGINE } from "@/lib/document-engine";
import { previewWorkspaceOf } from "@/lib/preview-workspace-payload";
import { type PreviewWorkspace, usePreviewWorkspace } from "@/store/preview-workspace";
import { type PreviewHost, PreviewHostContext } from "./preview-host";

export function windowWorkspace(patch: Partial<PreviewWorkspace> = {}): PreviewWorkspace {
  const projectId = patch.projectId ?? "p";
  const workspace = previewWorkspaceOf(
    { projectId, engine: LATEX_ENGINE, status: "idle", log: "", errors: [], ...patch },
    projectId,
  );
  if (!workspace) throw new Error("the test workspace is incomplete");
  return workspace;
}

export function renderInPreviewWindow(ui: ReactElement, patch: Partial<PreviewWorkspace> = {}) {
  const host = { window: true, send: vi.fn(), ask: vi.fn(async () => null) } satisfies PreviewHost;
  usePreviewWorkspace.setState({ snapshot: windowWorkspace(patch) });
  const wrap = (node: ReactNode) => <PreviewHostContext.Provider value={host}>{node}</PreviewHostContext.Provider>;
  const result = render(wrap(ui));
  return {
    ...result,
    host,
    rerender: (next: ReactElement) => result.rerender(wrap(next)),
    update: (next: Partial<PreviewWorkspace>) =>
      act(() => usePreviewWorkspace.setState({ snapshot: windowWorkspace({ ...patch, ...next }) })),
  };
}
