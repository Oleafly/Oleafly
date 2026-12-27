import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { useProjectAnalysisStore } from "@/store/project-analysis";

const DOWNLOAD_FAILED = /^failed to download package\b/;

function failedDownloads(): string[] {
  const { diagnosticsByUri } = useProjectAnalysisStore.getState().snapshot;
  return Object.values(diagnosticsByUri)
    .flatMap(({ data }) => data.map(({ message }) => message))
    .filter((message) => DOWNLOAD_FAILED.test(message));
}

/**
 * Tinymist remembers a package it couldn't download until it starts again, and
 * the editor would show that error for as long. A build that worked means the
 * package has arrived. Starts it once for the same errors.
 */
export function watchFailedTypstDownloads(restart: () => void): () => void {
  let tried = "";
  return useCompileStore.subscribe((state, previous) => {
    if (state.lastCompileCheckpoint === previous.lastCompileCheckpoint || state.status !== "success") return;
    const failed = failedDownloads().sort((left, right) => left.localeCompare(right));
    if (failed.length === 0) return;
    const key = [useFilesStore.getState().projectId, ...failed].join("\n");
    if (key === tried) return;
    tried = key;
    restart();
  });
}
