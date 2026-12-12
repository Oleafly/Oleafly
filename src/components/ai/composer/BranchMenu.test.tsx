// @vitest-environment jsdom
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GitWorkspaceSnapshot } from "@oleafly/backend-port";
import { beginChatRun, endChatRun } from "@/components/ai/chat-run-registry";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import type { AcpSession } from "@/lib/acp";
import { useAcpSessionsStore } from "@/store/acp-sessions";

const mocks = vi.hoisted(() => ({
  snapshot: vi.fn<(projectId: string) => Promise<GitWorkspaceSnapshot>>(),
  checkout: vi.fn(),
  create: vi.fn(),
  mutation: vi.fn(),
}));

vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri")>()),
  gitWorkspaceSnapshot: mocks.snapshot,
  gitCheckoutBranch: mocks.checkout,
  gitCreateBranch: mocks.create,
}));

import { useFilesStore } from "@/store/files";
import { BranchMenu } from "./BranchMenu";

const text = enShell.sourceControl;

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

function show(projectId = "p1") {
  const user = userEvent.setup();
  render(
    <BranchMenu projectId={projectId}>
      <button type="button">{"Branch main"}</button>
    </BranchMenu>,
  );
  return user;
}

async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Branch main" }));
  const menu = screen.getByRole("menu");
  await within(menu).findByRole("menuitem", { name: "draft" });
  return menu;
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.snapshot.mockResolvedValue(snapshot());
  mocks.checkout.mockResolvedValue({ projectId: "p1", generation: 2, changed_paths: [], deleted_paths: [] });
  mocks.create.mockResolvedValue("fix");
  mocks.mutation.mockImplementation(async (_projectId: string, action: (generation: number) => Promise<unknown>) =>
    action(1),
  );
  useFilesStore.setState({ runExternalProjectMutation: mocks.mutation });
  useAcpSessionsStore.setState({ sessions: {} });
});

afterEach(() => {
  useAcpSessionsStore.setState({ sessions: {} });
});

describe("BranchMenu in the strip", () => {
  it("reads the project's branches when opened and tags the current one and the one in a worktree", async () => {
    const user = show();
    expect(mocks.snapshot).not.toHaveBeenCalled();
    const menu = await openMenu(user);
    expect(mocks.snapshot).toHaveBeenCalledWith("p1");
    expect(within(menu).getByRole("menuitem", { name: `main ${text.currentBranchTag}` })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: `figures ${text.worktreeBranchTag}` })).toBeInTheDocument();
  });

  it("switches with Source Control's handling of open files and closes once the branch is checked out", async () => {
    const user = show();
    const menu = await openMenu(user);
    await user.click(within(menu).getByRole("menuitem", { name: "draft" }));
    expect(mocks.mutation).toHaveBeenCalledWith("p1", expect.any(Function));
    expect(mocks.checkout).toHaveBeenCalledWith("p1", "draft", 1);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("keeps the menu open with Git's answer when a dirty tree stops the switch", async () => {
    mocks.mutation.mockRejectedValue(new Error("error: Your local changes to main.tex would be overwritten by checkout"));
    const user = show();
    const menu = await openMenu(user);
    await user.click(within(menu).getByRole("menuitem", { name: "draft" }));
    expect(await within(screen.getByRole("menu")).findByRole("alert")).toHaveTextContent("would be overwritten");
  });

  it("blocks switching while an assistant runs in the project, but not for a run in another project", async () => {
    const run = beginChatRun(new AbortController(), "p1", "tab-1");
    const user = show();
    let menu = await openMenu(user);
    expect(within(menu).getByText(enAi.composer.lockedWhileRunning)).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "draft" })).toHaveAttribute("aria-disabled", "true");
    expect(within(menu).getByRole("menuitem", { name: text.createBranch })).not.toHaveAttribute("aria-disabled");

    act(() => endChatRun(run));
    expect(within(menu).queryByText(enAi.composer.lockedWhileRunning)).toBeNull();
    const elsewhere = beginChatRun(new AbortController(), "p2", "tab-2");
    menu = screen.getByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "draft" })).not.toHaveAttribute("aria-disabled");
    act(() => endChatRun(elsewhere));
  });

  it("blocks switching while a CLI agent's turn runs in the project", async () => {
    act(() =>
      useAcpSessionsStore.setState({
        sessions: { s1: { id: "s1", projectId: "p1", status: "running" } as AcpSession },
      }),
    );
    const user = show();
    const menu = await openMenu(user);
    expect(within(menu).getByText(enAi.composer.lockedWhileRunning)).toBeInTheDocument();
    act(() =>
      useAcpSessionsStore.setState({
        sessions: { s1: { id: "s1", projectId: "p1", status: "ready" } as AcpSession },
      }),
    );
    expect(within(menu).queryByText(enAi.composer.lockedWhileRunning)).toBeNull();
  });

  it("asks for the merge to be finished before switching", async () => {
    mocks.snapshot.mockResolvedValue(snapshot({ operation: "merge" }));
    const user = show();
    const menu = await openMenu(user);
    expect(within(menu).getByText(text.finishMergeToSwitch)).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "draft" })).toHaveAttribute("aria-disabled", "true");
  });

  it("creates a branch from inside the menu and lists it afterwards", async () => {
    const user = show();
    const menu = await openMenu(user);
    await user.click(within(menu).getByRole("menuitem", { name: text.createBranch }));
    mocks.snapshot.mockResolvedValue(snapshot({ branches: ["main", "draft", "figures", "fix"] }));
    await user.keyboard("fix{Enter}");
    expect(mocks.create).toHaveBeenCalledWith("p1", "fix");
    expect(mocks.mutation).not.toHaveBeenCalled();
    expect(await within(screen.getByRole("menu")).findByRole("menuitem", { name: "fix" })).toBeInTheDocument();
  });
});
