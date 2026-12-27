// @vitest-environment jsdom

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { LATEX_ENGINE } from "@/lib/document-engine";
import { useBuildRecipesStore } from "@/store/build-recipes";
import { useCompileRootStore } from "@/store/compile-root";
import { useFilesStore } from "@/store/files";

const chooseLatexRecipe = vi.hoisted(() => vi.fn(async (_name: string | null) => {}));
vi.mock("@/lib/latex-compile-actions", async (original) => ({
  ...(await original<typeof import("@/lib/latex-compile-actions")>()),
  chooseLatexRecipe,
}));

import { CompileControls } from "./CompileControls";

const copy = enShell.compile;

async function openOptions(latex_build: unknown) {
  useFilesStore.setState({ engine: { ...LATEX_ENGINE, id: "latexmk", latex_build } } as never);
  render(<CompileControls />);
  const user = userEvent.setup();
  await user.click(screen.getByLabelText(copy.options));
  await screen.findByRole("menu");
  return user;
}

beforeEach(() => {
  chooseLatexRecipe.mockClear();
  useBuildRecipesStore.getState().close();
  useCompileRootStore.setState(useCompileRootStore.getInitialState(), true);
  useFilesStore.setState({
    projectId: "p1",
    engineLoaded: true,
    mainDoc: "main.tex",
    activePath: "main.tex",
    files: { "main.tex": { content: "hello" } },
    tree: [],
    collabShared: null,
  } as never);
});

describe("build recipes in the compile menu", () => {
  it("offers to make one while there are none", async () => {
    const user = await openOptions(null);
    expect(screen.queryByTestId("latex-recipe-standard")).toBeNull();
    expect(screen.getByTestId("latex-recipes-edit")).toHaveTextContent(copy.recipes.create);
    await user.click(screen.getByTestId("latex-recipes-edit"));
    await waitFor(() => expect(useBuildRecipesStore.getState().projectId).toBe("p1"));
  });

  it("switches between the standard build and a recipe", async () => {
    const user = await openOptions({ active: "Draft", recipes: [{ name: "Draft" }, { name: "Final" }] });
    expect(screen.getByTestId("latex-recipe-Draft")).toBeChecked();
    expect(screen.getByTestId("latex-recipes-edit")).toHaveTextContent(copy.recipes.edit);
    await user.click(screen.getByTestId("latex-recipe-Final"));
    expect(chooseLatexRecipe).toHaveBeenLastCalledWith("Final");
    await user.click(screen.getByLabelText(copy.options));
    await user.click(await screen.findByTestId("latex-recipe-standard"));
    expect(chooseLatexRecipe).toHaveBeenLastCalledWith(null);
  });

  it("does nothing for the one in use, and falls back when the recipe is gone", async () => {
    const user = await openOptions({ active: "Gone", recipes: [{ name: "Draft" }] });
    expect(screen.getByTestId("latex-recipe-standard")).toBeChecked();
    await user.click(screen.getByTestId("latex-recipe-standard"));
    expect(chooseLatexRecipe).not.toHaveBeenCalled();
  });
});
