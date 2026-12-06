import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const claims = vi.hoisted(() => ({
  claimProjectWindow: vi.fn<(projectId: string) => Promise<boolean>>(),
  settleProjectWindow: vi.fn<(projectId: string | null) => void>(),
}));

vi.mock("@/lib/project-window", () => claims);

import type { ProjectInfo } from "@/lib/tauri";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";

function project(id: string): ProjectInfo {
  return {
    id,
    name: id,
    main_doc: "main.tex",
    kind: "document",
    created_at: 1,
    updated_at: 1,
    has_preview: false,
    exports: [],
    forked_from: null,
    recovery_pending: false,
  };
}

const saved = { files: useFilesStore.getState(), settings: useSettingsStore.getState() };

beforeEach(() => {
  claims.claimProjectWindow.mockReset();
  claims.settleProjectWindow.mockReset();
  useSettingsStore.setState({ notes: false });
  useFilesStore.setState({ projectId: null, projects: [project("paper"), project("thesis")] });
});

afterEach(() => {
  useFilesStore.setState(saved.files, true);
  useSettingsStore.setState(saved.settings, true);
});

describe("opening a project that another window shows", () => {
  it("leaves this window as it is when the project belongs to another window", async () => {
    claims.claimProjectWindow.mockResolvedValue(false);
    const shouldContinue = vi.fn(() => true);

    await useFilesStore.getState().openProject("paper", shouldContinue);

    expect(claims.claimProjectWindow).toHaveBeenCalledWith("paper");
    expect(shouldContinue).not.toHaveBeenCalled();
    expect(useFilesStore.getState().projectId).toBeNull();
    expect(claims.settleProjectWindow).not.toHaveBeenCalled();
  });

  it("reports the project it ends up showing once the switch is over", async () => {
    claims.claimProjectWindow.mockResolvedValue(true);
    const shouldContinue = vi.fn(() => false);

    await useFilesStore.getState().openProject("thesis", shouldContinue);

    expect(shouldContinue).toHaveBeenCalled();
    expect(claims.settleProjectWindow).toHaveBeenLastCalledWith(null);
  });

  it("asks no one before reopening the project the window already shows", async () => {
    useFilesStore.setState({ projectId: "paper" });
    const shouldContinue = vi.fn(() => false);

    await useFilesStore.getState().openProject("paper", shouldContinue);

    expect(claims.claimProjectWindow).not.toHaveBeenCalled();
    expect(claims.settleProjectWindow).toHaveBeenLastCalledWith("paper");
  });
});
