// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLayoutEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { useToastStore } from "@/store/toast";
import { resetDisplayHomes, setDisplayHomes } from "@/lib/display-path";
import { cancelWord, confirmWord } from "@/lib/test-utils";

const mocks = vi.hoisted(() => ({
  checkpointDelete: vi.fn(),
  checkpointExport: vi.fn(),
  checkpointFiles: vi.fn(),
  checkpointImport: vi.fn(),
  checkpointInspect: vi.fn(),
  checkpointKeepLatest: vi.fn(),
  checkpointList: vi.fn(),
  checkpointReset: vi.fn(),
  checkpointRestore: vi.fn(),
  checkpointRevealStore: vi.fn(),
  checkpointSaveFile: vi.fn(),
  checkpointSetLabel: vi.fn(),
  checkpointStats: vi.fn(),
  pickOpenPath: vi.fn(),
  pickSavePath: vi.fn(),
  prepareExternalMutation: vi.fn(),
  applyProjectStateChanged: vi.fn(),
  notifyError: vi.fn(),
  logError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("@/lib/checkpoints", () => ({
  checkpointDelete: mocks.checkpointDelete,
  checkpointEngineLabel: (engine: string) => engine,
  checkpointExport: mocks.checkpointExport,
  checkpointFiles: mocks.checkpointFiles,
  checkpointImport: mocks.checkpointImport,
  checkpointInspect: mocks.checkpointInspect,
  checkpointKeepLatest: mocks.checkpointKeepLatest,
  checkpointList: mocks.checkpointList,
  checkpointReset: mocks.checkpointReset,
  checkpointRestore: mocks.checkpointRestore,
  checkpointRevealStore: mocks.checkpointRevealStore,
  checkpointSaveFile: mocks.checkpointSaveFile,
  checkpointSetLabel: mocks.checkpointSetLabel,
  checkpointStats: mocks.checkpointStats,
}));

vi.mock("@/lib/native-file-dialog", () => ({
  pickOpenPath: mocks.pickOpenPath,
  pickSavePath: mocks.pickSavePath,
}));

vi.mock("@/lib/log", () => ({ logError: mocks.logError }));

vi.mock("@/lib/toast", () => ({
  notifyError: mocks.notifyError,
  toast: { success: mocks.toastSuccess },
}));

import { CheckpointsPanel } from "./CheckpointsPanel";

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

const NOW = 1_777_000_220_000;

const checkpoints = [
  {
    snapshot_root: "root-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    completed_at_unix_ms: 1_777_000_100_000,
    engine: "Tectonic",
    toolchain_identity: "tectonic@0.15.0",
    main_document: "main.tex",
    output_hash: "output-11111111111111111111111111111111",
    file_count: 4,
    logical_bytes: 4096,
    label: null,
    number: 2,
  },
  {
    snapshot_root: "root-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    completed_at_unix_ms: 1_777_000_000_000,
    engine: "Typst",
    toolchain_identity: "typst@0.13.1",
    main_document: "paper.typ",
    output_hash: "output-22222222222222222222222222222222",
    file_count: 2,
    logical_bytes: 2048,
    label: null,
    number: 1,
  },
];

const newestFiles = [
  { path: "main.tex", bytes: 2048, content_hash: "hash-main", stored: true },
  { path: "project.json", bytes: 256, content_hash: "hash-project", stored: true },
  { path: "figures/plot.png", bytes: 1024, content_hash: "hash-plot", stored: true },
  { path: "scratch/notes.txt", bytes: 128, content_hash: "hash-notes", stored: false },
];

const stats = {
  checkpoint_count: 2,
  stored_pack_bytes: 2048,
  logical_bytes: 6144,
  reclaimable_bytes: 512,
};

const inspection = {
  store_path: "/data/checkpoints/project",
  catalog_path: "/data/checkpoints/project/catalog.sqlite",
  catalog_bytes: 8192,
  format_version: 3,
  lineage: "lineage-1234",
  table_counts: {
    checkpoints: 2,
    manifests: 2,
    packs: 1,
    chunks: 9,
    manifest_chunks: 4,
  },
  packs: [{ file_name: "pack-0001.pack", bytes: 2048, chunk_count: 9 }],
};

const restoredEvent = {
  projectId: "project",
  revision: 12,
  reason: "checkpoint_restore",
  filesChanged: true,
  mutationGeneration: 18,
};

async function openAdvanced(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByTestId("checkpoints-advanced-toggle"));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.notifyError.mockReset();
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  mocks.checkpointList.mockResolvedValue(checkpoints);
  mocks.checkpointStats.mockResolvedValue(stats);
  mocks.checkpointDelete.mockResolvedValue(undefined);
  mocks.checkpointExport.mockResolvedValue(undefined);
  mocks.checkpointFiles.mockResolvedValue(newestFiles);
  mocks.checkpointImport.mockResolvedValue(undefined);
  mocks.checkpointInspect.mockResolvedValue(inspection);
  mocks.checkpointKeepLatest.mockResolvedValue(undefined);
  mocks.checkpointReset.mockResolvedValue(undefined);
  mocks.checkpointRestore.mockResolvedValue(restoredEvent);
  mocks.checkpointRevealStore.mockResolvedValue(undefined);
  mocks.checkpointSetLabel.mockResolvedValue(checkpoints[0]);
  mocks.pickOpenPath.mockResolvedValue(null);
  mocks.pickSavePath.mockResolvedValue(null);
  mocks.prepareExternalMutation.mockResolvedValue(17);
  mocks.applyProjectStateChanged.mockResolvedValue(true);
  useSettingsStore.setState({ versioningOpen: true });
  useFilesStore.setState({
    projectId: "project",
    projectName: "Research draft",
    prepareExternalMutation: mocks.prepareExternalMutation,
    applyProjectStateChanged: mocks.applyProjectStateChanged,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  resetDisplayHomes();
});

describe("CheckpointsPanel timeline", () => {
  it("labels versions by their stored numbers and shows the newest on top", async () => {
    render(<CheckpointsPanel />);

    const timeline = await screen.findByTestId("checkpoint-timeline");
    const entries = within(timeline).getAllByTestId("checkpoint-entry");
    expect(entries).toHaveLength(2);
    expect(entries[0]).toHaveAttribute("data-version", "V2");
    expect(entries[0]).toHaveAttribute("data-root", checkpoints[0].snapshot_root);
    expect(entries[1]).toHaveAttribute("data-version", "V1");
    expect(entries[1]).toHaveAttribute("data-root", checkpoints[1].snapshot_root);

    expect(within(entries[0]).getByText("2 minutes ago")).toBeInTheDocument();
    expect(within(entries[0]).getByText(/Tectonic · main\.tex/)).toBeInTheDocument();
    expect(within(entries[0]).getByText("4 files")).toBeInTheDocument();
    expect(within(entries[0]).getByText("4 KB")).toBeInTheDocument();
    expect(
      within(entries[0]).getByText(new Date(checkpoints[0].completed_at_unix_ms).toLocaleString("en")),
    ).toBeInTheDocument();
    expect(within(entries[1]).getByText(/Typst · paper\.typ/)).toBeInTheDocument();

    expect(
      screen.getByText("One version per successful compile that changed the source."),
    ).toBeInTheDocument();
    expect(screen.getByText("Source only")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Restore V2" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete V1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show files for V2" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Copy checkpoint id root-aaa/ })).toBeInTheDocument();
    expect(screen.queryByLabelText("Always include")).toBeNull();
    expect(screen.queryByLabelText("Ignored")).toBeNull();
    expect(screen.queryByText(/commit/i)).not.toBeInTheDocument();
  });

  it("marks the checkpoint the project is on as current and keeps it through a rename", async () => {
    mocks.checkpointList.mockResolvedValue([checkpoints[0], { ...checkpoints[1], current: true }]);
    mocks.checkpointSetLabel.mockResolvedValue({ ...checkpoints[1], label: "Submitted" });
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    const timeline = await screen.findByTestId("checkpoint-timeline");
    const [newest, restored] = within(timeline).getAllByTestId("checkpoint-entry");
    expect(restored).toHaveAttribute("data-version", "V1");
    expect(restored).toHaveAttribute("aria-current", "true");
    expect(within(restored).getByTestId("checkpoint-current")).toHaveTextContent("Current");
    expect(newest).not.toHaveAttribute("aria-current");
    expect(within(newest).queryByTestId("checkpoint-current")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Edit label for V1" }));
    await user.type(screen.getByRole("textbox", { name: "Checkpoint label" }), "Submitted{Enter}");

    await waitFor(() =>
      expect(screen.getAllByTestId("checkpoint-entry")[1]).toHaveAttribute("data-label", "Submitted"),
    );
    expect(screen.getAllByTestId("checkpoint-entry")[1]).toHaveAttribute("aria-current", "true");
  });

  it("keeps a version's number when an older one is gone and names one without a number", async () => {
    mocks.checkpointList.mockResolvedValue([
      { ...checkpoints[0], number: 5 },
      { ...checkpoints[1], number: undefined },
    ]);
    render(<CheckpointsPanel />);

    const entries = await screen.findAllByTestId("checkpoint-entry");
    expect(entries[0]).toHaveAttribute("data-version", "V5");
    expect(entries[1]).toHaveAttribute("data-version", "Checkpoint");
    expect(screen.getByRole("button", { name: "Restore V5" })).toBeInTheDocument();
  });

  it("keeps the store details out of the basic view until Advanced is expanded", async () => {
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    const advanced = await screen.findByTestId("checkpoints-advanced-toggle");
    expect(advanced).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Reclaimable")).toBeNull();
    expect(screen.queryByLabelText("Archive password")).toBeNull();
    expect(screen.queryByRole("button", { name: "Keep latest" })).toBeNull();
    expect(mocks.checkpointInspect).not.toHaveBeenCalled();

    await user.click(advanced);

    expect(advanced).toHaveAttribute("aria-expanded", "true");
    await waitFor(() => expect(mocks.checkpointInspect).toHaveBeenCalledWith("project"));
    expect(screen.getByRole("heading", { name: "Overview" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Storage" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Archive" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Maintenance" })).toBeInTheDocument();

    const summary = screen.getByText("Reclaimable").closest("dl") as HTMLElement;
    const summaryValue = (term: string) =>
      within(within(summary).getByText(term).parentElement as HTMLElement).getByRole("definition");
    expect(summaryValue("Checkpoints")).toHaveTextContent("2");
    expect(summaryValue("Stored")).toHaveTextContent("2 KB");
    expect(summaryValue("Source size")).toHaveTextContent("6 KB");
    expect(summaryValue("Reclaimable")).toHaveTextContent("512 B");

    expect(await screen.findByText("/data/checkpoints/project")).toBeInTheDocument();
    expect(screen.getByLabelText("Archive password")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep latest" })).toBeInTheDocument();
  });

  it("reveals the catalog facts and pack table on demand", async () => {
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await openAdvanced(user);
    const inspect = await screen.findByRole("button", { name: "Inspect catalog" });
    await waitFor(() => expect(inspect).toBeEnabled());
    await user.click(inspect);

    expect(screen.getByText("/data/checkpoints/project/catalog.sqlite")).toBeInTheDocument();
    expect(screen.getByText("lineage-1234")).toBeInTheDocument();
    expect(screen.getByText("pack-0001.pack")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Show catalog files for V2" }));
    await waitFor(() =>
      expect(mocks.checkpointFiles).toHaveBeenCalledWith("project", checkpoints[0].snapshot_root),
    );
    expect(await screen.findByText("figures/plot.png")).toBeInTheDocument();
  });

  it("copies the full snapshot root from the short id button", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    render(<CheckpointsPanel />);

    await user.click(await screen.findByRole("button", { name: /Copy checkpoint id root-aaa/ }));

    expect(writeText).toHaveBeenCalledWith(checkpoints[0].snapshot_root);
  });

  it("shows a running publication and reloads once it lands", async () => {
    render(<CheckpointsPanel />);
    expect(await screen.findByTestId("checkpoint-timeline")).toBeInTheDocument();
    expect(mocks.checkpointList).toHaveBeenCalledTimes(1);

    act(() => useSettingsStore.getState().setCheckpointPublishingProjectId("project"));
    expect(screen.getByTestId("checkpoint-publishing")).toHaveTextContent(
      "Saving a checkpoint from the latest compile.",
    );

    act(() => {
      useSettingsStore.getState().setCheckpointPublishingProjectId(null);
      useSettingsStore.getState().bumpCheckpointsRevision();
    });

    await waitFor(() => expect(mocks.checkpointList).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId("checkpoint-publishing")).toBeNull();
  });

  it("ignores publication markers that belong to another project", async () => {
    render(<CheckpointsPanel />);
    expect(await screen.findByTestId("checkpoint-timeline")).toBeInTheDocument();

    act(() => useSettingsStore.getState().setCheckpointPublishingProjectId("elsewhere"));

    expect(screen.queryByTestId("checkpoint-publishing")).toBeNull();
  });

  it("reports a load failure and recovers on retry", async () => {
    mocks.checkpointList.mockRejectedValueOnce(new Error("offline"));
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't load checkpoints. Try again.",
    );
    expect(mocks.logError).toHaveBeenCalledWith("load checkpoints", expect.any(Error));

    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByTestId("checkpoint-timeline")).toBeInTheDocument();
  });
});

describe("CheckpointsPanel labels", () => {
  it("names a checkpoint inline and keeps the version as a tag", async () => {
    mocks.checkpointSetLabel.mockResolvedValue({ ...checkpoints[0], label: "Stable draft" });
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await user.click(await screen.findByRole("button", { name: "Edit label for V2" }));
    const input = screen.getByRole("textbox", { name: "Checkpoint label" });
    expect(input).toHaveAttribute("maxlength", "80");

    await user.type(input, "  Stable draft  ");
    confirmWord(input);
    cancelWord(input);
    expect(mocks.checkpointSetLabel).not.toHaveBeenCalled();
    expect(input).toBeInTheDocument();
    await user.type(input, "{Enter}");

    await waitFor(() =>
      expect(mocks.checkpointSetLabel).toHaveBeenCalledWith(
        "project",
        checkpoints[0].snapshot_root,
        "Stable draft",
      ),
    );
    const entry = screen.getAllByTestId("checkpoint-entry")[0];
    expect(entry).toHaveAttribute("data-label", "Stable draft");
    expect(entry).toHaveAttribute("data-version", "V2");
    expect(within(entry).getByText("Stable draft")).toBeInTheDocument();
    expect(within(entry).getByText("V2")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Checkpoint label" })).toBeNull();
    expect(screen.getByRole("button", { name: "Restore V2" })).toBeInTheDocument();
  });

  it("saves a label from the Save button as well", async () => {
    mocks.checkpointSetLabel.mockResolvedValue({ ...checkpoints[1], label: "Submitted" });
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await user.click(await screen.findByRole("button", { name: "Edit label for V1" }));
    await user.type(screen.getByRole("textbox", { name: "Checkpoint label" }), "Submitted");
    await user.click(screen.getByRole("button", { name: "Save label" }));

    await waitFor(() =>
      expect(mocks.checkpointSetLabel).toHaveBeenCalledWith(
        "project",
        checkpoints[1].snapshot_root,
        "Submitted",
      ),
    );
    expect(screen.getAllByTestId("checkpoint-entry")[1]).toHaveAttribute(
      "data-label",
      "Submitted",
    );
  });

  it("cancels an edit with Escape and with the Cancel button", async () => {
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await user.click(await screen.findByRole("button", { name: "Edit label for V2" }));
    await user.type(screen.getByRole("textbox", { name: "Checkpoint label" }), "Draft{Escape}");

    expect(screen.queryByRole("textbox", { name: "Checkpoint label" })).toBeNull();
    expect(mocks.checkpointSetLabel).not.toHaveBeenCalled();
    expect(screen.getAllByTestId("checkpoint-entry")[0]).not.toHaveAttribute("data-label");

    await user.click(screen.getByRole("button", { name: "Edit label for V2" }));
    await user.type(screen.getByRole("textbox", { name: "Checkpoint label" }), "Draft");
    await user.click(screen.getByRole("button", { name: "Cancel label editing" }));

    expect(screen.queryByRole("textbox", { name: "Checkpoint label" })).toBeNull();
    expect(mocks.checkpointSetLabel).not.toHaveBeenCalled();
  });

  it("clears a label and falls back to the version number", async () => {
    mocks.checkpointList.mockResolvedValue([
      { ...checkpoints[0], label: "Stable draft" },
      checkpoints[1],
    ]);
    mocks.checkpointSetLabel.mockResolvedValue({ ...checkpoints[0], label: null });
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    const entry = (await screen.findAllByTestId("checkpoint-entry"))[0];
    expect(entry).toHaveAttribute("data-label", "Stable draft");

    await user.click(screen.getByRole("button", { name: "Remove label Stable draft" }));

    await waitFor(() =>
      expect(mocks.checkpointSetLabel).toHaveBeenCalledWith(
        "project",
        checkpoints[0].snapshot_root,
        "",
      ),
    );
    const cleared = screen.getAllByTestId("checkpoint-entry")[0];
    expect(cleared).not.toHaveAttribute("data-label");
    expect(within(cleared).getByText("V2")).toBeInTheDocument();
    expect(screen.queryByText("Stable draft")).toBeNull();
  });

  it("reports a failed label save and keeps the draft on screen", async () => {
    mocks.checkpointSetLabel.mockRejectedValue(new Error("catalog locked"));
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await user.click(await screen.findByRole("button", { name: "Edit label for V2" }));
    await user.type(screen.getByRole("textbox", { name: "Checkpoint label" }), "Stable draft");
    await user.click(screen.getByRole("button", { name: "Save label" }));

    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenCalledWith(
        "save checkpoint label",
        expect.any(Error),
        "Couldn't save the checkpoint label.",
      ),
    );
    expect(screen.getByRole("textbox", { name: "Checkpoint label" })).toHaveValue(
      "Stable draft",
    );
    expect(screen.getAllByTestId("checkpoint-entry")[0]).not.toHaveAttribute("data-label");
  });
});

describe("CheckpointsPanel files", () => {
  it("loads an entry's files on demand and labels how each one arrived", async () => {
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await user.click(await screen.findByRole("button", { name: "Show files for V2" }));

    await waitFor(() =>
      expect(mocks.checkpointFiles).toHaveBeenCalledWith("project", checkpoints[0].snapshot_root),
    );
    const rows = await screen.findAllByTestId("checkpoint-file");
    expect(rows.map((row) => row.getAttribute("data-path"))).toEqual([
      "main.tex",
      "project.json",
      "figures/plot.png",
      "scratch/notes.txt",
    ]);

    expect(within(rows[3]).getByText("Not stored")).toBeInTheDocument();
    expect(within(rows[3]).getByText("128 B")).toBeInTheDocument();
    expect(within(rows[1]).getByText("256 B")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide files for V2" })).toBeInTheDocument();

    for (const row of rows) {
      expect(within(row).queryByRole("button")).toBeNull();
    }
  });

  it("saves one PDF from a checkpoint without restoring anything", async () => {
    mocks.checkpointFiles.mockResolvedValue([
      { path: "main.tex", bytes: 10, content_hash: "a", stored: true },
      { path: "Thesis.pdf", bytes: 2048, content_hash: "b", stored: true },
      { path: "scan.pdf", bytes: 2048, content_hash: "c", stored: false },
    ]);
    mocks.checkpointSaveFile.mockResolvedValue(undefined);
    mocks.pickSavePath.mockResolvedValue("/tmp/Thesis.pdf");
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await user.click(await screen.findByRole("button", { name: "Show files for V2" }));
    const rows = await screen.findAllByTestId("checkpoint-file");
    expect(within(rows[0]).queryByRole("button")).toBeNull();
    expect(within(rows[2]).queryByRole("button")).toBeNull();

    await user.click(within(rows[1]).getByRole("button", { name: "Save Thesis.pdf" }));
    await waitFor(() =>
      expect(mocks.checkpointSaveFile).toHaveBeenCalledWith(
        "project",
        checkpoints[0].snapshot_root,
        "Thesis.pdf",
        "/tmp/Thesis.pdf",
      ),
    );
    expect(mocks.pickSavePath.mock.calls[0][0].defaultPath).toBe("Thesis.pdf");
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Thesis.pdf saved.");
    expect(mocks.checkpointRestore).not.toHaveBeenCalled();
  });

  it("does nothing when the save dialog is dismissed and reports a failed save", async () => {
    mocks.checkpointFiles.mockResolvedValue([
      { path: "Thesis.pdf", bytes: 2048, content_hash: "b", stored: true },
    ]);
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await user.click(await screen.findByRole("button", { name: "Show files for V2" }));
    const save = await screen.findByRole("button", { name: "Save Thesis.pdf" });
    await user.click(save);
    await waitFor(() => expect(mocks.pickSavePath).toHaveBeenCalled());
    expect(mocks.checkpointSaveFile).not.toHaveBeenCalled();

    const failure = new Error("disk full");
    mocks.pickSavePath.mockResolvedValue("/tmp/Thesis.pdf");
    mocks.checkpointSaveFile.mockRejectedValue(failure);
    await user.click(await screen.findByRole("button", { name: "Save Thesis.pdf" }));
    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenCalledWith(
        "save checkpoint PDF",
        failure,
        "Couldn't save this PDF.",
      ),
    );
  });
});

describe("CheckpointsPanel actions", () => {
  it("warns about unstored files, then flushes edits and applies the restored state", async () => {
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await user.click(await screen.findByRole("button", { name: "Restore V2" }));
    expect(mocks.checkpointRestore).not.toHaveBeenCalled();
    expect(
      await screen.findByText("1 file was not stored, so it stays as it is on disk."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Restore files" }));

    await waitFor(() => {
      expect(mocks.prepareExternalMutation).toHaveBeenCalledWith("project");
      expect(mocks.checkpointRestore).toHaveBeenCalledWith(
        "project",
        checkpoints[0].snapshot_root,
        17,
      );
      expect(mocks.applyProjectStateChanged).toHaveBeenCalledWith(restoredEvent);
    });
    expect(mocks.prepareExternalMutation.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.checkpointRestore.mock.invocationCallOrder[0],
    );
    expect(mocks.checkpointRestore.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.applyProjectStateChanged.mock.invocationCallOrder[0],
    );
    expect(mocks.checkpointList).toHaveBeenCalledTimes(1);
    expect(useSettingsStore.getState().versioningOpen).toBe(false);
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Restored V2. Versioning now marks it as Current.");
  });

  it("names a restored checkpoint by its label", async () => {
    mocks.checkpointList.mockResolvedValue([checkpoints[0], { ...checkpoints[1], label: "Submitted" }]);
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await user.click(await screen.findByRole("button", { name: "Restore V1" }));
    await user.click(screen.getByRole("button", { name: "Restore files" }));

    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith("Restored Submitted. Versioning now marks it as Current."),
    );
  });

  it("requires inline confirmation for deletion and reset, then refreshes", async () => {
    mocks.checkpointList
      .mockResolvedValueOnce(checkpoints)
      .mockResolvedValueOnce([checkpoints[1]])
      .mockResolvedValueOnce([]);
    mocks.checkpointStats
      .mockResolvedValueOnce(stats)
      .mockResolvedValueOnce({ ...stats, checkpoint_count: 1 })
      .mockResolvedValueOnce({
        checkpoint_count: 0,
        stored_pack_bytes: 0,
        logical_bytes: 0,
        reclaimable_bytes: 0,
      });
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await user.click(await screen.findByRole("button", { name: "Delete V2" }));
    expect(mocks.checkpointDelete).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Delete checkpoint" }));
    await waitFor(() =>
      expect(mocks.checkpointDelete).toHaveBeenCalledWith("project", checkpoints[0].snapshot_root),
    );
    expect(await screen.findByText(/Typst · paper\.typ/)).toBeInTheDocument();

    await openAdvanced(user);
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(mocks.checkpointReset).not.toHaveBeenCalled();
    expect(screen.getByText(/Delete all checkpoints for this project\?/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete all checkpoints" }));
    await waitFor(() => expect(mocks.checkpointReset).toHaveBeenCalledWith("project"));
    expect(await screen.findByText("No checkpoints yet")).toBeInTheDocument();
    expect(mocks.checkpointList).toHaveBeenCalledTimes(3);
    expect(mocks.checkpointStats).toHaveBeenCalledTimes(3);
  });

  it("offers no keep-latest sweep when only the latest and the current checkpoint are left", async () => {
    mocks.checkpointList.mockResolvedValue([checkpoints[0], { ...checkpoints[1], current: true }]);
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await openAdvanced(user);

    expect(await screen.findByRole("button", { name: "Keep latest" })).toBeDisabled();
  });

  it("keeps only the latest checkpoint after confirmation", async () => {
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await openAdvanced(user);
    await user.click(await screen.findByRole("button", { name: "Keep latest" }));
    expect(mocks.checkpointKeepLatest).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        "Delete every checkpoint except the latest one and the one marked Current? This cannot be undone.",
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete older checkpoints" }));

    await waitFor(() => expect(mocks.checkpointKeepLatest).toHaveBeenCalledWith("project"));
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Older checkpoints deleted.");
  });

  it("validates archive passwords, exports, imports, and clears the password", async () => {
    mocks.pickSavePath.mockResolvedValue("/tmp/research.oleafly-checkpoints");
    mocks.pickOpenPath.mockResolvedValue("/tmp/incoming.oleafly-checkpoints");
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await openAdvanced(user);
    const password = await screen.findByLabelText("Archive password");
    await user.type(password, "short");
    await user.click(screen.getByRole("button", { name: "Export" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Password needs at least 8 characters.");
    expect(mocks.pickSavePath).not.toHaveBeenCalled();

    await user.clear(password);
    await user.type(password, "correct horse");
    await user.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() =>
      expect(mocks.checkpointExport).toHaveBeenCalledWith(
        "project",
        "/tmp/research.oleafly-checkpoints",
        "correct horse",
      ),
    );
    expect(password).toHaveValue("");

    await user.type(password, "battery staple");
    await user.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() =>
      expect(mocks.checkpointImport).toHaveBeenCalledWith(
        "project",
        "/tmp/incoming.oleafly-checkpoints",
        "battery staple",
      ),
    );
    expect(password).toHaveValue("");
    expect(mocks.checkpointList).toHaveBeenCalledTimes(2);
    expect(mocks.checkpointStats).toHaveBeenCalledTimes(2);
  });

  it("counts archive passwords by Unicode scalars", async () => {
    mocks.pickSavePath.mockResolvedValue("/tmp/research.oleafly-checkpoints");
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await openAdvanced(user);
    const password = await screen.findByLabelText("Archive password");
    fireEvent.change(password, { target: { value: "😀😀😀😀😀😀😀" } });
    await user.click(screen.getByRole("button", { name: "Export" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Password needs at least 8 characters.");
    expect(mocks.pickSavePath).not.toHaveBeenCalled();

    fireEvent.change(password, { target: { value: "😀😀😀😀😀😀😀😀" } });
    await user.click(screen.getByRole("button", { name: "Export" }));

    await waitFor(() =>
      expect(mocks.checkpointExport).toHaveBeenCalledWith(
        "project",
        "/tmp/research.oleafly-checkpoints",
        "😀😀😀😀😀😀😀😀",
      ),
    );
  });

  it("does not offer an empty checkpoint export", async () => {
    mocks.checkpointList.mockResolvedValue([]);
    mocks.checkpointStats.mockResolvedValue({
      checkpoint_count: 0,
      stored_pack_bytes: 0,
      logical_bytes: 0,
      reclaimable_bytes: 0,
    });
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await openAdvanced(user);
    expect(await screen.findByRole("button", { name: "Export" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Import" })).toBeEnabled();
  });
});

describe("CheckpointsPanel project safety", () => {
  it("cannot run an old row action during the first render of a new project", async () => {
    function ImmediateProjectSwitch({ switchProject }: { switchProject: boolean }) {
      const renderedProjectId = useFilesStore((state) => state.projectId);

      useLayoutEffect(() => {
        if (switchProject && renderedProjectId === "project-a") {
          useFilesStore.setState({ projectId: "project-b", projectName: "Project B" });
        }
      }, [renderedProjectId, switchProject]);

      useLayoutEffect(() => {
        if (switchProject && renderedProjectId === "project-b") {
          screen.queryByRole("button", { name: "Delete checkpoint" })?.click();
        }
      }, [renderedProjectId, switchProject]);

      return <CheckpointsPanel />;
    }

    mocks.checkpointList.mockImplementation(async () => checkpoints);
    useFilesStore.setState({ projectId: "project-a", projectName: "Project A" });
    const user = userEvent.setup();
    const view = render(<ImmediateProjectSwitch switchProject={false} />);

    await user.click(await screen.findByRole("button", { name: "Delete V2" }));
    expect(screen.getByRole("button", { name: "Delete checkpoint" })).toBeInTheDocument();

    view.rerender(<ImmediateProjectSwitch switchProject />);

    await waitFor(() => expect(mocks.checkpointList).toHaveBeenCalledWith("project-b"));
    expect(mocks.checkpointDelete).not.toHaveBeenCalled();
  });

  it("ignores an old project's destructive action after switching projects", async () => {
    const deletion = deferred<void>();
    const projectBCheckpoint = {
      ...checkpoints[1],
      snapshot_root: "root-project-bbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      engine: "Project B engine",
      main_document: "project-b.typ",
    };
    mocks.checkpointDelete.mockReturnValueOnce(deletion.promise);
    mocks.checkpointList.mockImplementation(async (requestedProjectId: string) =>
      requestedProjectId === "project-b" ? [projectBCheckpoint] : checkpoints,
    );
    mocks.checkpointStats.mockImplementation(async (requestedProjectId: string) =>
      requestedProjectId === "project-b" ? { ...stats, checkpoint_count: 1 } : stats,
    );
    useFilesStore.setState({ projectId: "project-a", projectName: "Project A" });
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await user.click(await screen.findByRole("button", { name: "Delete V2" }));
    await user.click(screen.getByRole("button", { name: "Delete checkpoint" }));
    await waitFor(() =>
      expect(mocks.checkpointDelete).toHaveBeenCalledWith(
        "project-a",
        checkpoints[0].snapshot_root,
      ),
    );

    useFilesStore.setState({ projectId: "project-b", projectName: "Project B" });
    expect(await screen.findByText(/Project B engine/)).toBeInTheDocument();

    deletion.resolve();
    await deletion.promise;
    await waitFor(() => {
      expect(screen.getByText(/Project B engine/)).toBeInTheDocument();
      expect(mocks.checkpointList.mock.calls.map(([id]) => id)).toEqual([
        "project-a",
        "project-b",
      ]);
    });
    expect(mocks.toastSuccess).not.toHaveBeenCalledWith("Checkpoint deleted.");
  });
});

describe("CheckpointsPanel confirmations", () => {
  it("cancels a restore without touching the project", async () => {
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await user.click(await screen.findByRole("button", { name: "Restore V2" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("button", { name: "Restore files" })).toBeNull();
    expect(screen.getByRole("button", { name: "Restore V2" })).toBeInTheDocument();
    expect(mocks.checkpointRestore).not.toHaveBeenCalled();
  });

  it("cancels a deletion without touching the store", async () => {
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await user.click(await screen.findByRole("button", { name: "Delete V2" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("button", { name: "Delete checkpoint" })).toBeNull();
    expect(mocks.checkpointDelete).not.toHaveBeenCalled();
  });

  it("keeps every checkpoint when the keep-latest prompt is declined", async () => {
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await openAdvanced(user);
    await user.click(await screen.findByRole("button", { name: "Keep latest" }));
    await user.click(screen.getByRole("button", { name: "Keep all checkpoints" }));

    expect(screen.queryByRole("button", { name: "Delete older checkpoints" })).toBeNull();
    expect(mocks.checkpointKeepLatest).not.toHaveBeenCalled();
  });

  it("keeps every checkpoint when the reset prompt is declined", async () => {
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await openAdvanced(user);
    await user.click(await screen.findByRole("button", { name: "Reset" }));
    await user.click(screen.getByRole("button", { name: "Keep checkpoints" }));

    expect(screen.queryByRole("button", { name: "Delete all checkpoints" })).toBeNull();
    expect(mocks.checkpointReset).not.toHaveBeenCalled();
  });

  it("drops a store-wide prompt when Advanced collapses and keeps a row prompt", async () => {
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    const advanced = await screen.findByTestId("checkpoints-advanced-toggle");
    await user.click(advanced);
    await user.click(await screen.findByRole("button", { name: "Reset" }));
    expect(screen.getByRole("button", { name: "Delete all checkpoints" })).toBeInTheDocument();

    await user.click(advanced);
    await user.click(advanced);

    expect(screen.queryByRole("button", { name: "Delete all checkpoints" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Delete V2" }));
    await user.click(advanced);
    await user.click(advanced);

    expect(screen.getByRole("button", { name: "Delete checkpoint" })).toBeInTheDocument();
  });
});

describe("CheckpointsPanel file lists", () => {
  it("collapses an expanded file list without reloading it", async () => {
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await user.click(await screen.findByRole("button", { name: "Show files for V2" }));
    expect(await screen.findAllByTestId("checkpoint-file")).toHaveLength(4);

    await user.click(screen.getByRole("button", { name: "Hide files for V2" }));

    expect(screen.queryAllByTestId("checkpoint-file")).toHaveLength(0);
    expect(mocks.checkpointFiles).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Show files for V2" }));
    expect(await screen.findAllByTestId("checkpoint-file")).toHaveLength(4);
    expect(mocks.checkpointFiles).toHaveBeenCalledTimes(1);
  });

  it("collapses a catalog file list again", async () => {
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await openAdvanced(user);
    const inspect = await screen.findByRole("button", { name: "Inspect catalog" });
    await waitFor(() => expect(inspect).toBeEnabled());
    await user.click(inspect);

    await user.click(screen.getByRole("button", { name: "Show catalog files for V2" }));
    expect(await screen.findByText("figures/plot.png")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Hide catalog files for V2" }));

    expect(screen.queryByText("figures/plot.png")).toBeNull();
  });

  it("reports files it could not read and reloads them on retry", async () => {
    mocks.checkpointFiles
      .mockRejectedValueOnce(new Error("pack missing"))
      .mockResolvedValue(newestFiles);
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await user.click(await screen.findByRole("button", { name: "Show files for V2" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't load the files in this checkpoint.",
    );
    expect(mocks.logError).toHaveBeenCalledWith("load checkpoint files", expect.any(Error));

    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findAllByTestId("checkpoint-file")).toHaveLength(4);
  });

  it("reports a catalog file read that failed", async () => {
    mocks.checkpointFiles.mockRejectedValue(new Error("pack missing"));
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await openAdvanced(user);
    const inspect = await screen.findByRole("button", { name: "Inspect catalog" });
    await waitFor(() => expect(inspect).toBeEnabled());
    await user.click(inspect);
    await user.click(screen.getByRole("button", { name: "Show catalog files for V2" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't load the files in this checkpoint.",
    );
  });

  it("says so when a checkpoint recorded no files at all", async () => {
    mocks.checkpointFiles.mockResolvedValue([]);
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await user.click(await screen.findByRole("button", { name: "Show files for V2" }));
    expect(
      await screen.findByText("This checkpoint recorded no files."),
    ).toBeInTheDocument();

    await openAdvanced(user);
    const inspect = await screen.findByRole("button", { name: "Inspect catalog" });
    await waitFor(() => expect(inspect).toBeEnabled());
    await user.click(inspect);
    await user.click(screen.getByRole("button", { name: "Show catalog files for V1" }));

    expect(await screen.findByText("No files recorded.")).toBeInTheDocument();
  });

  it("says so when the store has written no packs", async () => {
    mocks.checkpointInspect.mockResolvedValue({ ...inspection, packs: [] });
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await openAdvanced(user);
    const inspect = await screen.findByRole("button", { name: "Inspect catalog" });
    await waitFor(() => expect(inspect).toBeEnabled());
    await user.click(inspect);

    expect(screen.getByText("No packs written yet.")).toBeInTheDocument();
    expect(screen.queryByText("pack-0001.pack")).toBeNull();
  });
});

describe("CheckpointsPanel store inspection", () => {
  it("empties the panel when the project closes", async () => {
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await openAdvanced(user);
    expect(await screen.findByTestId("checkpoint-timeline")).toBeInTheDocument();
    const listCalls = mocks.checkpointList.mock.calls.length;
    const inspectCalls = mocks.checkpointInspect.mock.calls.length;

    act(() => useFilesStore.setState({ projectId: null, projectName: "" }));

    expect(screen.queryByTestId("checkpoint-timeline")).toBeNull();
    expect(mocks.checkpointList).toHaveBeenCalledTimes(listCalls);

    await openAdvanced(user);

    expect(
      screen.getByText("Open a project to see where its checkpoints are stored."),
    ).toBeInTheDocument();
    expect(screen.getByText("Open a project to see its checkpoint totals.")).toBeInTheDocument();
    expect(mocks.checkpointInspect).toHaveBeenCalledTimes(inspectCalls);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("reports a checkpoint store it could not read and retries", async () => {
    mocks.checkpointInspect
      .mockRejectedValueOnce(new Error("catalog is locked"))
      .mockResolvedValue(inspection);
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await openAdvanced(user);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't read this project's checkpoint store.",
    );

    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("/data/checkpoints/project")).toBeInTheDocument();
  });

  it("opens the store folder from the storage card", async () => {
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await openAdvanced(user);
    await screen.findByText("/data/checkpoints/project");
    await user.click(screen.getByRole("button", { name: /^Show in / }));

    expect(mocks.checkpointRevealStore).toHaveBeenCalledWith("project");
  });

  it("shows the store and catalog paths under the home folder with ~", async () => {
    const store = "/Users/ada/.oleafly/checkpoints/project";
    setDisplayHomes(["/Users/ada"]);
    mocks.checkpointInspect.mockResolvedValue({
      ...inspection,
      store_path: store,
      catalog_path: `${store}/catalog.sqlite`,
    });
    const user = userEvent.setup();
    render(<CheckpointsPanel />);

    await openAdvanced(user);
    expect(await screen.findByText("~/.oleafly/checkpoints/project")).toBeInTheDocument();
    const inspect = await screen.findByRole("button", { name: "Inspect catalog" });
    await waitFor(() => expect(inspect).toBeEnabled());
    await user.click(inspect);
    expect(screen.getByText("~/.oleafly/checkpoints/project/catalog.sqlite")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("/Users/ada");

    await user.click(screen.getByRole("button", { name: /^Show in / }));
    expect(mocks.checkpointRevealStore).toHaveBeenCalledWith("project");
  });
});

describe("CheckpointsPanel failure reporting", () => {
  async function renderPanel() {
    const user = userEvent.setup();
    render(<CheckpointsPanel />);
    await screen.findByTestId("checkpoint-timeline");
    return user;
  }

  async function showRealToasts() {
    const actual = await vi.importActual<typeof import("@/lib/toast")>("@/lib/toast");
    mocks.notifyError.mockImplementation(actual.notifyError);
    useToastStore.getState().reset();
  }

  function errorToasts(): string[] {
    return useToastStore
      .getState()
      .toasts.filter((item) => item.kind === "error")
      .map((item) => item.message);
  }

  it("reports a restore that failed and leaves the panel open", async () => {
    mocks.checkpointRestore.mockRejectedValue(new Error("pack is corrupt"));
    const user = await renderPanel();

    await user.click(screen.getByRole("button", { name: "Restore V2" }));
    await user.click(screen.getByRole("button", { name: "Restore files" }));

    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenCalledWith(
        "restore checkpoint",
        expect.any(Error),
        "Couldn't restore this checkpoint. See the app log for details.",
      ),
    );
    expect(useSettingsStore.getState().versioningOpen).toBe(true);
    expect(mocks.applyProjectStateChanged).not.toHaveBeenCalled();
  });

  it("names the path that blocked a restore", async () => {
    await showRealToasts();
    mocks.checkpointRestore.mockRejectedValue(
      '@oleafly/error:{"code":"checkpoint.restore_path_blocked","params":{"path":"figures/plot.png"}}',
    );
    const user = await renderPanel();

    await user.click(screen.getByRole("button", { name: "Restore V2" }));
    await user.click(screen.getByRole("button", { name: "Restore files" }));

    await waitFor(() =>
      expect(errorToasts()).toEqual([
        "Oleafly can't restore figures/plot.png because a link or something else that isn't a file is in the way. Move it and try again.",
      ]),
    );
    expect(useSettingsStore.getState().versioningOpen).toBe(true);
  });

  it("explains a restore refused because the history belongs to a folder", async () => {
    await showRealToasts();
    mocks.checkpointRestore.mockRejectedValue(
      '@oleafly/error:{"code":"checkpoint.folder_history_for_library","params":{}}',
    );
    const user = await renderPanel();

    await user.click(screen.getByRole("button", { name: "Restore V2" }));
    await user.click(screen.getByRole("button", { name: "Restore files" }));

    await waitFor(() =>
      expect(errorToasts()).toEqual([
        "This checkpoint history comes from a folder you opened in place, so it can't be used with a project in your Oleafly library.",
      ]),
    );
  });

  it("reports a deletion that failed", async () => {
    mocks.checkpointDelete.mockRejectedValue(new Error("catalog is locked"));
    const user = await renderPanel();

    await user.click(screen.getByRole("button", { name: "Delete V2" }));
    await user.click(screen.getByRole("button", { name: "Delete checkpoint" }));

    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenCalledWith(
        "delete checkpoint",
        expect.any(Error),
        "Couldn't delete this checkpoint.",
      ),
    );
    expect(mocks.checkpointList).toHaveBeenCalledTimes(1);
  });

  it("reports a keep-latest sweep that failed", async () => {
    mocks.checkpointKeepLatest.mockRejectedValue(new Error("catalog is locked"));
    const user = await renderPanel();

    await openAdvanced(user);
    await user.click(screen.getByRole("button", { name: "Keep latest" }));
    await user.click(screen.getByRole("button", { name: "Delete older checkpoints" }));

    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenCalledWith(
        "keep latest checkpoint",
        expect.any(Error),
        "Couldn't delete older checkpoints.",
      ),
    );
  });

  it("reports a reset that failed", async () => {
    mocks.checkpointReset.mockRejectedValue(new Error("catalog is locked"));
    const user = await renderPanel();

    await openAdvanced(user);
    await user.click(screen.getByRole("button", { name: "Reset" }));
    await user.click(screen.getByRole("button", { name: "Delete all checkpoints" }));

    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenCalledWith(
        "reset checkpoints",
        expect.any(Error),
        "Couldn't reset checkpoints.",
      ),
    );
  });

  it.each([
    ["in general words", new Error("no space left"), "Couldn't export the checkpoint archive."],
    [
      "with its reason when Oleafly knows it",
      '@oleafly/error:{"code":"checkpoint.archive_too_large","params":{},"detail":null}',
      undefined,
    ],
  ])("reports an export that failed %s and keeps the password", async (_how, error, message) => {
    mocks.pickSavePath.mockResolvedValue("/tmp/research.oleafly-checkpoints");
    mocks.checkpointExport.mockRejectedValue(error);
    const user = await renderPanel();

    await openAdvanced(user);
    const password = await screen.findByLabelText("Archive password");
    await user.type(password, "correct horse");
    await user.click(screen.getByRole("button", { name: "Export" }));

    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenCalledWith("export checkpoints", error, message),
    );
    expect(password).toHaveValue("correct horse");
  });

  it("reports an import that failed and keeps the password", async () => {
    mocks.pickOpenPath.mockResolvedValue("/tmp/incoming.oleafly-checkpoints");
    mocks.checkpointImport.mockRejectedValue(new Error("wrong password"));
    const user = await renderPanel();

    await openAdvanced(user);
    const password = await screen.findByLabelText("Archive password");
    await user.type(password, "battery staple");
    await user.click(screen.getByRole("button", { name: "Import" }));

    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenCalledWith(
        "import checkpoints",
        expect.any(Error),
        "Couldn't import the checkpoint archive.",
      ),
    );
    expect(password).toHaveValue("battery staple");
    expect(mocks.checkpointList).toHaveBeenCalledTimes(1);
  });

  it("explains an import refused because the archive belongs to a library project", async () => {
    await showRealToasts();
    mocks.pickOpenPath.mockResolvedValue("/tmp/incoming.oleafly-checkpoints");
    mocks.checkpointImport.mockRejectedValue(
      new Error('@oleafly/error:{"code":"checkpoint.library_history_for_folder","params":{}}'),
    );
    const user = await renderPanel();

    await openAdvanced(user);
    const password = await screen.findByLabelText("Archive password");
    await user.type(password, "battery staple");
    await user.click(screen.getByRole("button", { name: "Import" }));

    await waitFor(() =>
      expect(errorToasts()).toEqual([
        "This checkpoint history comes from a project in your Oleafly library, so it can't be used with a folder you opened in place.",
      ]),
    );
    expect(password).toHaveValue("battery staple");
  });

  it("retires the copied marker on its own", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<CheckpointsPanel />);
      await screen.findByTestId("checkpoint-timeline");
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: vi.fn().mockResolvedValue(undefined) },
      });

      const copy = screen.getByRole("button", { name: /Copy checkpoint id root-aaa/ });
      await user.click(copy);
      await waitFor(() =>
        expect(copy.querySelector(".text-emerald-500")).not.toBeNull(),
      );

      await act(async () => {
        vi.advanceTimersByTime(1600);
      });

      expect(copy.querySelector(".text-emerald-500")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports a checkpoint id it could not copy", async () => {
    const user = await renderPanel();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
    });

    await user.click(screen.getByRole("button", { name: /Copy checkpoint id root-aaa/ }));

    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenCalledWith(
        "copy checkpoint id",
        expect.any(Error),
        "Couldn't copy that checkpoint id.",
      ),
    );
  });
});

describe("CheckpointsPanel capture notices", () => {
  const quiet = { links: 0, unsupported_names: 0, large: 0, cloud: 0, other: 0 };

  it("says once that checkpoints are paused for a large folder", async () => {
    mocks.checkpointStats.mockResolvedValue({
      ...stats,
      capture: {
        paused: { files: 6200, bytes: 700_000_000, file_limit: 5000, byte_limit: 536_870_912 },
        skipped: { ...quiet, links: 1 },
      },
    });
    render(<CheckpointsPanel />);

    expect(await screen.findByTestId("checkpoint-capture-notice")).toHaveTextContent(
      "Checkpoints are paused because this folder is too big. A checkpoint can hold at most 5,000 files or 512 MB.",
    );
    expect(screen.getAllByTestId("checkpoint-capture-notice")).toHaveLength(1);
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("counts the files checkpoints left out", async () => {
    mocks.checkpointStats.mockResolvedValue({
      ...stats,
      capture: { paused: null, skipped: { ...quiet, links: 2, large: 1 } },
    });
    render(<CheckpointsPanel />);

    expect(await screen.findByTestId("checkpoint-capture-notice")).toHaveTextContent(
      "3 files in this folder aren't in checkpoints. Oleafly leaves out links, very large files, cloud-only files and names that don't work on every system.",
    );
  });

  it("uses the singular for one file left out", async () => {
    mocks.checkpointStats.mockResolvedValue({
      ...stats,
      capture: { paused: null, skipped: { ...quiet, cloud: 1 } },
    });
    render(<CheckpointsPanel />);

    expect(await screen.findByTestId("checkpoint-capture-notice")).toHaveTextContent(
      "1 file in this folder isn't in checkpoints.",
    );
  });

  it("shows no notice for library projects", async () => {
    render(<CheckpointsPanel />);

    expect(await screen.findByTestId("checkpoint-timeline")).toBeInTheDocument();
    expect(screen.queryByTestId("checkpoint-capture-notice")).toBeNull();
  });

  it("names the folder settings entry instead of its reserved path", async () => {
    const user = userEvent.setup();
    mocks.checkpointFiles.mockResolvedValue([
      {
        path: ".oleafly-manifest.json",
        bytes: 90,
        content_hash: "hash-settings",
        stored: true,
        folder_settings: true,
      },
      { path: "main.tex", bytes: 2048, content_hash: "hash-main", stored: true },
    ]);
    render(<CheckpointsPanel />);

    await user.click(await screen.findByRole("button", { name: "Show files for V2" }));

    const rows = await screen.findAllByTestId("checkpoint-file");
    expect(rows.map((row) => row.getAttribute("data-path"))).toEqual([
      ".oleafly-manifest.json",
      "main.tex",
    ]);
    expect(within(rows[0]).getByText("Oleafly settings for this folder")).toBeInTheDocument();
    expect(screen.queryByText(".oleafly-manifest.json")).toBeNull();
    expect(within(rows[1]).getByText("main.tex")).toBeInTheDocument();
  });

  it("names the folder settings entry in the catalog file list too", async () => {
    const user = userEvent.setup();
    mocks.checkpointFiles.mockResolvedValue([
      {
        path: ".oleafly-manifest.json",
        bytes: 90,
        content_hash: "hash-settings",
        stored: true,
        folder_settings: true,
      },
    ]);
    render(<CheckpointsPanel />);

    await openAdvanced(user);
    const inspect = await screen.findByRole("button", { name: "Inspect catalog" });
    await waitFor(() => expect(inspect).toBeEnabled());
    await user.click(inspect);
    await user.click(screen.getByRole("button", { name: "Show catalog files for V2" }));

    expect(await screen.findByText("Oleafly settings for this folder")).toBeInTheDocument();
    expect(screen.queryByText(".oleafly-manifest.json")).toBeNull();
  });
});

describe("CheckpointsPanel actions that outlive their project", () => {
  const emptyStats = { checkpoint_count: 0, stored_pack_bytes: 0, logical_bytes: 0, reclaimable_bytes: 0 };

  async function renderForProjectA() {
    mocks.checkpointList.mockImplementation(async (id: string) => (id === "project-b" ? [] : checkpoints));
    mocks.checkpointStats.mockImplementation(async (id: string) => (id === "project-b" ? emptyStats : stats));
    useFilesStore.setState({ projectId: "project-a", projectName: "Project A" });
    const user = userEvent.setup();
    render(<CheckpointsPanel />);
    await screen.findByTestId("checkpoint-timeline");
    return user;
  }

  async function switchToProjectB() {
    act(() => {
      useFilesStore.setState({ projectId: "project-b", projectName: "Project B" });
    });
    expect(await screen.findByText("No checkpoints yet")).toBeInTheDocument();
  }

  async function settle() {
    await act(async () => {
      for (let index = 0; index < 5; index++) await Promise.resolve();
    });
  }

  function expectNothingReported() {
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(mocks.notifyError).not.toHaveBeenCalled();
  }

  it.each(["resolve", "reject"] as const)("drops a label save that settles after the switch (%s)", async (outcome) => {
    const save = deferred<Omit<(typeof checkpoints)[number], "label"> & { label: string | null }>();
    mocks.checkpointSetLabel.mockReturnValueOnce(save.promise);
    const user = await renderForProjectA();
    await user.click(screen.getByRole("button", { name: "Edit label for V2" }));
    await user.type(screen.getByRole("textbox", { name: "Checkpoint label" }), "Late{Enter}");
    await waitFor(() => expect(mocks.checkpointSetLabel).toHaveBeenCalled());
    await switchToProjectB();
    if (outcome === "resolve") save.resolve({ ...checkpoints[0], label: "Late" });
    else save.reject(new Error("gone"));
    await settle();
    expectNothingReported();
    expect(screen.queryByText("Late")).toBeNull();
  });

  it("stops a restore whose project changed while edits were flushed", async () => {
    const prepared = deferred<number>();
    mocks.prepareExternalMutation.mockReturnValueOnce(prepared.promise);
    const user = await renderForProjectA();
    await user.click(screen.getByRole("button", { name: "Restore V2" }));
    await user.click(await screen.findByRole("button", { name: "Restore files" }));
    await waitFor(() => expect(mocks.prepareExternalMutation).toHaveBeenCalledWith("project-a"));
    await switchToProjectB();
    prepared.resolve(17);
    await settle();
    expect(mocks.checkpointRestore).not.toHaveBeenCalled();
    expect(useSettingsStore.getState().versioningOpen).toBe(true);
    expectNothingReported();
  });

  it.each(["resolve", "reject"] as const)("ignores a restore that settles after the switch (%s)", async (outcome) => {
    const restored = deferred<typeof restoredEvent>();
    mocks.checkpointRestore.mockReturnValueOnce(restored.promise);
    const user = await renderForProjectA();
    await user.click(screen.getByRole("button", { name: "Restore V2" }));
    await user.click(await screen.findByRole("button", { name: "Restore files" }));
    await waitFor(() => expect(mocks.checkpointRestore).toHaveBeenCalled());
    await switchToProjectB();
    if (outcome === "resolve") restored.resolve(restoredEvent);
    else restored.reject(new Error("pack is corrupt"));
    await settle();
    expect(mocks.applyProjectStateChanged).not.toHaveBeenCalled();
    expect(useSettingsStore.getState().versioningOpen).toBe(true);
    expectNothingReported();
  });

  it("ignores a failed deletion reported after the switch", async () => {
    const deletion = deferred<void>();
    mocks.checkpointDelete.mockReturnValueOnce(deletion.promise);
    const user = await renderForProjectA();
    await user.click(screen.getByRole("button", { name: "Delete V2" }));
    await user.click(screen.getByRole("button", { name: "Delete checkpoint" }));
    await waitFor(() => expect(mocks.checkpointDelete).toHaveBeenCalled());
    await switchToProjectB();
    deletion.reject(new Error("locked"));
    await settle();
    expectNothingReported();
  });

  it("stays quiet when the project changes while a deletion refreshes the list", async () => {
    const refreshed = deferred<typeof checkpoints>();
    const user = await renderForProjectA();
    mocks.checkpointList.mockImplementationOnce(() => refreshed.promise);
    await user.click(screen.getByRole("button", { name: "Delete V2" }));
    await user.click(screen.getByRole("button", { name: "Delete checkpoint" }));
    await waitFor(() => expect(mocks.checkpointList).toHaveBeenCalledTimes(2));
    await switchToProjectB();
    refreshed.resolve([checkpoints[1]]);
    await settle();
    expectNothingReported();
  });

  it("reloads the store details after a deletion while Advanced is open", async () => {
    const user = await renderForProjectA();
    await openAdvanced(user);
    await waitFor(() => expect(mocks.checkpointInspect).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole("button", { name: "Delete V2" }));
    await user.click(screen.getByRole("button", { name: "Delete checkpoint" }));
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith("Checkpoint deleted."));
    await waitFor(() => expect(mocks.checkpointInspect).toHaveBeenCalledTimes(2));
  });

  it.each([
    ["keep latest", "Keep latest", "Delete older checkpoints", "resolve"],
    ["keep latest", "Keep latest", "Delete older checkpoints", "reject"],
    ["reset", "Reset", "Delete all checkpoints", "resolve"],
    ["reset", "Reset", "Delete all checkpoints", "reject"],
  ] as const)("ignores a %s sweep confirmed from %s and %s that settles after the switch with %s", async (name, open, confirm, outcome) => {
    const operation = name === "reset" ? mocks.checkpointReset : mocks.checkpointKeepLatest;
    const sweep = deferred<void>();
    operation.mockReturnValueOnce(sweep.promise);
    const user = await renderForProjectA();
    await openAdvanced(user);
    await user.click(await screen.findByRole("button", { name: open }));
    await user.click(screen.getByRole("button", { name: confirm }));
    await waitFor(() => expect(operation).toHaveBeenCalledWith("project-a"));
    await switchToProjectB();
    if (outcome === "resolve") sweep.resolve();
    else sweep.reject(new Error("busy"));
    await settle();
    expectNothingReported();
  });

  it.each([
    ["keep latest", "Keep latest", "Delete older checkpoints"],
    ["reset", "Reset", "Delete all checkpoints"],
  ] as const)("stays quiet when a %s sweep refreshes after the switch", async (_name, open, confirm) => {
    const refreshed = deferred<typeof checkpoints>();
    const user = await renderForProjectA();
    await openAdvanced(user);
    mocks.checkpointList.mockImplementationOnce(() => refreshed.promise);
    await user.click(await screen.findByRole("button", { name: open }));
    await user.click(screen.getByRole("button", { name: confirm }));
    await waitFor(() => expect(mocks.checkpointList).toHaveBeenCalledTimes(2));
    await switchToProjectB();
    refreshed.resolve([]);
    await settle();
    expectNothingReported();
  });

  async function typePassword(user: ReturnType<typeof userEvent.setup>) {
    await openAdvanced(user);
    fireEvent.change(await screen.findByLabelText("Archive password"), { target: { value: "correct horse" } });
  }

  it("drops an export whose save dialog closes after the switch", async () => {
    const picked = deferred<string | null>();
    mocks.pickSavePath.mockReturnValueOnce(picked.promise);
    const user = await renderForProjectA();
    await typePassword(user);
    await user.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(mocks.pickSavePath).toHaveBeenCalled());
    await switchToProjectB();
    picked.resolve("/tmp/a.oleafly-checkpoints");
    await settle();
    expect(mocks.checkpointExport).not.toHaveBeenCalled();
  });

  it.each(["resolve", "reject"] as const)("ignores an export that settles after the switch (%s)", async (outcome) => {
    const exported = deferred<void>();
    mocks.pickSavePath.mockResolvedValueOnce("/tmp/a.oleafly-checkpoints");
    mocks.checkpointExport.mockReturnValueOnce(exported.promise);
    const user = await renderForProjectA();
    await typePassword(user);
    await user.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(mocks.checkpointExport).toHaveBeenCalled());
    await switchToProjectB();
    if (outcome === "resolve") exported.resolve();
    else exported.reject(new Error("disk full"));
    await settle();
    expectNothingReported();
  });

  it("does not import when the open dialog returns no single file", async () => {
    mocks.pickOpenPath.mockResolvedValueOnce(["/tmp/a.oleafly-checkpoints", "/tmp/b.oleafly-checkpoints"]);
    const user = await renderForProjectA();
    await typePassword(user);
    await user.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(mocks.pickOpenPath).toHaveBeenCalled());
    await settle();
    expect(mocks.checkpointImport).not.toHaveBeenCalled();
  });

  it.each(["resolve", "reject"] as const)("ignores an import that settles after the switch (%s)", async (outcome) => {
    const imported = deferred<void>();
    mocks.pickOpenPath.mockResolvedValueOnce("/tmp/a.oleafly-checkpoints");
    mocks.checkpointImport.mockReturnValueOnce(imported.promise);
    const user = await renderForProjectA();
    await typePassword(user);
    await user.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(mocks.checkpointImport).toHaveBeenCalled());
    await switchToProjectB();
    if (outcome === "resolve") imported.resolve();
    else imported.reject(new Error("wrong password"));
    await settle();
    expectNothingReported();
  });

  it("stays quiet when an import refreshes after the switch", async () => {
    const refreshed = deferred<typeof checkpoints>();
    mocks.pickOpenPath.mockResolvedValueOnce("/tmp/a.oleafly-checkpoints");
    const user = await renderForProjectA();
    await typePassword(user);
    mocks.checkpointList.mockImplementationOnce(() => refreshed.promise);
    await user.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(mocks.checkpointList).toHaveBeenCalledTimes(2));
    await switchToProjectB();
    refreshed.resolve([]);
    await settle();
    expectNothingReported();
  });
});
