import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commandLabel, commandsFor, registry, type AppContext } from "@oleafly/registry";
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };

const mocks = vi.hoisted(() => ({
  showPreviewPane: vi.fn(),
  setCompileTiming: vi.fn(),
  live: false,
  offer: null as null | { obstacle: string | null },
}));
vi.mock("@/lib/compile-preview", () => ({ togglePreviewPane: vi.fn(), showPreviewPane: mocks.showPreviewPane }));
vi.mock("@/features/live-pages/availability", () => ({ currentLiveOffer: () => mocks.offer }));
vi.mock("@/store/files", () => ({
  useFilesStore: { getState: () => ({ engine: null, engineLoaded: false, activePath: null }) },
}));
vi.mock("@/components/editor/cm/controller", () => ({ getEditorView: vi.fn(), wrapSelection: vi.fn(), insertAtCursor: vi.fn() }));
vi.mock("@/features/export", () => ({ exportCurrentPdf: vi.fn() }));
vi.mock("@/features/synctex", () => ({ forwardFromCursor: vi.fn() }));
vi.mock("@/lib/tauri", () => ({ clearBuildCache: vi.fn() }));
vi.mock("@/store/settings", () => ({ useSettingsStore: { getState: () => ({}) } }));
vi.mock("@/store/compile", () => ({
  useCompileStore: { getState: () => ({ live: mocks.live, setCompileTiming: mocks.setCompileTiming }) },
}));
vi.mock("@/store/citation", () => ({ useCitationStore: { getState: () => ({}) } }));

import { registerPaletteCommands } from "./commands";

const project: AppContext = { projectId: "thesis-1", projectKind: null, theme: "dark" };
const command = () => commandsFor("palette", project).find(({ id }) => id === "palette.live-pages");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.live = false;
  mocks.offer = { obstacle: null };
  registry.commands.length = 0;
  registerPaletteCommands();
});
afterEach(() => {
  registry.commands.length = 0;
});

describe("the Live command", () => {
  it("is there only where the project can show live pages", () => {
    expect(command()).toBeDefined();
    mocks.offer = { obstacle: "compiler" };
    expect(command()).toBeUndefined();
    mocks.offer = null;
    expect(command()).toBeUndefined();
  });

  it("turns Live on and shows the preview, and goes back to Auto", () => {
    const live = command();
    expect(live && commandLabel(live, project)).toBe(enShell.commands.livePages.enable);
    void live?.run(project);
    expect(mocks.setCompileTiming).toHaveBeenLastCalledWith("live");
    expect(mocks.showPreviewPane).toHaveBeenCalledOnce();
    mocks.live = true;
    expect(live && commandLabel(live, project)).toBe(enShell.commands.livePages.disable);
    void live?.run(project);
    expect(mocks.setCompileTiming).toHaveBeenLastCalledWith("auto");
    expect(mocks.showPreviewPane).toHaveBeenCalledOnce();
  });
});
