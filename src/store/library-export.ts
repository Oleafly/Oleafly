import type { LibraryFolder, LibraryLayout, LibraryPlace } from "@oleafly/backend-port";
import { create } from "zustand";
import { i18n } from "@/i18n";
import { decodeAppError, describeError } from "@/lib/app-error";
import { indexLibrary, topOf } from "@/lib/library-layout";
import { logError } from "@/lib/log";
import { pickSavePath } from "@/lib/native-file-dialog";
import { exportFileStem } from "@/lib/path-utils";
import {
  cancelCopyIntoLibrary,
  exportLibraryZip,
  type LibraryArrangement,
  type LibraryExportPlan,
  type LibraryExportProgress,
  type ProjectInfo,
  revealInDir,
} from "@/lib/tauri";
import { notifyError, toast } from "@/lib/toast";
import { COPY_CANCELLED } from "@/store/copy-into-library";
import { useLibraryLayoutStore } from "@/store/library-layout";

interface LibraryExportState {
  name: string;
  operationId: string | null;
  progress: LibraryExportProgress | null;
  stopping: boolean;
  error: string | null;
  start: (plan: LibraryExportPlan) => Promise<void>;
  stop: () => void;
  close: () => void;
}

const IDLE = { name: "", operationId: null, progress: null, stopping: false, error: null };

export function exportPlan(
  layout: LibraryLayout,
  root: Pick<LibraryArrangement, "kind" | "name" | "color">,
  from: LibraryPlace,
  projects: readonly ProjectInfo[],
): LibraryExportPlan {
  const plan: LibraryExportPlan = { ...root, folders: [], projects: [] };
  const library = indexLibrary(layout, projects);
  const visit = (place: LibraryPlace, folder: number | null) => {
    for (const project of library.projects(place)) {
      if (!project.recovery_pending) plan.projects.push({ id: project.id, name: project.name, folder });
    }
    for (const child of library.folders(place)) {
      const index = plan.folders.push({ name: child.name, parent: folder, color: child.color }) - 1;
      visit({ workspace: child.workspace, folder: child.id }, index);
    }
  };
  visit(from, null);
  return plan;
}

function exported(file: string, count: number, skipped: number): void {
  const message =
    skipped > 0
      ? i18n.t(($) => $.library.organize.export.doneSkipped, { exported: count, total: count + skipped })
      : i18n.t(($) => $.library.organize.export.done, { count });
  const show = skipped > 0 ? toast.info : toast.success;
  show(message, {
    label: i18n.t(($) => $.core.export.showInFolder),
    onClick: () => {
      void revealInDir(file).catch((error: unknown) =>
        notifyError("show the exported zip", error, i18n.t(($) => $.core.export.revealFailed)),
      );
    },
  });
}

export const useLibraryExportStore = create<LibraryExportState>((set, get) => ({
  ...IDLE,
  async start(plan) {
    if (get().operationId !== null) return;
    const operationId = crypto.randomUUID();
    set({ ...IDLE, name: plan.name, operationId });
    try {
      const file = await pickSavePath({
        defaultPath: `${exportFileStem(plan.name, "workspace")}.zip`,
        filters: [{ name: "ZIP", extensions: ["zip"] }],
      });
      if (file === null) {
        set(IDLE);
        return;
      }
      const result = await exportLibraryZip(file, plan, operationId, (progress) => {
        if (get().operationId === operationId) set({ progress });
      });
      set(IDLE);
      exported(file, result.exported, result.skipped);
    } catch (error) {
      if (decodeAppError(error)?.code === COPY_CANCELLED) {
        set(IDLE);
        return;
      }
      void logError("export the library as a zip", error);
      const message = decodeAppError(error)
        ? describeError(error)
        : i18n.t(($) => $.library.organize.export.failed, { name: plan.name });
      set({ operationId: null, stopping: false, error: message });
    }
  },
  stop() {
    const { operationId, stopping } = get();
    if (operationId === null || stopping) return;
    set({ stopping: true });
    void cancelCopyIntoLibrary(operationId).catch((error: unknown) => {
      void logError("stop exporting the library", error);
    });
  },
  close() {
    if (get().operationId === null) set(IDLE);
  },
}));

export function exportFolder(folder: LibraryFolder, projects: readonly ProjectInfo[]): void {
  const { layout } = useLibraryLayoutStore.getState();
  const from = { workspace: folder.workspace, folder: folder.id };
  const root = { kind: "folder", name: folder.name, color: folder.color } as const;
  void useLibraryExportStore.getState().start(exportPlan(layout, root, from, projects));
}

export function exportWorkspace(
  workspace: Readonly<{ id: string; name: string }>,
  projects: readonly ProjectInfo[],
): void {
  const { layout } = useLibraryLayoutStore.getState();
  const root = { kind: "workspace", name: workspace.name, color: "" } as const;
  void useLibraryExportStore.getState().start(exportPlan(layout, root, topOf(workspace.id), projects));
}
