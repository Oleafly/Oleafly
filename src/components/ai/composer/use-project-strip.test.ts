// @vitest-environment jsdom
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import { createElement, Fragment } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_BOOK_COLOR } from "@/components/library/Book";
import en from "@/i18n/locales/en/ai.json" with { type: "json" };
import type { ProjectInfo } from "@/lib/tauri";

const mocks = vi.hoisted(() => ({ branch: vi.fn<(projectId: string) => Promise<string>>() }));

vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri")>()),
  gitCurrentBranch: mocks.branch,
}));

const files = vi.hoisted(() => ({
  projectId: "p1" as string | null,
  projectName: "Thesis",
  projects: [] as ProjectInfo[],
}));

vi.mock("@/store/files", () => ({
  useFilesStore: Object.assign((selector: (state: typeof files) => unknown) => selector(files), {
    getState: () => files,
  }),
}));

import { useFolderAccessStore } from "@/store/folder-access";
import { useGitStatusStore } from "@/store/git-status";
import { useProjectAvailabilityStore } from "@/store/project-availability";
import { useProjectColorsStore } from "@/store/project-colors";
import { AgentTabFrameContext } from "@/components/ai/tabs/agent-tab-frame";
import { useProjectStripItems } from "./use-project-strip";

function project(patch: Partial<ProjectInfo> = {}): ProjectInfo {
  return {
    id: "p1",
    name: "Thesis",
    main_doc: "main.tex",
    kind: "latex",
    created_at: 0,
    updated_at: 0,
    has_preview: false,
    exports: [],
    forked_from: null,
    recovery_pending: false,
    location: { kind: "linked", display_path: "/work/papers/thesis-2026", availability: "ok" },
    ...patch,
  };
}

function labels(items: readonly { label: string }[]) {
  return items.map((item) => item.label);
}

function coverOf(items: readonly { mark?: unknown }[]): string | null {
  const view = render(createElement(Fragment, null, items[0]?.mark as never));
  const color = view.container.querySelector("[data-project-cover]")?.getAttribute("data-project-cover") ?? null;
  view.unmount();
  return color;
}

beforeEach(async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  files.projectId = "p1";
  files.projectName = "Thesis";
  files.projects = [project()];
  mocks.branch.mockReset().mockResolvedValue("main");
  useGitStatusStore.setState({ projectId: null, changes: [], count: 0 });
  useFolderAccessStore.getState().reset("p1");
  useProjectColorsStore.setState({ colors: {} });
});

afterEach(() => {
  useProjectAvailabilityStore.getState().reset(null);
});

describe("useProjectStripItems", () => {
  it("shows the project's cover and name with the folder path in the tooltip, and the branch as a menu", async () => {
    const { result } = renderHook(() => useProjectStripItems("p1"));
    await waitFor(() => expect(labels(result.current)).toEqual(["Thesis", "main"]));

    const [folder, branch] = result.current;
    expect(folder).toMatchObject({ align: "start", tooltip: "/work/papers/thesis-2026" });
    expect(folder.icon).toBeUndefined();
    expect(folder.menu).toBeUndefined();
    expect(coverOf(result.current)).toBe(DEFAULT_BOOK_COLOR);
    const named = en.composer.branch.replace("{{branch}}", "main");
    expect(branch).toMatchObject({ align: "end", truncate: "middle", ariaLabel: named, tooltip: named });
    expect(mocks.branch).toHaveBeenCalledWith("p1");

    render(createElement(Fragment, null, branch.menu?.(createElement("button", { type: "button" }, "main"))));
    expect(screen.getByRole("button", { name: "main" })).toHaveAttribute("aria-haspopup", "menu");
  });

  it("paints the cover in the project's own colour, and in the colour chosen for it in the Library", async () => {
    files.projects = [project({ color: "#fde4cf" })];
    const own = renderHook(() => useProjectStripItems("p1"));
    await waitFor(() => expect(labels(own.result.current)).toEqual(["Thesis", "main"]));
    expect(coverOf(own.result.current)).toBe("#fde4cf");

    act(() => useProjectColorsStore.setState({ colors: { p1: "#b9fbc0" } }));
    expect(coverOf(own.result.current)).toBe("#b9fbc0");
  });

  it("shows only the project outside a Git repository, without a tooltip for a library project", async () => {
    mocks.branch.mockRejectedValue(new Error("Git repository is not initialized."));
    files.projects = [project({ location: { kind: "library" } })];
    const { result } = renderHook(() => useProjectStripItems("p1"));
    await waitFor(() => expect(mocks.branch).toHaveBeenCalled());
    await act(async () => {});
    expect(labels(result.current)).toEqual(["Thesis"]);
    expect(result.current[0].tooltip).toBeUndefined();
  });

  it("reads the branch again when Git status changes, on window focus and after a branch action", async () => {
    const { result } = renderHook(() => useProjectStripItems("p1"));
    await waitFor(() => expect(labels(result.current)).toEqual(["Thesis", "main"]));

    mocks.branch.mockResolvedValue("draft");
    act(() => useGitStatusStore.getState().apply("p1", [{ path: "a.tex", status: "M", staged: false, conflict: false }]));
    await waitFor(() => expect(labels(result.current)).toEqual(["Thesis", "draft"]));

    mocks.branch.mockResolvedValue("review");
    act(() => window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(labels(result.current)).toEqual(["Thesis", "review"]));

    mocks.branch.mockResolvedValue("final");
    act(() => window.dispatchEvent(new Event("oleafly:git-changed")));
    await waitFor(() => expect(labels(result.current)).toEqual(["Thesis", "final"]));
  });

  it("names the open project before the library lists it, and nothing for a project with no name to show", async () => {
    files.projects = [];
    const open = renderHook(() => useProjectStripItems("p1"));
    await waitFor(() => expect(labels(open.result.current)).toEqual(["Thesis", "main"]));
    expect(open.result.current[0].tooltip).toBeUndefined();
    expect(coverOf(open.result.current)).toBe(DEFAULT_BOOK_COLOR);

    files.projectName = "";
    expect(renderHook(() => useProjectStripItems("p1")).result.current).toEqual([]);
    expect(renderHook(() => useProjectStripItems("p2")).result.current).toEqual([]);
  });

  it("leaves the branch out when Git names none", async () => {
    mocks.branch.mockResolvedValue("  \n");
    const { result } = renderHook(() => useProjectStripItems("p1"));

    await waitFor(() => expect(mocks.branch).toHaveBeenCalled());
    await act(async () => {});
    expect(labels(result.current)).toEqual(["Thesis"]);
  });

  it("asks Git nothing while the project folder is missing", async () => {
    useProjectAvailabilityStore.getState().reset("p1");
    useProjectAvailabilityStore.getState().report("p1", "missing");
    const { result } = renderHook(() => useProjectStripItems("p1"));

    act(() => window.dispatchEvent(new Event("focus")));
    await act(async () => {});
    expect(mocks.branch).not.toHaveBeenCalled();
    expect(labels(result.current)).toEqual(["Thesis"]);
  });

  it("keeps the newest branch when an older answer comes back late, and only reads again for its own project's changes", async () => {
    let answerFirst!: (branch: string) => void;
    mocks.branch.mockReturnValueOnce(new Promise((resolve) => { answerFirst = resolve; })).mockResolvedValue("draft");
    const { result } = renderHook(() => useProjectStripItems("p1"));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

    act(() => window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(labels(result.current)).toEqual(["Thesis", "draft"]));
    await act(async () => answerFirst("main"));
    expect(labels(result.current)).toEqual(["Thesis", "draft"]);

    act(() => useGitStatusStore.getState().apply("p2", [{ path: "a.tex", status: "M", staged: false, conflict: false }]));
    expect(mocks.branch).toHaveBeenCalledTimes(2);
  });

  it("reads the branch once for every strip that asks at the same moment", async () => {
    const strips = [0, 1, 2].map(() => renderHook(() => useProjectStripItems("p1")));
    await waitFor(() => expect(strips.map(({ result }) => labels(result.current))).toEqual([
      ["Thesis", "main"],
      ["Thesis", "main"],
      ["Thesis", "main"],
    ]));
    expect(mocks.branch).toHaveBeenCalledTimes(1);

    mocks.branch.mockResolvedValue("draft");
    act(() => window.dispatchEvent(new Event("oleafly:git-changed")));
    await waitFor(() => expect(labels(strips[2].result.current)).toEqual(["Thesis", "draft"]));
    expect(mocks.branch).toHaveBeenCalledTimes(2);
  });

  it("leaves the branch of a hidden agent tab alone until the tab is shown again", async () => {
    const frame = { tabId: "t1", shown: true };
    const { result, rerender } = renderHook(() => useProjectStripItems("p1"), {
      wrapper: ({ children }) => createElement(AgentTabFrameContext.Provider, { value: { ...frame } }, children),
    });
    await waitFor(() => expect(labels(result.current)).toEqual(["Thesis", "main"]));

    frame.shown = false;
    rerender();
    mocks.branch.mockResolvedValue("draft");
    act(() => window.dispatchEvent(new Event("focus")));
    act(() => window.dispatchEvent(new Event("oleafly:git-changed")));
    await act(async () => {});
    expect(mocks.branch).toHaveBeenCalledTimes(1);
    expect(labels(result.current)).toEqual(["Thesis", "main"]);

    frame.shown = true;
    rerender();
    await waitFor(() => expect(labels(result.current)).toEqual(["Thesis", "draft"]));
    expect(mocks.branch).toHaveBeenCalledTimes(2);
  });

  it("runs no Git command for a folder that is not trusted, and shows nothing without a project", async () => {
    useFolderAccessStore.setState({ projectId: "p1", trust: { trusted: false } as never });
    const restricted = renderHook(() => useProjectStripItems("p1"));
    await act(async () => {});
    expect(mocks.branch).not.toHaveBeenCalled();
    expect(labels(restricted.result.current)).toEqual(["Thesis"]);

    const none = renderHook(() => useProjectStripItems(null));
    expect(none.result.current).toEqual([]);
  });
});
