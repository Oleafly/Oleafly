// @vitest-environment jsdom
import type { LibraryLayout } from "@oleafly/backend-port";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ refuse: false, elsewhere: "" }));

vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri")>()),
  libraryLayoutSave: vi.fn(async (revision: number, layout: LibraryLayout) => ({
    saved: true,
    layout: { ...layout, revision: revision + 1 },
  })),
}));

import { goBack, goHome, wayBack } from "@/features/project-trail";
import { EMPTY_LAYOUT, removeFolder, topOf } from "@/lib/library-layout";
import type { ProjectInfo } from "@/lib/tauri";
import { useFilesStore } from "./files";
import { useHomeViewStore } from "./home-view";
import { useLibraryLayoutStore } from "./library-layout";
import { openFromPage, useProjectTrailStore } from "./project-trail";

const PHD = { workspace: "main", folder: "phd" };
const LAYOUT: LibraryLayout = {
  ...EMPTY_LAYOUT,
  folders: [{ id: "phd", workspace: "main", parent: null, name: "PhD", color: "#cfbaf0" }],
};
const place = () => useLibraryLayoutStore.getState().place;
const shown = () => useFilesStore.getState().projectId;
const open = (id: string) => useFilesStore.getState().openProject(id);
const libraryPage = () => {
  const home = useHomeViewStore.getState();
  home.goTo(home.consumeQueuedPageAfterProjectClose() ?? "library");
};

beforeEach(() => {
  mocks.refuse = false;
  mocks.elsewhere = "";
  useFilesStore.setState({
    projectId: null,
    saveBlocked: null,
    files: {},
    projects: ["a", "b", "c"].map((id) => ({ id, name: `Paper ${id}` }) as ProjectInfo),
    openProject: async (id) => {
      if (id !== mocks.elsewhere) useFilesStore.setState({ projectId: id });
    },
    closeProject: async () => {
      if (mocks.refuse) return;
      useFilesStore.setState({ projectId: null });
      libraryPage();
    },
  });
  useHomeViewStore.getState().goTo("library");
  useLibraryLayoutStore.getState().adopt({ layout: LAYOUT, writable: true, recovery: null });
  useLibraryLayoutStore.getState().open(topOf("main"));
  sessionStorage.clear();
  useProjectTrailStore.setState({ current: null, stops: [] });
});

describe("the way back from a project", () => {
  it("offers only Home for a project opened at the top of the workspace", async () => {
    await open("a");
    expect(wayBack()).toBeNull();
    await goHome();
    expect(shown()).toBeNull();
    expect(place()).toEqual(topOf("main"));
  });

  it("goes back to the folder it was opened from, while Home goes to the top", async () => {
    useLibraryLayoutStore.getState().open(PHD);
    await open("a");
    expect(wayBack()?.name).toBe("PhD");
    await goBack();
    expect([shown(), place()]).toEqual([null, PHD]);
    await open("a");
    await goHome();
    expect([shown(), place()]).toEqual([null, topOf("main")]);
    expect(wayBack()).toBeNull();
  });

  it("walks back through the projects it was reached from, then to the folder", async () => {
    useLibraryLayoutStore.getState().open(PHD);
    await open("a");
    await open("b");
    await open("c");
    expect(wayBack()?.name).toBe("Paper b");
    await goBack();
    expect([shown(), wayBack()?.name]).toEqual(["b", "Paper a"]);
    await goBack();
    expect([shown(), wayBack()?.name]).toEqual(["a", "PhD"]);
    await goBack();
    expect([shown(), place()]).toEqual([null, PHD]);
  });

  it("skips a project that is gone and a folder that was removed", async () => {
    useLibraryLayoutStore.getState().open(PHD);
    await open("a");
    await open("b");
    useFilesStore.setState({ projects: [{ id: "b", name: "Paper b" } as ProjectInfo] });
    expect(wayBack()?.name).toBe("PhD");
    useLibraryLayoutStore.getState().change(removeFolder("phd"));
    expect(wayBack()).toBeNull();
    await goBack();
    expect([shown(), place()]).toEqual([null, topOf("main")]);
  });

  it("goes back to Notes and to a tool", async () => {
    useHomeViewStore.getState().goTo("notes");
    await openFromPage("a");
    expect(wayBack()?.name).toBe("Notes");
    await goBack();
    expect(useHomeViewStore.getState().page).toBe("notes");
    useHomeViewStore.getState().goTo("tools");
    await open("a");
    expect(wayBack()?.name).toBe("Oleafly Tools");
    await goHome();
    expect(useHomeViewStore.getState().page).toBe("library");
  });

  it.each([
    ["converter", { activeConverter: "word-to-latex" }, "Word to LaTeX"],
    ["converter", { activeConverter: null }, "Oleafly Tools"],
    ["reference", { activeReferenceTool: "doi-to-bibtex" }, "DOI to BibTeX"],
    ["reference", { activeReferenceTool: null }, "Oleafly Tools"],
  ] as const)("names the tool it was opened from: %s with %o", async (page, active, name) => {
    useHomeViewStore.getState().goTo(page);
    useHomeViewStore.setState(active as never);
    await open("a");
    expect(wayBack()?.name).toBe(name);
  });

  it("forgets the page when its project opened in another window instead", async () => {
    useHomeViewStore.getState().goTo("notes");
    mocks.elsewhere = "a";
    await openFromPage("a");
    useLibraryLayoutStore.getState().open(PHD);
    await open("b");
    expect(wayBack()?.name).toBe("PhD");
  });

  it("never offers the open project once the one between is deleted", async () => {
    useLibraryLayoutStore.getState().open(PHD);
    for (const id of ["a", "b", "a"]) await open(id);
    useFilesStore.setState({ projects: [{ id: "a", name: "Paper a" } as ProjectInfo] });
    expect(wayBack()?.name).toBe("PhD");
    await goBack();
    expect([shown(), place()]).toEqual([null, PHD]);
  });

  it("keeps the way back when another project opens during a step back", async () => {
    useLibraryLayoutStore.getState().open(PHD);
    await open("a");
    await open("b");
    useFilesStore.setState({ openProject: async () => useFilesStore.setState({ projectId: "c" }) });
    await goBack();
    expect([shown(), wayBack()?.name]).toEqual(["c", "Paper b"]);
  });

  it.each([
    ["discards", true, ["a", "PhD"]],
    ["keeps", false, ["c", "Paper b"]],
  ])("waits for the unsaved changes prompt when the person %s them", async (_what, leave, expected) => {
    useLibraryLayoutStore.getState().open(PHD);
    await open("a");
    await open("b");
    const { openProject } = useFilesStore.getState();
    useFilesStore.setState({
      openProject: async (id) =>
        useFilesStore.setState({
          saveBlocked: { action: "switch", targetProjectId: id, failures: [] },
          openProject,
        }),
    });
    await goBack();
    expect(shown()).toBe("b");
    if (leave) await useFilesStore.getState().discardUnsavedAndLeave();
    else {
      useFilesStore.getState().dismissSaveBlocked();
      await open("c");
    }
    expect([shown(), wayBack()?.name]).toEqual(expected);
  });

  it("stays where it is when the project cannot be left", async () => {
    useLibraryLayoutStore.getState().open(PHD);
    await open("a");
    mocks.refuse = true;
    await goHome();
    expect([shown(), place(), wayBack()?.name]).toEqual(["a", PHD, "PhD"]);
    expect(useHomeViewStore.getState().queuedPageAfterProjectClose).toBeNull();
  });

  it("keeps its trail over a reload, in this window only", async () => {
    useLibraryLayoutStore.getState().open(PHD);
    await open("a");
    await open("b");
    const kept = JSON.parse(sessionStorage.getItem("oleafly.project-trail") ?? "{}");
    expect(kept).toMatchObject({ current: "b", stops: [{ kind: "home", place: PHD }, { kind: "project", id: "a" }] });
    expect(localStorage.getItem("oleafly.project-trail")).toBeNull();
    useFilesStore.setState({ projectId: null });
    useProjectTrailStore.setState(kept);
    await open("b");
    expect(wayBack()?.name).toBe("Paper a");
  });

  it.each([
    [{ current: "b", stops: [{ kind: "project", id: "a" }] }, "b"],
    [{ current: 3, stops: [] }, null],
    [{ current: "b", stops: "a" }, null],
    [null, null],
  ])("starts again when what it kept is not a trail: %j", async (kept, current) => {
    sessionStorage.setItem("oleafly.project-trail", JSON.stringify(kept));
    vi.resetModules();
    const fresh = await import("./project-trail");
    expect(fresh.useProjectTrailStore.getState().current).toBe(current);
  });

  it("never remembers more than twenty steps", async () => {
    for (let step = 0; step < 60; step += 1) await open(["a", "b", "c"][step % 3]);
    expect(useProjectTrailStore.getState().stops).toHaveLength(20);
  });
});
