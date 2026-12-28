import { useEffect, useRef } from "react";
import {
  LanguageServiceController,
  type LanguageServiceProjectSnapshot,
} from "@/lib/analysis/language-service-controller";
import { registerLanguageServiceLifecycleActions } from "@/lib/analysis/language-service-actions";
import { resolveEffectiveMainDoc } from "@/lib/tex-root";
import { watchFailedTypstDownloads } from "@/lib/typst-package-recovery";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import {
  projectFolderAvailable,
  useProjectAvailabilityStore,
} from "@/store/project-availability";

export interface LanguageServiceKeeperController {
  update(snapshot: LanguageServiceProjectSnapshot): void;
  dispose(): Promise<void> | void;
  retry?(): void;
  setup?(): Promise<void> | void;
}

export interface LanguageServiceKeeperProps {
  controller?: LanguageServiceKeeperController;
  createController?: () => LanguageServiceKeeperController;
}

export const LANGUAGE_SERVICE_DISPOSE_DIAGNOSTIC =
  "Language-service cleanup failed during runtime disposal.";

async function disposeKeeper(
  keeper: LanguageServiceKeeperController,
): Promise<void> {
  try {
    await keeper.dispose();
  } catch {
    console.error(LANGUAGE_SERVICE_DISPOSE_DIAGNOSTIC);
  }
}

function currentProjectSnapshot(): LanguageServiceProjectSnapshot {
  const files = useFilesStore.getState();
  const index = useIndexStore.getState();
  return {
    projectId: projectFolderAvailable(files.projectId) ? files.projectId : null,
    engineId: files.engine.source_format,
    engineLoaded: files.engineLoaded,
    mainDoc: resolveEffectiveMainDoc().mainDoc,
    tree: files.tree,
    files: files.files,
    indexTexts: index.texts,
    index: index.index,
    indexBuilding: index.building,
    typstVersion:
      files.engine.source_format === "typst"
        ? (files.engine.typst_resolved?.version ??
          files.engine.typst_missing ??
          files.engine.typst_version ??
          null)
        : null,
    typstVendorPackages:
      files.engine.source_format === "typst" && files.engine.typst_vendor_packages === true,
  };
}

function sameSnapshotInputs(
  left: LanguageServiceProjectSnapshot,
  right: LanguageServiceProjectSnapshot,
): boolean {
  return (
    left.projectId === right.projectId &&
    left.engineId === right.engineId &&
    left.engineLoaded === right.engineLoaded &&
    left.mainDoc === right.mainDoc &&
    left.tree === right.tree &&
    left.files === right.files &&
    left.indexTexts === right.indexTexts &&
    left.index === right.index &&
    left.indexBuilding === right.indexBuilding &&
    left.typstVersion === right.typstVersion &&
    left.typstVendorPackages === right.typstVendorPackages
  );
}

export function LanguageServiceKeeper({
  controller,
  createController,
}: LanguageServiceKeeperProps = {}) {
  const controllerRef = useRef<LanguageServiceKeeperController | null>(
    null,
  );
  const mountGeneration = useRef(0);
  if (!controllerRef.current) {
    controllerRef.current =
      controller ??
      createController?.() ??
      new LanguageServiceController();
  }
  const keeper = controllerRef.current;

  useEffect(() => {
    const generation = ++mountGeneration.current;
    const unregisterActions =
      keeper.retry && keeper.setup
        ? registerLanguageServiceLifecycleActions({
            retry: () => keeper.retry?.(),
            setup: () => keeper.setup?.(),
          })
        : () => {};
    let lastPublished: LanguageServiceProjectSnapshot | null = null;
    let relocations = useProjectAvailabilityStore.getState().relocations;
    const publish = () => {
      const next = currentProjectSnapshot();
      const current = useProjectAvailabilityStore.getState().relocations;
      if (current !== relocations) {
        relocations = current;
        if (next.projectId) keeper.update({ ...next, projectId: null });
        lastPublished = null;
      }
      if (lastPublished && sameSnapshotInputs(lastPublished, next)) {
        return;
      }
      lastPublished = next;
      keeper.update(next);
    };
    const unsubscribeFiles = useFilesStore.subscribe(publish);
    const unsubscribeIndex = useIndexStore.subscribe(publish);
    const unsubscribeAvailability = useProjectAvailabilityStore.subscribe(publish);
    const unwatchDownloads = watchFailedTypstDownloads(() => keeper.retry?.());
    publish();
    return () => {
      unsubscribeFiles();
      unsubscribeIndex();
      unsubscribeAvailability();
      unwatchDownloads();
      unregisterActions();
      // React StrictMode immediately replays mount effects in development.
      // Deferring disposal by one microtask lets that replay retain the same
      // controller while still cleaning up promptly on a real unmount.
      queueMicrotask(() => {
        if (mountGeneration.current === generation) {
          void disposeKeeper(keeper);
        }
      });
    };
  }, [keeper]);

  return null;
}
