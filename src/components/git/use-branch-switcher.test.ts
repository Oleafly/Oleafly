// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GitWorkspaceSnapshot } from "@oleafly/backend-port";

const mocks = vi.hoisted(() => ({
  snapshot: vi.fn<(projectId: string) => Promise<GitWorkspaceSnapshot>>(),
  checkout: vi.fn(),
  create: vi.fn(),
  mutation: vi.fn(),
}));

vi.mock("@/lib/tauri", () => ({
  gitWorkspaceSnapshot: mocks.snapshot,
  gitCheckoutBranch: mocks.checkout,
  gitCreateBranch: mocks.create,
}));

vi.mock("@/store/files", () => ({
  useFilesStore: { getState: () => ({ runExternalProjectMutation: mocks.mutation }) },
}));

import { GIT_CHANGED_EVENT } from "@/lib/source-control-events";
import { switchBranch, useBranchSwitcher } from "./use-branch-switcher";

const projectState = { projectId: "p1", generation: 4, changed_paths: [], deleted_paths: [] };

function snapshot(patch: Partial<GitWorkspaceSnapshot> = {}): GitWorkspaceSnapshot {
  return {
    initialized: true,
    branch: "main",
    remote: null,
    aheadBehind: { ahead: 0, behind: 0, has_upstream: false },
    operation: "idle",
    changes: [],
    conflicts: [],
    branches: ["main", "draft", "figures"],
    worktreeBranches: ["figures"],
    commits: [],
    ...patch,
  } as GitWorkspaceSnapshot;
}

const changed = vi.fn();

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.snapshot.mockResolvedValue(snapshot());
  mocks.checkout.mockResolvedValue(projectState);
  mocks.create.mockResolvedValue("draft-2");
  mocks.mutation.mockImplementation(async (_projectId: string, action: (generation: number) => Promise<unknown>) =>
    action(3),
  );
  changed.mockReset();
  window.addEventListener(GIT_CHANGED_EVENT, changed);
});

afterEach(() => {
  window.removeEventListener(GIT_CHANGED_EVENT, changed);
});

describe("useBranchSwitcher", () => {
  it("asks Git for the branches only while the menu is open, and again when Git changes", async () => {
    const { result, rerender } = renderHook(({ open }) => useBranchSwitcher("p1", open), { initialProps: { open: false } });
    expect(mocks.snapshot).not.toHaveBeenCalled();
    expect(result.current.list).toBeNull();

    rerender({ open: true });
    await waitFor(() =>
      expect(result.current.list).toEqual({
        branches: ["main", "draft", "figures"],
        current: "main",
        worktrees: ["figures"],
        merging: false,
      }),
    );
    mocks.snapshot.mockResolvedValue(snapshot({ branches: ["main", "draft", "figures", "review"] }));
    act(() => window.dispatchEvent(new Event(GIT_CHANGED_EVENT)));
    await waitFor(() => expect(result.current.list?.branches).toContain("review"));

    rerender({ open: false });
    act(() => window.dispatchEvent(new Event(GIT_CHANGED_EVENT)));
    expect(mocks.snapshot).toHaveBeenCalledTimes(2);
  });

  it("reports an unfinished merge or conflicts, and reads a snapshot without worktree data as none", async () => {
    mocks.snapshot.mockResolvedValue(
      snapshot({ operation: "idle", conflicts: [{ path: "a.tex", status: "UU" }], worktreeBranches: undefined }),
    );
    const { result } = renderHook(() => useBranchSwitcher("p1", true));
    await waitFor(() => expect(result.current.list).toMatchObject({ merging: true, worktrees: [] }));
  });

  it("switches through the project's external mutation, which saves open files first, and tells the app Git changed", async () => {
    const { result } = renderHook(() => useBranchSwitcher("p1", true));
    let done = false;
    await act(async () => {
      done = await result.current.checkout("draft");
    });
    expect(done).toBe(true);
    expect(mocks.mutation).toHaveBeenCalledWith("p1", expect.any(Function));
    expect(mocks.checkout).toHaveBeenCalledWith("p1", "draft", 3);
    expect(changed).toHaveBeenCalled();
    expect(result.current).toMatchObject({ busy: false, error: null });
  });

  it("keeps Git's refusal as the error and runs one action at a time", async () => {
    let refuse!: (error: Error) => void;
    mocks.mutation.mockReturnValueOnce(new Promise((_, reject) => { refuse = reject; }));
    const { result } = renderHook(() => useBranchSwitcher("p1", true));
    let first!: Promise<boolean>;
    act(() => {
      first = result.current.checkout("draft");
    });
    await waitFor(() => expect(result.current.busy).toBe(true));
    await expect(result.current.create("other")).resolves.toBe(false);
    expect(mocks.create).not.toHaveBeenCalled();
    await act(async () => refuse(new Error("error: Your local changes would be overwritten by checkout")));
    await expect(first).resolves.toBe(false);
    expect(result.current.busy).toBe(false);
    expect(result.current.error).toContain("would be overwritten");
    expect(changed).not.toHaveBeenCalled();
  });

  it("creates a branch without switching to it", async () => {
    const { result } = renderHook(() => useBranchSwitcher("p1", true));
    await act(async () => {
      await result.current.create("draft-2");
    });
    expect(mocks.create).toHaveBeenCalledWith("p1", "draft-2");
    expect(mocks.mutation).not.toHaveBeenCalled();
    expect(changed).toHaveBeenCalled();
  });

  it("shows why the branches could not be read, clears it when opened again, and forgets another project's list", async () => {
    mocks.snapshot.mockRejectedValueOnce(new Error("not a git repository"));
    const { result, rerender } = renderHook(({ projectId, open }) => useBranchSwitcher(projectId, open), {
      initialProps: { projectId: "p1" as string | null, open: true },
    });
    await waitFor(() => expect(result.current.error).toContain("not a git repository"));
    rerender({ projectId: "p1", open: false });
    rerender({ projectId: "p1", open: true });
    await waitFor(() => expect(result.current.list?.current).toBe("main"));
    expect(result.current.error).toBeNull();

    rerender({ projectId: "p2", open: true });
    expect(result.current.list).toBeNull();
    rerender({ projectId: null, open: true });
    await expect(result.current.checkout("draft")).resolves.toBe(false);
  });
});

describe("switchBranch", () => {
  it("hands the checkout's project state to the mutation so open editors reload", async () => {
    await expect(switchBranch("p1", "draft")).resolves.toEqual({ projectState });
  });
});
