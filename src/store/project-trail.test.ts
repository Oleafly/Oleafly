// @vitest-environment jsdom
import type { LibraryLayout } from "@oleafly/backend-port";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ refuse: false }));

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
import { rememberOrigin, useProjectTrailStore } from "./project-trail";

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
  useFilesStore.setState({
    projectId: null,
    projects: ["a", "b", "c"].map((id) => ({ id, name: `Paper ${id}` }) as ProjectInfo),
    openProject: async (id) => useFilesStore.setState({ projectId: id }),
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
    rememberOrigin();
    useHomeViewStore.getState().goTo("library");
    await open("a");
    expect(wayBack()?.name).toBe("Notes");
    await goBack();
    expect(useHomeViewStore.getState().page).toBe("notes");
    useHomeViewStore.getState().goTo("tools");
    await open("a");
    expect(wayBack()?.name).toBe("Oleafly Tools");
    await goHome();
    expect(useHomeViewStore.getState().page).toBe("library");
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

  it("never remembers more than twenty steps", async () => {
    for (let step = 0; step < 60; step += 1) await open(["a", "b", "c"][step % 3]);
    expect(useProjectTrailStore.getState().stops).toHaveLength(20);
  });
});
