// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
interface TestStore {
  projectId: string;
  files: Record<string, { content: string; dirty: boolean }>;
  tree: { path: string; is_dir: boolean }[];
  engine: { capabilities: { formatting_profile: string } };
  runExternalProjectMutation: ReturnType<typeof vi.fn>;
  flushForQuit: ReturnType<typeof vi.fn>;
}
const mocks = vi.hoisted(() => ({ clean: vi.fn(), notify: vi.fn(), success: vi.fn(), log: vi.fn(), mutation: vi.fn(), flush: vi.fn(), state: {} as TestStore }));
vi.mock("@/lib/tauri", () => ({ cleanBibtexLibrary: mocks.clean }));
vi.mock("@/lib/toast", () => ({ notifyError: mocks.notify, toast: { success: mocks.success } }));
vi.mock("@/lib/log", () => ({ logError: mocks.log }));
vi.mock("@/lib/tex-root", () => ({ resolveEffectiveMainDoc: () => ({ mainDoc: "main.tex" }) }));
vi.mock("@/store/files", () => ({ useFilesStore: Object.assign((select: (s: TestStore) => unknown) => select(mocks.state), { getState: () => mocks.state }) }));
import { CleanLibraryDialog } from "./CleanLibraryDialog";
const preview = { original: "old", cleaned: "new", entriesBefore: 2, entriesAfter: 1, actions: [{ kind: "renamed-key", old: "old", new: "new" }], applied: false, previewToken: "snapshot", changedFiles: ["refs.bib", "main.tex"] };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.state = { projectId: "one", files: {}, tree: [{ path: "refs.bib", is_dir: false }, { path: "other.bib", is_dir: false }], engine: { capabilities: { formatting_profile: "latex" } }, runExternalProjectMutation: mocks.mutation, flushForQuit: mocks.flush };
  mocks.flush.mockResolvedValue(undefined);
  mocks.clean.mockResolvedValue(preview);
  mocks.mutation.mockImplementation((_project, action) => action(42));
});
async function plan() {
  fireEvent.click(screen.getByTestId("clean-library-dry-run"));
  await screen.findByTestId("clean-library-apply");
}
describe("CleanLibraryDialog", () => {
  it("shows no status before a preview and makes Preview changes the main button", async () => {
    render(<CleanLibraryDialog open onClose={vi.fn()} />);
    const preview = screen.getByTestId("clean-library-dry-run");
    expect(preview.className).toContain("bg-primary");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    await plan();
    expect(screen.getByTestId("clean-library-dry-run").className).not.toContain("bg-primary");
    expect(screen.getByTestId("clean-library-apply").className).toContain("bg-primary");
  });

  it("starts with the library the document names", async () => {
    mocks.state.files["main.tex"] = { content: String.raw`\bibliography{other}`, dirty: false };
    render(<CleanLibraryDialog open onClose={vi.fn()} />);
    await plan();
    expect(mocks.clean).toHaveBeenLastCalledWith("one", "other.bib", false);
  });

  it("offers nothing to preview without a library", () => {
    mocks.state.tree = [{ path: "main.tex", is_dir: false }];
    render(<CleanLibraryDialog open onClose={vi.fn()} />);
    expect(screen.getByTestId("clean-library-dry-run")).toBeDisabled();
  });

  it("saves dirty buffers before previewing and stops when saving fails", async () => {
    render(<CleanLibraryDialog open onClose={vi.fn()} />);
    mocks.flush.mockRejectedValueOnce(new Error("Disk full"));
    fireEvent.click(screen.getByTestId("clean-library-dry-run"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Disk full");
    expect(mocks.log).toHaveBeenCalledExactlyOnceWith("clean library", expect.any(Error));
    expect(mocks.notify).not.toHaveBeenCalled();
    expect(mocks.clean).not.toHaveBeenCalled();
    await plan();
    expect(mocks.flush.mock.invocationCallOrder[1]).toBeLessThan(mocks.clean.mock.invocationCallOrder[0]);
  });
  it("applies the reviewed token through the editor mutation barrier", async () => {
    const close = vi.fn();
    render(<CleanLibraryDialog open onClose={close} />);
    await plan();
    mocks.clean.mockResolvedValue({ ...preview, applied: true, projectState: { projectId: "one" } });
    fireEvent.click(screen.getByTestId("clean-library-apply"));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(mocks.mutation).toHaveBeenCalledOnce();
    expect(mocks.clean).toHaveBeenLastCalledWith("one", "refs.bib", true, "snapshot", 42);
  });
  it("invalidates the preview when the selected library changes", async () => {
    render(<CleanLibraryDialog open onClose={vi.fn()} />);
    await plan();
    fireEvent.click(screen.getByRole("button", { name: "other.bib" }));
    expect(screen.queryByTestId("clean-library-apply")).not.toBeInTheDocument();
    await plan();
    expect(mocks.clean).toHaveBeenLastCalledWith("one", "other.bib", false);
  });
  it("ignores an old project response and resets its selected library", async () => {
    let resolve!: (value: typeof preview) => void;
    mocks.clean.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const view = render(<CleanLibraryDialog open onClose={vi.fn()} />);
    fireEvent.click(screen.getByTestId("clean-library-dry-run"));
    await waitFor(() => expect(mocks.clean).toHaveBeenCalledOnce());
    mocks.state = { ...mocks.state, projectId: "two", tree: [{ path: "new.bib", is_dir: false }] };
    view.rerender(<CleanLibraryDialog open onClose={vi.fn()} />);
    await act(async () => resolve(preview));
    expect(screen.queryByTestId("clean-library-apply")).not.toBeInTheDocument();
    expect(screen.getByTestId("clean-library-target")).toHaveTextContent("new.bib");
  });
  it("clears a stale preview after apply fails", async () => {
    render(<CleanLibraryDialog open onClose={vi.fn()} />);
    await plan();
    mocks.clean.mockRejectedValueOnce(new Error("The project changed after the preview."));
    fireEvent.click(screen.getByTestId("clean-library-apply"));
    expect(await screen.findByRole("alert")).toHaveTextContent("The project changed after the preview.");
    expect(mocks.log).toHaveBeenCalledExactlyOnceWith("clean library", expect.any(Error));
    expect(mocks.notify).not.toHaveBeenCalled();
    expect(screen.queryByTestId("clean-library-apply")).not.toBeInTheDocument();
    expect(mocks.success).not.toHaveBeenCalled();
  });
  it("shows a translated backend error inline instead of the raw envelope", async () => {
    render(<CleanLibraryDialog open onClose={vi.fn()} />);
    mocks.clean.mockRejectedValueOnce('@oleafly/error:{"code":"project.name_empty","params":{}}');
    fireEvent.click(screen.getByTestId("clean-library-dry-run"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Project name cannot be empty.");
    expect(mocks.notify).not.toHaveBeenCalled();
  });
  it("confirms an applied clean once and closes", async () => {
    const close = vi.fn();
    render(<CleanLibraryDialog open onClose={close} />);
    await plan();
    mocks.clean.mockResolvedValue({ ...preview, applied: true, projectState: { projectId: "one" } });
    fireEvent.click(screen.getByTestId("clean-library-apply"));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(mocks.success).toHaveBeenCalledOnce();
    expect(mocks.notify).not.toHaveBeenCalled();
  });
  it("does not allow advisory-only plans to write files", async () => {
    mocks.clean.mockResolvedValue({ ...preview, changedFiles: [], actions: [{ kind: "advisory", key: "old", field: "missing year" }] });
    render(<CleanLibraryDialog open onClose={vi.fn()} />);
    await plan();
    expect(screen.getByTestId("clean-library-apply")).toBeDisabled();
  });
  it("lists every kind of change and marks the lines the clean keeps, removes and adds", async () => {
    mocks.clean.mockResolvedValue({
      ...preview,
      original: "@article{a,\n  title = {A}\n}\n\n@article{a,\n  title = {A}\n}",
      cleaned: "@article{smith2020,\n  title = {A}\n}\n",
      actions: [
        { kind: "removed-duplicate", removed: "a", kept: "smith2020", by: "doi" },
        { kind: "advisory", key: "", field: "missing year" },
        { kind: "advisory", key: "Check the venue" },
        { kind: "advisory" },
      ],
    });
    render(<CleanLibraryDialog open onClose={vi.fn()} />);
    await plan();

    expect(screen.getByTestId("clean-action-removed-duplicate")).toHaveTextContent("a removed as a duplicate of smith2020 (matched by doi)");
    const notes = screen.getAllByTestId("clean-action-advisory").map((item) => item.textContent);
    expect(notes.slice(0, 2)).toEqual(["Reference library: missing year", "Check the venue"]);
    const diff = screen.getByTestId("clean-library-diff");
    const rows = [...diff.children].map((row) => row.textContent);
    expect(rows).toContain("- @article{a,");
    expect(rows).toContain("+ @article{smith2020,");
    expect(rows).toContain("    title = {A}");
  });

  it("names the backup folder after an apply and shortens a very long diff", async () => {
    const long = Array.from({ length: 600 }, (_, index) => `line ${index}`).join("\n");
    mocks.clean.mockResolvedValue({ ...preview, original: long, cleaned: long });
    render(<CleanLibraryDialog open onClose={vi.fn()} />);
    await plan();
    expect(screen.getByText("Preview shows the first 500 lines of each version.")).toBeInTheDocument();

    mocks.clean.mockResolvedValue({ ...preview, applied: true, backupPath: ".oleafly/backup", entriesAfter: 1, entriesBefore: 2, projectState: { projectId: "one" } });
    fireEvent.click(screen.getByTestId("clean-library-apply"));

    await waitFor(() =>
      expect(mocks.success).toHaveBeenCalledWith("Library cleaned. 1 of 2 entries kept. Original files are saved in .oleafly/backup."),
    );
  });

  it("refuses an apply whose reloaded project is missing", async () => {
    render(<CleanLibraryDialog open onClose={vi.fn()} />);
    await plan();
    mocks.clean.mockResolvedValue({ ...preview, applied: true });

    fireEvent.click(screen.getByTestId("clean-library-apply"));

    expect(await screen.findByRole("alert")).toHaveTextContent("The cleaned files could not be reloaded. Reopen the project before editing.");
  });
});

