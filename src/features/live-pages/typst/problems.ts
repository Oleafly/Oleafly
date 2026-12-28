import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import { useProjectAnalysisStore } from "@/store/project-analysis";
import type { LiveProblem } from "../frame";

function pathOf(uri: string): string | null {
  let path = uri;
  try {
    path = decodeURIComponent(uri);
  } catch {
    // A name with a stray percent sign is matched as it is.
  }
  const known = [...Object.keys(useFilesStore.getState().files), ...Object.keys(useIndexStore.getState().texts)];
  return known.find((candidate) => path.endsWith(`/${candidate}`)) ?? null;
}

/**
 * What the editor's language service found wrong with the document, or null
 * when it says nothing. The preview server only says that there is an error.
 */
export function typstProblems(): readonly LiveProblem[] | null {
  const { diagnosticsByUri } = useProjectAnalysisStore.getState().snapshot;
  const problems = Object.values(diagnosticsByUri).flatMap(({ data }) =>
    data
      .filter(({ severity }) => severity === "error")
      .map(({ uri, range, message }) => ({
        severity: "error" as const,
        path: pathOf(uri),
        line: range.start.line + 1,
        message,
      })),
  );
  return problems.length > 0 ? problems : null;
}

export function watchTypstProblems(changed: () => void): () => void {
  return useProjectAnalysisStore.subscribe((state, previous) => {
    if (state.snapshot.diagnosticsByUri !== previous.snapshot.diagnosticsByUri) changed();
  });
}
