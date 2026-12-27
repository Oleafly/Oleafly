// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LATEX_ENGINE } from "@/lib/document-engine";
import { useBuildRecipesStore } from "@/store/build-recipes";
import { useFilesStore } from "@/store/files";
import { BuildRecipesDialog } from "./BuildRecipesDialog";

const actions = vi.hoisted(() => ({
  applyShellEscape: vi.fn(() => Promise.resolve(true)),
  saveLatexBuild: vi.fn<(projectId: string, build: unknown, recompile: boolean) => Promise<void>>(() => Promise.resolve()),
}));
vi.mock("@/lib/latex-compile-actions", () => actions);

function open(engine: Partial<typeof LATEX_ENGINE> = {}) {
  useFilesStore.setState({ projectId: "p", engine: { ...LATEX_ENGINE, ...engine } });
  useBuildRecipesStore.getState().open("p");
  render(<BuildRecipesDialog />);
}

describe("BuildRecipesDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useBuildRecipesStore.getState().close();
  });

  it("makes a recipe with TeX code and builds with it", async () => {
    open();
    expect(screen.queryByRole("button", { name: "Save and build" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add recipe" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Draft" } });
    fireEvent.change(screen.getByLabelText("TeX code to run first"), { target: { value: "\\def\\draft{1}" } });
    expect(screen.getByText(/need a System TeX compiler/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save and build" }));
    await waitFor(() => expect(useBuildRecipesStore.getState().projectId).toBeNull());
    const [projectId, build, recompile] = actions.saveLatexBuild.mock.calls[0];
    expect([projectId, recompile]).toEqual(["p", true]);
    expect(build).toMatchObject({ active: "Draft", recipes: [{ name: "Draft", run_first: "\\def\\draft{1}" }] });
  });

  it("asks for permission only when a recipe runs programs", async () => {
    open({ id: "latexmk", latex_build: { active: "Mine", recipes: [{ name: "Mine" }] } });
    expect(screen.queryByLabelText("Allow external commands")).toBeNull();
    fireEvent.click(screen.getByLabelText("Use the project's latexmkrc"));
    fireEvent.click(screen.getByLabelText("Allow external commands"));
    await waitFor(() => expect(actions.applyShellEscape).toHaveBeenCalledWith(true));
  });

  it("saves without building and keeps the active recipe", async () => {
    open({ latex_build: { active: "One", recipes: [{ name: "One" }, { name: "Two" }] } });
    fireEvent.click(screen.getByRole("button", { name: "Two" }));
    fireEvent.click(within(screen.getByTestId("recipe-form")).getByRole("radio", { name: "My own steps" }));
    fireEvent.change(screen.getByLabelText("Steps"), { target: { value: "pdflatex %DOC_EXT%" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(actions.saveLatexBuild).toHaveBeenCalled());
    const [, build, recompile] = actions.saveLatexBuild.mock.calls[0];
    expect(recompile).toBe(false);
    expect(build).toMatchObject({
      active: "One",
      recipes: [{ name: "One" }, { name: "Two", use_steps: true, steps: ["pdflatex %DOC_EXT%"] }],
    });
  });

  it("shows why saving failed and stays open", async () => {
    actions.saveLatexBuild.mockRejectedValueOnce("Two recipes are named One.");
    open({ latex_build: { recipes: [{ name: "One" }] } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Two recipes are named One.");
    expect(useBuildRecipesStore.getState().projectId).toBe("p");
  });

  it("saves where the PDF is and the extra arguments, and forgets a recipe that was removed", async () => {
    open({ id: "latexmk", latex_build: { active: "One", recipes: [{ name: "One" }, { name: "Two", use_steps: true, steps: ["make"] }] } });
    fireEvent.change(screen.getByLabelText("Extra latexmk arguments"), { target: { value: "-g" } });
    fireEvent.click(screen.getByRole("button", { name: "Two" }));
    fireEvent.change(screen.getByLabelText("PDF"), { target: { value: "out/paper.pdf" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(actions.saveLatexBuild).toHaveBeenCalledTimes(1));
    expect(actions.saveLatexBuild.mock.calls[0][1]).toMatchObject({ recipes: [{ name: "One", arguments: "-g" }, { name: "Two", pdf: "out/paper.pdf" }] });
  });

  it("shows the recipe that is left after one is removed, and then none", () => {
    open({ latex_build: { active: null, recipes: [{ name: "One" }, { name: "Two" }] } });
    fireEvent.click(screen.getByRole("button", { name: "Remove recipe" }));
    expect(screen.queryByRole("button", { name: "One" })).toBeNull();
    expect(screen.getByLabelText("Name")).toHaveValue("Two");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: " " } });
    expect(screen.getByRole("button", { name: "Name" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove recipe" }));
    expect(screen.queryByTestId("recipe-form")).toBeNull();
  });
});
