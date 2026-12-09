// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AiToolsHost } from "@oleafly/ai-tools";

const mocks = vi.hoisted(() => ({
  hosts: [] as AiToolsHost[],
  revealPageInWindow: vi.fn(async (_projectId: string, _page: number, _waitMs: number) => true),
  gotoPdfPage: vi.fn(async (_page: number, _waitMs: number) => true),
  forwardFromCursor: vi.fn(async () => {}),
  openProjectLocation: vi.fn(async () => true),
  reattach: vi.fn(async () => {}),
}));

vi.mock("@oleafly/ai-tools", () => ({
  createOleaflyTools: (host: AiToolsHost) => {
    mocks.hosts.push(host);
    return {};
  },
  createFigureTools: () => ({}),
}));
vi.mock("@/lib/reveal-preview", () => ({ revealPageInWindow: mocks.revealPageInWindow }));
vi.mock("@/components/pdf/pdfController", () => ({ gotoPdfPage: mocks.gotoPdfPage }));
vi.mock("@/features/synctex", () => ({ forwardFromCursor: mocks.forwardFromCursor }));
vi.mock("@/lib/open-location", () => ({ openProjectLocation: mocks.openProjectLocation }));
vi.mock("@/lib/preview-window", () => ({ reattachPreviewWindow: mocks.reattach }));

import { LATEX_ENGINE } from "@/lib/document-engine";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { usePreviewDetachedStore } from "@/store/preview-detached";
import { useSettingsStore } from "@/store/settings";
import { createOleaflyTools } from "./ai-tools";

function reveal(target: { path?: string; line?: number; page?: number }) {
  createOleaflyTools();
  const host = mocks.hosts.at(-1);
  if (!host?.revealLocation) throw new Error("the workspace host has no reveal");
  return host.revealLocation(target);
}

beforeEach(() => {
  for (const mock of [mocks.revealPageInWindow, mocks.gotoPdfPage, mocks.forwardFromCursor, mocks.openProjectLocation, mocks.reattach]) mock.mockClear();
  mocks.revealPageInWindow.mockResolvedValue(true);
  useFilesStore.setState({ projectId: "paper", engine: LATEX_ENGINE as never, engineLoaded: true });
  useCompileStore.setState({ pdfBytes: new Uint8Array([1]) });
  useSettingsStore.setState({ viewMode: "editor", workspaceHidden: false });
  usePreviewDetachedStore.setState({ projectId: null });
});

describe("the assistant's reveal with the PDF in its own window", () => {
  it("shows the page there, leaves the main window's view alone and says so", async () => {
    usePreviewDetachedStore.setState({ projectId: "paper" });
    const result = await reveal({ page: 3 });
    expect(mocks.revealPageInWindow).toHaveBeenCalledExactlyOnceWith("paper", 3, 1500);
    expect(mocks.gotoPdfPage).not.toHaveBeenCalled();
    expect(mocks.reattach).not.toHaveBeenCalled();
    expect(useSettingsStore.getState().viewMode).toBe("editor");
    expect(result).toEqual({ revealed: true, note: "The PDF is in its own window, so page 3 is shown there. It stayed in its own window." });
  });

  it("says the page did not change when the window shows no document", async () => {
    usePreviewDetachedStore.setState({ projectId: "paper" });
    mocks.revealPageInWindow.mockResolvedValue(false);
    const result = await reveal({ page: 9 });
    expect(result.revealed).toBe(false);
    expect(result.note).toContain("is not showing a document there");
  });

  it("jumps the detached PDF to the revealed source line without switching views", async () => {
    usePreviewDetachedStore.setState({ projectId: "paper" });
    useSettingsStore.setState({ viewMode: "pdf" });
    const result = await reveal({ path: "main.tex", line: 12 });
    expect(mocks.openProjectLocation).toHaveBeenCalledOnce();
    expect(mocks.forwardFromCursor).toHaveBeenCalledOnce();
    expect(useSettingsStore.getState().viewMode).toBe("pdf");
    expect(result).toEqual({ revealed: true, note: "The PDF is in its own window, and it jumps to the same spot there." });
  });

  it("still opens the pane and scrolls it when the PDF is docked", async () => {
    const result = await reveal({ page: 2 });
    expect(useSettingsStore.getState().viewMode).toBe("split");
    expect(mocks.gotoPdfPage).toHaveBeenCalledExactlyOnceWith(2, 1500);
    expect(mocks.revealPageInWindow).not.toHaveBeenCalled();
    expect(result).toEqual({ revealed: true });
  });
});
