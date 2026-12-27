// @vitest-environment jsdom
import { act, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

vi.mock("./App", () => ({ default: () => null }));
vi.mock("@/components/files/LegacyFilesDialog", () => ({ LegacyFilesDialog: () => <p data-testid="legacy" /> }));
vi.mock("@/components/layout/BuildRecipesDialog", () => ({ BuildRecipesDialog: () => <p data-testid="recipes" /> }));
vi.mock("@/components/layout/ReplaceInProjectDialog", () => ({ ReplaceInProjectDialog: () => <p data-testid="replace" /> }));

import { useBuildRecipesStore } from "@/store/build-recipes";
import { useLegacyFilesStore } from "@/store/legacy-files";
import { useReplaceInProject } from "@/store/replace-in-project";
import { WindowContent } from "./WindowContent";

it("opens the dialogs for old files, recipes and replacing when they are asked for", async () => {
  render(<WindowContent view="main" />);
  for (const id of ["legacy", "recipes", "replace"]) expect(screen.queryByTestId(id)).toBeNull();
  act(() => useLegacyFilesStore.getState().open({ projectId: "p", path: "a.tex" }));
  expect(await screen.findByTestId("legacy", {}, { timeout: 10_000 })).toBeInTheDocument();
  act(() => useLegacyFilesStore.getState().close());
  act(() => useBuildRecipesStore.getState().open("p"));
  expect(await screen.findByTestId("recipes", {}, { timeout: 10_000 })).toBeInTheDocument();
  act(() => useBuildRecipesStore.getState().close());
  act(() => useReplaceInProject.setState({ request: { projectId: "p", find: "x" } }));
  expect(await screen.findByTestId("replace", {}, { timeout: 10_000 })).toBeInTheDocument();
  act(() => useReplaceInProject.getState().close());
  await waitFor(() => expect(useReplaceInProject.getState().request).toBeNull());
}, 40_000);
