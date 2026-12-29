import type { LibraryPlace } from "@oleafly/backend-port";
import { placeName } from "@/components/library/library-organize";
import { closeProjectInto } from "@/features/open-tool";
import { samePlace, settledPlace, topOf } from "@/lib/library-layout";
import { useFilesStore } from "@/store/files";
import type { HomePage } from "@/store/home-view";
import { useLibraryLayoutStore } from "@/store/library-layout";
import { returnTo, type TrailStop, useProjectTrailStore } from "@/store/project-trail";

interface WayBack {
  stop: TrailStop;
  name: string;
}

export function wayBack(): WayBack | null {
  const { projects, projectId } = useFilesStore.getState();
  const { layout } = useLibraryLayoutStore.getState();
  for (const stop of [...useProjectTrailStore.getState().stops].reverse()) {
    if (stop.kind === "project") {
      const project = stop.id === projectId ? undefined : projects.find(({ id }) => id === stop.id);
      if (project) return { stop, name: project.name };
    } else if (stop.page !== "library") {
      return { stop, name: stop.name };
    } else {
      const place = settledPlace(layout, stop.place);
      return place.folder === null ? null : { stop: { ...stop, place }, name: placeName(layout, place) };
    }
  }
  return null;
}

export function useWayBackName(): string | null {
  useProjectTrailStore();
  useFilesStore((state) => state.projects);
  useLibraryLayoutStore((state) => state.layout);
  return wayBack()?.name ?? null;
}

async function leaveProject(page: HomePage, place: LibraryPlace): Promise<void> {
  const { place: before, open } = useLibraryLayoutStore.getState();
  if (!samePlace(before, place)) open(place);
  if (!(await closeProjectInto(page))) open(before);
}

export function goHome(): Promise<void> {
  return leaveProject("library", topOf(useLibraryLayoutStore.getState().place.workspace));
}

export function goBack(): Promise<void> {
  const stop = wayBack()?.stop;
  if (!stop) return goHome();
  return stop.kind === "project" ? returnTo(stop.id) : leaveProject(stop.page, stop.place);
}
