// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFilesStore } from "@/store/files";
import { useForgeAccountsStore } from "@/store/forge-accounts";
import { useSettingsStore } from "@/store/settings";

const mocks = vi.hoisted(() => ({
  libraryRoot: vi.fn(),
  libraryStorageSummary: vi.fn(),
  listRecycledProjects: vi.fn(),
  restoreRecycledProject: vi.fn(),
  permanentlyDeleteRecycledProject: vi.fn(),
  recycleProject: vi.fn(),
  refreshProjects: vi.fn(),
  closeProject: vi.fn(),
  getConfig: vi.fn(),
  setConfig: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri")>()),
  appVersion: () => Promise.resolve("0.4.3"),
  libraryRoot: mocks.libraryRoot,
  libraryStorageSummary: mocks.libraryStorageSummary,
  listRecycledProjects: mocks.listRecycledProjects,
  restoreRecycledProject: mocks.restoreRecycledProject,
  permanentlyDeleteRecycledProject: mocks.permanentlyDeleteRecycledProject,
  recycleProject: mocks.recycleProject,
  getConfig: mocks.getConfig,
  setConfig: mocks.setConfig,
}));
vi.mock("@/components/layout/UpdateChecker", () => ({
  UpdateChecker: () => null,
}));
vi.mock("@/lib/theme", () => ({
  useTheme: () => ({
    preference: "dark",
    theme: "dark",
    setPreference: vi.fn(),
    toggleTheme: vi.fn(),
  }),
}));

import { SettingsModal } from "./SettingsModal";

const storageSummary = {
  total_bytes: 23,
  projects_bytes: 10,
  source_bytes: 4,
  image_bytes: 1,
  pdf_bytes: 1,
  git_bytes: 2,
  build_bytes: 2,
  recycle_bin_bytes: 8,
  app_data_bytes: 5,
  project_count: 1,
  recycled_project_count: 1,
  file_count: 8,
  directory_count: 4,
  image_count: 1,
  pdf_count: 1,
  unreadable_entries: 0,
  linked_folders_bytes: 0,
  linked_folder_count: 0,
  document_bytes: 2,
  media_bytes: 0,
  data_bytes: 1,
  other_project_bytes: 1,
  tex_distribution_bytes: 0,
  agents_bytes: 0,
  research_tasks_bytes: 0,
  tools_bytes: 0,
  checkpoints_bytes: 0,
  compile_cache_bytes: 0,
};

const recycledProject = {
  id: "123-0-paper",
  project_id: "paper",
  name: "Research paper",
  deleted_at: 1_700_000_000,
  size_bytes: 8,
};

async function openRecycleBin() {
  fireEvent.click(await screen.findByTestId("recycle-bin-toggle"));
}

describe("Settings Data Storage recycle bin", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.setPointerCapture = vi.fn();
    Element.prototype.releasePointerCapture = vi.fn();
    mocks.libraryRoot.mockResolvedValue("/tmp/.oleafly/projects");
    mocks.libraryStorageSummary.mockResolvedValue(storageSummary);
    mocks.listRecycledProjects.mockResolvedValue([recycledProject]);
    mocks.restoreRecycledProject.mockResolvedValue("paper");
    mocks.permanentlyDeleteRecycledProject.mockResolvedValue(undefined);
    mocks.recycleProject.mockResolvedValue(undefined);
    mocks.refreshProjects.mockResolvedValue(undefined);
    mocks.closeProject.mockResolvedValue(undefined);
    mocks.getConfig.mockResolvedValue({
      checkpoints_enabled: true,
      checkpoint_notifications: true,
    });
    mocks.setConfig.mockResolvedValue(undefined);
    useFilesStore.setState({
      projectId: null,
      projects: [
        {
          id: "active-paper",
          name: "Active paper",
          main_doc: "main.tex",
          engine: "tectonic",
          kind: "document",
          created_at: 1,
          updated_at: 1,
          color: "",
          has_preview: false,
          exports: [],
          forked_from: null,
          recovery_pending: false,
        },
      ],
      refreshProjects: mocks.refreshProjects,
      closeProject: mocks.closeProject,
    });
    useForgeAccountsStore.setState({ status: "ready", accounts: [], checks: {}, error: null });
    useSettingsStore.setState({
      settingsOpen: true,
      settingsInitialSection: "data",
    });
  });

  it("lists recycled projects and restores them", async () => {
    render(<SettingsModal />);
    await openRecycleBin();

    expect(
      await screen.findByRole("heading", { name: "Recycle Bin" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("Research paper")).toBeInTheDocument();
    expect(screen.getByText(/no automatic cleanup/i)).toBeInTheDocument();
    expect(screen.getByText("Set up Git hosting →")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Restore" }));

    await waitFor(() => {
      expect(mocks.restoreRecycledProject).toHaveBeenCalledWith("123-0-paper");
      expect(mocks.refreshProjects).toHaveBeenCalledOnce();
    });
  });

  it("requires confirmation before permanent deletion", async () => {
    render(<SettingsModal />);
    await openRecycleBin();
    await screen.findByText("Research paper");

    fireEvent.click(
      screen.getByRole("button", {
        name: "Permanently delete Research paper",
      }),
    );
    const confirmation = screen.getByRole("alertdialog");
    expect(confirmation).toHaveTextContent(
      "This action cannot be undone.",
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Delete permanently" }),
    );

    await waitFor(() => {
      expect(mocks.permanentlyDeleteRecycledProject).toHaveBeenCalledWith(
        "123-0-paper",
      );
    });
  });

  it("requires confirmation before clearing every recycled project", async () => {
    const secondProject = {
      ...recycledProject,
      id: "124-0-notes",
      project_id: "notes",
      name: "Research notes",
    };
    mocks.listRecycledProjects.mockResolvedValue([recycledProject, secondProject]);

    render(<SettingsModal />);

    await openRecycleBin();
    await screen.findByText("Research paper");

    fireEvent.click(screen.getByRole("button", { name: "Empty Trash" }));
    expect(mocks.permanentlyDeleteRecycledProject).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "This action cannot be undone.",
    );
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Empty Trash" }));

    await waitFor(() => {
      expect(mocks.permanentlyDeleteRecycledProject).toHaveBeenNthCalledWith(
        1,
        "123-0-paper",
      );
      expect(mocks.permanentlyDeleteRecycledProject).toHaveBeenNthCalledWith(
        2,
        "124-0-notes",
      );
    });
  });

  it("hides Git hosting setup guidance once an account is connected", async () => {
    useForgeAccountsStore.setState({
      status: "ready",
      accounts: [
        {
          base: "https://gitlab.com",
          kind: "gitlab",
          login: "researcher",
          name: "Researcher",
          auth: "token",
          addedAt: 1,
        },
      ],
    });

    render(<SettingsModal />);
    await screen.findByRole("heading", { name: "Recycle Bin" });

    expect(screen.queryByText("Set up Git hosting →")).not.toBeInTheDocument();
  });

  it("confirms before moving every project to the Recycle Bin", async () => {
    render(<SettingsModal />);
    await screen.findByRole("heading", { name: "Danger zone" });

    fireEvent.click(screen.getByRole("button", { name: "Delete all" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "You can restore projects individually afterward.",
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Delete all projects" }),
    );

    await waitFor(() => {
      expect(mocks.recycleProject).toHaveBeenCalledWith("active-paper");
    });
  });

  it("skips a project that already left the library when moving every project", async () => {
    const notFound = `@oleafly/error:${JSON.stringify({ code: "project.not_found", params: {}, detail: null })}`;
    const [active] = useFilesStore.getState().projects;
    useFilesStore.setState({
      projects: [{ ...active, id: "gone-paper", name: "Gone paper" }, active],
    });
    mocks.recycleProject.mockImplementation((projectId: string) =>
      projectId === "gone-paper" ? Promise.reject(notFound) : Promise.resolve(undefined),
    );
    render(<SettingsModal />);
    await screen.findByRole("heading", { name: "Danger zone" });

    fireEvent.click(screen.getByRole("button", { name: "Delete all" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Delete all projects" }),
    );

    await waitFor(() => {
      expect(mocks.recycleProject).toHaveBeenCalledWith("active-paper");
    });
    expect(mocks.refreshProjects).toHaveBeenCalled();
  });

  it("counts and moves only library projects when moving every project", async () => {
    const [active] = useFilesStore.getState().projects;
    useFilesStore.setState({
      projects: [
        {
          ...active,
          id: "linked-0123456789abcdef0123456789abcdef",
          name: "Thesis",
          location: { kind: "linked", display_path: "~/Desktop/thesis", availability: "unknown" },
        },
        active,
      ],
    });
    render(<SettingsModal />);
    await screen.findByRole("heading", { name: "Danger zone" });

    fireEvent.click(screen.getByRole("button", { name: "Delete all" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Delete all 1 project?");
    fireEvent.click(
      screen.getByRole("button", { name: "Delete all projects" }),
    );

    await waitFor(() => {
      expect(mocks.recycleProject).toHaveBeenCalledWith("active-paper");
    });
    expect(mocks.recycleProject).toHaveBeenCalledTimes(1);
  });

  it("labels the count as projects and notes and leaves notes out of delete all while Notes is on", async () => {
    const [active] = useFilesStore.getState().projects;
    useFilesStore.setState({
      projects: [{ ...active, id: "idea", name: "Idea", kind: "note", main_doc: "note.md" }, active],
    });
    useSettingsStore.setState({ notes: true });
    try {
      render(<SettingsModal />);
      await screen.findByText(/across the Oleafly data folder/);
      expect(screen.getByText("Projects and notes")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Delete all" }));
      expect(screen.getByRole("alertdialog")).toHaveTextContent("Delete all 1 project?");
      fireEvent.click(screen.getByRole("button", { name: "Delete all projects" }));
      await waitFor(() => {
        expect(mocks.recycleProject).toHaveBeenCalledWith("active-paper");
      });
      expect(mocks.recycleProject).not.toHaveBeenCalledWith("idea");
    } finally {
      useSettingsStore.setState({ notes: false });
    }
  });

  it("shows what Oleafly keeps for folders opened in place", async () => {
    mocks.libraryStorageSummary.mockResolvedValue({
      ...storageSummary,
      linked_folder_count: 2,
      linked_folders_bytes: 2048,
    });
    render(<SettingsModal />);
    const label = await screen.findByText("Opened folders");
    expect(label.closest("li")).toHaveTextContent("2 KB");
    fireEvent.mouseEnter(label);
    expect(await screen.findByText(/for 2 opened folders/)).toBeInTheDocument();
  });

  it("says nothing about opened folders when there are none", async () => {
    render(<SettingsModal />);
    await screen.findByRole("heading", { name: "Recycle Bin" });
    await screen.findByText(/across the Oleafly data folder/);
    expect(screen.queryByText(/opened folder/i)).not.toBeInTheDocument();
  });

  it("blurs the library folder path and leaves sizes and counts clear", async () => {
    mocks.libraryStorageSummary.mockResolvedValue({ ...storageSummary, unreadable_entries: 3 });
    mocks.listRecycledProjects.mockResolvedValue([{ ...recycledProject, size_bytes: 2048 }]);
    render(<SettingsModal />);
    await openRecycleBin();
    await screen.findByText("23 B across the Oleafly data folder");
    await screen.findByText(/^Deleted .+ · 2 KB$/);
    await screen.findByText("3 inaccessible items were excluded.");
    const folder = screen.getByText("/tmp/.oleafly/projects");
    expect(folder).toHaveAttribute("data-settings-path");
    expect(folder).toHaveAttribute("tabindex", "0");
    expect(document.querySelectorAll("[data-settings-path]")).toHaveLength(1);
  });

  it("removes a restored project right away without waiting on storage scan and drops stale recycle reads", async () => {
    const secondProject = {
      ...recycledProject,
      id: "124-0-openintro",
      project_id: "openintro",
      name: "OpenIntro Statistics",
      size_bytes: 120,
    };
    let resolveStaleList!: (value: typeof recycledProject[]) => void;
    const staleListPromise = new Promise<typeof recycledProject[]>((resolve) => {
      resolveStaleList = resolve;
    });
    const slowSummary = new Promise<typeof storageSummary>(() => {});
    mocks.libraryStorageSummary
      .mockResolvedValueOnce({ ...storageSummary, recycle_bin_bytes: 128, recycled_project_count: 2 })
      .mockReturnValue(slowSummary);
    mocks.listRecycledProjects
      .mockResolvedValueOnce([recycledProject, secondProject])
      .mockReturnValueOnce(staleListPromise)
      .mockResolvedValue([]);

    render(<SettingsModal />);
    await openRecycleBin();
    await screen.findByText("OpenIntro Statistics");

    const restoreButtons = screen.getAllByRole("button", { name: "Restore" });
    fireEvent.click(restoreButtons[0]);

    await waitFor(() => {
      expect(screen.queryByText("Research paper")).not.toBeInTheDocument();
    });
    expect(screen.getByText("OpenIntro Statistics")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Restore" }));

    await waitFor(() => {
      expect(screen.queryByText("OpenIntro Statistics")).not.toBeInTheDocument();
    });

    resolveStaleList([secondProject]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByText("OpenIntro Statistics")).not.toBeInTheDocument();
  });

  it("ignores rapid duplicate restore clicks before the button disables", async () => {
    let resolveRestore!: (value: string) => void;
    mocks.restoreRecycledProject.mockReturnValue(
      new Promise<string>((resolve) => {
        resolveRestore = resolve;
      }),
    );

    render(<SettingsModal />);
    await openRecycleBin();
    await screen.findByText("Research paper");

    const restoreButton = screen.getByRole("button", { name: "Restore" });
    fireEvent.click(restoreButton);
    fireEvent.click(restoreButton);

    expect(mocks.restoreRecycledProject).toHaveBeenCalledTimes(1);
    resolveRestore("paper");
    await waitFor(() => {
      expect(screen.queryByText("Research paper")).not.toBeInTheDocument();
    });
  });

  it("removes a permanently deleted project immediately even while storage summary is still scanning", async () => {
    mocks.libraryStorageSummary
      .mockResolvedValueOnce(storageSummary)
      .mockReturnValue(new Promise<typeof storageSummary>(() => {}));
    mocks.listRecycledProjects
      .mockResolvedValueOnce([recycledProject])
      .mockResolvedValue([]);

    render(<SettingsModal />);
    await openRecycleBin();
    await screen.findByText("Research paper");

    fireEvent.click(screen.getByRole("button", { name: "Permanently delete Research paper" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));

    await waitFor(() => {
      expect(screen.queryByText("Research paper")).not.toBeInTheDocument();
    });
  });
});
