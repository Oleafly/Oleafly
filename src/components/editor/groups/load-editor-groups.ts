import { lazy } from "@/lib/preloadable";

type EditorGroupsModule = typeof import("./EditorGroups");

let loaded: EditorGroupsModule | null = null;

const load = () =>
  import("./EditorGroups").then((module) => {
    loaded = module;
    return module;
  });

export const LazyEditorGroups = lazy(() => load().then((module) => ({ default: module.EditorGroups })));
export const LazyEditorGroupLayers = lazy(() => load().then((module) => ({ default: module.EditorGroupLayers })));

export function loadEditorGroups(): Promise<EditorGroupsModule> {
  return Promise.all([LazyEditorGroups.preload(), LazyEditorGroupLayers.preload()]).then(() => loaded as EditorGroupsModule);
}

export function loadedEditorGroups(): EditorGroupsModule | null {
  if (!loaded) void loadEditorGroups().catch(() => undefined);
  return loaded;
}
