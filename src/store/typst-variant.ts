import type { DocumentEngineDescriptor } from "@oleafly/backend-port";
import { createProjectChoices } from "@/lib/project-choices";

export const useTypstVariantStore = createProjectChoices(
  "oleafly.typstVariants",
  (value): value is string => typeof value === "string" && value !== "",
);

export function activeTypstVariant(
  projectId: string | null,
  engine: Pick<DocumentEngineDescriptor, "id" | "typst_options">,
  selections = useTypstVariantStore.getState().selections,
): string | null {
  if (!projectId || engine.id !== "typst") return null;
  const chosen = selections[projectId];
  return chosen && engine.typst_options?.variants.includes(chosen) ? chosen : null;
}
