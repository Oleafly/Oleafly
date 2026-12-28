import type { LibraryLayout } from "@oleafly/backend-port";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  exportLibraryZip: vi.fn(),
  pickSavePath: vi.fn(async (_options?: object): Promise<string | null> => "/out/Home.zip"),
  cancelCopyIntoLibrary: vi.fn(async () => {}),
  revealInDir: vi.fn(async () => {}),
  success: vi.fn(),
  info: vi.fn(),
  logError: vi.fn(async () => {}),
}));

vi.mock("@/lib/tauri", () => ({
  exportLibraryZip: mocks.exportLibraryZip,
  cancelCopyIntoLibrary: mocks.cancelCopyIntoLibrary,
  revealInDir: mocks.revealInDir,
}));
vi.mock("@/lib/toast", () => ({ toast: { success: mocks.success, info: mocks.info }, notifyError: vi.fn() }));
vi.mock("@/lib/native-file-dialog", () => ({ pickSavePath: mocks.pickSavePath }));
vi.mock("@/lib/log", () => ({ logError: mocks.logError }));

import { EMPTY_LAYOUT, topOf } from "@/lib/library-layout";
import type { ProjectInfo } from "@/lib/tauri";
import { COPY_CANCELLED } from "./copy-into-library";
import { exportFolder, exportPlan, exportWorkspace, useLibraryExportStore } from "./library-export";
import { useLibraryLayoutStore } from "./library-layout";

const project = (id: string, extra: object = {}) => ({ id, name: `Project ${id}`, ...extra }) as ProjectInfo;
const PROJECTS = [project("a"), project("b"), project("c"), project("lost", { recovery_pending: true })];
const LAYOUT: LibraryLayout = {
  ...EMPTY_LAYOUT,
  folders: [
    { id: "phd", workspace: "main", parent: null, name: "PhD", color: "#fff" },
    { id: "drafts", workspace: "main", parent: "phd", name: "Drafts", color: "#fff" },
  ],
  projects: {
    b: { workspace: "main", folder: "phd" },
    c: { workspace: "main", folder: "drafts" },
    lost: { workspace: "main", folder: "phd" },
  },
};
const PLAN = { kind: "workspace" as const, name: "Home", color: "", folders: [], projects: [] };
const state = () => useLibraryExportStore.getState();

beforeEach(() => {
  vi.clearAllMocks();
  useLibraryExportStore.setState({ name: "", operationId: null, progress: null, stopping: false, error: null });
  useLibraryLayoutStore.getState().adopt({ layout: LAYOUT, writable: true, recovery: null });
});

describe("export plan", () => {
  it("keeps the nesting and leaves out projects that wait to be recovered", () => {
    expect(exportPlan(LAYOUT, { kind: "workspace", name: "Home", color: "" }, topOf("main"), PROJECTS)).toEqual({
      kind: "workspace",
      name: "Home",
      color: "",
      folders: [
        { name: "PhD", parent: null, color: "#fff" },
        { name: "Drafts", parent: 0, color: "#fff" },
      ],
      projects: [
        { id: "a", name: "Project a", folder: null },
        { id: "b", name: "Project b", folder: 0 },
        { id: "c", name: "Project c", folder: 1 },
      ],
    });
  });

  it("starts at the chosen folder or workspace", async () => {
    mocks.exportLibraryZip.mockResolvedValue({ exported: 2, skipped: 0 });
    exportFolder(LAYOUT.folders[0], PROJECTS);
    await vi.waitFor(() => expect(state().operationId).toBeNull());
    exportWorkspace({ id: "main", name: "Default Workspace" }, PROJECTS);
    await vi.waitFor(() => expect(mocks.exportLibraryZip).toHaveBeenCalledTimes(2));
    expect(mocks.pickSavePath.mock.calls.map(([options]) => options)).toMatchObject([
      { defaultPath: "PhD.zip" },
      { defaultPath: "Default_Workspace.zip" },
    ]);
    const [folder, workspace] = mocks.exportLibraryZip.mock.calls.map(([, plan]) => plan);
    expect(folder).toMatchObject({ kind: "folder", name: "PhD", color: "#fff", folders: [{ name: "Drafts", parent: null }] });
    expect(workspace.kind).toBe("workspace");
    expect(folder.projects.map(({ id }: { id: string }) => id)).toEqual(["b", "c"]);
    expect(workspace.projects).toHaveLength(3);
  });
});

describe("export run", () => {
  it("shows progress, then where the zip is", async () => {
    let finish: (value: object) => void = () => {};
    mocks.exportLibraryZip.mockImplementation((_file, _plan, _id, progress) => {
      progress({ done: 1, total: 3 });
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    const running = state().start(PLAN);
    void state().start({ ...PLAN, name: "Again" });
    await vi.waitFor(() => expect(state().progress).not.toBeNull());
    expect(state()).toMatchObject({ name: "Home", progress: { done: 1, total: 3 } });
    state().close();
    expect(state().operationId).not.toBeNull();
    finish({ exported: 3, skipped: 0 });
    await running;
    expect(mocks.exportLibraryZip).toHaveBeenCalledTimes(1);
    expect(state().operationId).toBeNull();
    const [message, action] = mocks.success.mock.calls[0];
    expect(message).toBe("Exported 3 projects");
    action.onClick();
    expect(mocks.revealInDir).toHaveBeenCalledWith("/out/Home.zip");
  });

  it("says how many projects could not be copied", async () => {
    mocks.exportLibraryZip.mockResolvedValue({ exported: 2, skipped: 1 });
    await state().start(PLAN);
    expect(mocks.info.mock.calls[0][0]).toBe("Exported 2 of 3 projects. The rest couldn't be read.");
  });

  it("does nothing when no file is chosen", async () => {
    mocks.pickSavePath.mockResolvedValueOnce(null);
    await state().start(PLAN);
    expect(mocks.exportLibraryZip).not.toHaveBeenCalled();
    expect(state().operationId).toBeNull();
  });

  it("closes quietly when stopped, and keeps a failure on screen", async () => {
    mocks.exportLibraryZip.mockImplementationOnce(async () => {
      state().stop();
      state().stop();
      throw new Error(`@oleafly/error:${JSON.stringify({ code: COPY_CANCELLED, params: {} })}`);
    });
    await state().start(PLAN);
    expect(mocks.cancelCopyIntoLibrary).toHaveBeenCalledTimes(1);
    expect(state()).toMatchObject({ operationId: null, error: null, stopping: false });

    mocks.exportLibraryZip.mockRejectedValueOnce(new Error("disk full"));
    await state().start(PLAN);
    expect(state().error).toBe("Couldn't export “Home”. The app log has the details.");
    expect(mocks.logError).toHaveBeenCalledWith("export the library as a zip", expect.any(Error));
    state().close();
    expect(state().error).toBeNull();
  });
});
