import { invoke } from "@tauri-apps/api/core";
import type { LatexBuild, LatexRecipe, ProjectMeta } from "@oleafly/backend-port";

export const setLatexBuild = (projectId: string, build: LatexBuild) =>
  invoke<ProjectMeta>("set_latex_build", { projectId, build });

export const setLatexRecipe = (projectId: string, name: string | null) =>
  invoke<ProjectMeta>("set_latex_recipe", { projectId, name });

export interface RecipeDraft {
  readonly id: number;
  readonly saved: LatexRecipe;
  readonly name: string;
  readonly runFirst: string;
  readonly useLatexmkrc: boolean;
  readonly arguments: string;
  readonly useSteps: boolean;
  readonly steps: string;
  readonly pdf: string;
}

let nextId = 0;

export function draftOf(recipe: LatexRecipe): RecipeDraft {
  nextId += 1;
  return {
    id: nextId,
    saved: recipe,
    name: recipe.name,
    runFirst: recipe.run_first ?? "",
    useLatexmkrc: recipe.use_latexmkrc ?? false,
    arguments: recipe.arguments ?? "",
    useSteps: recipe.use_steps ?? false,
    steps: (recipe.steps ?? []).join("\n"),
    pdf: recipe.pdf ?? "",
  };
}

export function recipeOf(draft: RecipeDraft): LatexRecipe {
  return {
    ...draft.saved,
    name: draft.name.trim(),
    run_first: draft.runFirst.trim() ? draft.runFirst : "",
    use_latexmkrc: draft.useLatexmkrc,
    arguments: draft.arguments.trim(),
    use_steps: draft.useSteps,
    steps: draft.steps.split("\n").map((line) => line.trim()).filter(Boolean),
    pdf: draft.pdf.trim() || null,
  };
}

export function runsPrograms(draft: RecipeDraft): boolean {
  return draft.useSteps || draft.useLatexmkrc || draft.arguments.trim() !== "";
}

export function freeRecipeName(drafts: readonly RecipeDraft[], name: (number: number) => string): string {
  const taken = new Set(drafts.map((draft) => draft.name.trim()));
  for (let number = drafts.length + 1; ; number += 1) {
    const candidate = name(number);
    if (!taken.has(candidate)) return candidate;
  }
}

export function buildOf(drafts: readonly RecipeDraft[], active: number | null): LatexBuild {
  return {
    active: drafts.find((draft) => draft.id === active)?.name.trim() ?? null,
    recipes: drafts.map(recipeOf),
  };
}
