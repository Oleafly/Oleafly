import type { AppConfig } from "@oleafly/backend-port";
import { primeConfigCache } from "@/lib/config-cache";
import { appQueryClient } from "@/lib/query";
import { projectsKey } from "@/lib/queries/projects";
import { logError } from "@/lib/log";
import { initialState, seedStarterPersonas, type PendingOpenRequest } from "@/lib/tauri";
import { starterPersonasForInstall } from "@/lib/starter-personas";
import { rememberAppRun } from "@/lib/window-events";
import { useFilesStore } from "@/store/files";
import { useLibraryLayoutStore } from "@/store/library-layout";

let snapshotConfig: AppConfig | null = null;
let snapshotPendingOpen: PendingOpenRequest[] = [];

export function getSnapshotConfig(): AppConfig | null {
  return snapshotConfig;
}

export function getSnapshotPendingOpen(): PendingOpenRequest[] {
  return snapshotPendingOpen;
}

export async function hydrateFromSnapshot(): Promise<void> {
  try {
    const snapshot = await initialState();
    snapshotConfig = snapshot.config;
    snapshotPendingOpen = snapshot.pending_open ?? [];
    rememberAppRun(snapshot.run);
    appQueryClient().setQueryData(projectsKey, snapshot.projects);
    useLibraryLayoutStore.getState().adopt(snapshot.library_layout);
    const projects = [...snapshot.projects];
    projects.sort((a, b) => b.updated_at - a.updated_at);
    useFilesStore.setState({ projects, projectsLoaded: true });
    if (!snapshot.config?.ai_starter_personas_seeded) {
      try {
        snapshotConfig = await seedStarterPersonas(starterPersonasForInstall());
      } catch (error) {
        void logError("starter persona seed", error);
      }
    }
    if (snapshotConfig) primeConfigCache(snapshotConfig);
  } catch (error) {
    void logError("initial-state hydration", error);
  }
}
