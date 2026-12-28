import type { LibraryPlace } from "@oleafly/backend-port";
import { create } from "zustand";
import { i18n } from "@/i18n";
import { readJson, sessionStorageArea, writeJson } from "@/lib/local-storage";
import { TOOL_DEFINITIONS, toolName } from "@/lib/tool-catalog";
import { onSaveBlockedSettled, useFilesStore } from "@/store/files";
import { type HomePage, useHomeViewStore } from "@/store/home-view";
import { useLibraryLayoutStore } from "@/store/library-layout";

const KEY = "oleafly.project-trail";
const LIMIT = 20;

export interface HomeStop {
  kind: "home";
  page: HomePage;
  name: string;
  place: LibraryPlace;
}

export type TrailStop = HomeStop | { kind: "project"; id: string };

interface Trail {
  current: string | null;
  stops: readonly TrailStop[];
}

const EMPTY: Trail = { current: null, stops: [] };
let origin: HomeStop | null = null;
let returningTo: string | null = null;

function parseTrail(value: unknown): Trail {
  const { current, stops } = (value ?? {}) as Partial<Trail>;
  return typeof current === "string" && Array.isArray(stops) ? { current, stops } : EMPTY;
}

export const useProjectTrailStore = create<Trail>(() => readJson(KEY, EMPTY, parseTrail, sessionStorageArea()));

function pageName(page: HomePage): string {
  const { activeConverter, activeReferenceTool } = useHomeViewStore.getState();
  if (page === "library") return "";
  if (page === "notes") return i18n.t(($) => $.library.dock.notes);
  if (page === "converter" && activeConverter) return toolName(activeConverter);
  if (page === "reference" && activeReferenceTool) return toolName(activeReferenceTool);
  const tool = TOOL_DEFINITIONS.find(({ destination }) => destination.kind === "page" && destination.page === page);
  return tool ? toolName(tool.id) : i18n.t(($) => $.library.dock.tools);
}

function homeStop(): HomeStop {
  const { page } = useHomeViewStore.getState();
  return { kind: "home", page, name: pageName(page), place: useLibraryLayoutStore.getState().place };
}

async function openAndSettle(projectId: string, settled: () => void): Promise<void> {
  try {
    await useFilesStore.getState().openProject(projectId);
  } finally {
    const { saveBlocked } = useFilesStore.getState();
    if (saveBlocked?.targetProjectId === projectId) {
      const stop = onSaveBlockedSettled((blocked) => {
        if (blocked !== saveBlocked) return;
        stop();
        settled();
      });
    } else {
      settled();
    }
  }
}

export function openFromPage(projectId: string): Promise<void> {
  const from = homeStop();
  origin = from;
  useHomeViewStore.getState().goTo("library");
  return openAndSettle(projectId, () => {
    if (origin === from) origin = null;
  });
}

export function returnTo(projectId: string): Promise<void> {
  returningTo = projectId;
  return openAndSettle(projectId, () => {
    if (returningTo === projectId) returningTo = null;
  });
}

function nextStops(from: string | null, to: string, { current, stops }: Trail): readonly TrailStop[] {
  if (from === null) return current === to ? stops : [origin ?? homeStop()];
  const last = returningTo === to ? stops.map((stop) => (stop.kind === "project" ? stop.id : null)).lastIndexOf(to) : -1;
  return last < 0 ? [...stops, { kind: "project", id: from } as const].slice(-LIMIT) : stops.slice(0, last);
}

useFilesStore.subscribe(({ projectId: to }, { projectId: from }) => {
  if (to === from) return;
  const trail = to === null ? EMPTY : { current: to, stops: nextStops(from, to, useProjectTrailStore.getState()) };
  origin = null;
  useProjectTrailStore.setState(trail);
  writeJson(KEY, trail, sessionStorageArea());
});
