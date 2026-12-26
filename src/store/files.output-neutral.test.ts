import { describe, expect, it } from "vitest";
import { LATEX_ENGINE } from "@/lib/document-engine";
import type { ProjectStateChanged } from "@/lib/tauri";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";

const PDF = new Uint8Array([1, 2, 3]);

async function applyChange(reason: string, revision: number, filesChanged = false) {
  useFilesStore.setState({ projectId: "project", manifestHome: "library" });
  useCompileStore.setState({ status: "success", pdfBytes: PDF });
  await useFilesStore.getState().applyProjectStateChanged({
    projectId: "project",
    revision,
    reason,
    filesChanged,
    mutationGeneration: 3,
    project: { id: "project", name: "Paper", main_doc: "main.tex", dictionary_locale: "fr_FR" },
    engine: LATEX_ENGINE,
  } as unknown as ProjectStateChanged);
  await import("@/store/compile");
  await new Promise((resolve) => setTimeout(resolve, 0));
  return useCompileStore.getState();
}

describe("project changes that cannot change the output", () => {
  it.each(["dictionary-changed", "writing-changed"])("keep the compiled PDF after %s", async (reason) => {
    const compile = await applyChange(reason, Date.now());
    expect(compile.status).toBe("success");
    expect(compile.pdfBytes).toBe(PDF);
    expect(useFilesStore.getState().projectDictionaryLocale).toBe("fr_FR");
  });

  it("still starts over after a change that can", async () => {
    const compile = await applyChange("engine-changed", Date.now() + 10);
    expect(compile.status).toBe("idle");
    expect(compile.pdfBytes).toBeNull();
  });
});
